import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto, randomBytes } from "node:crypto";
import { createDeviceStore } from "../src/device-store.mjs";
import { createReplayStore } from "../src/replay-store.mjs";
import { createPairingManager } from "../src/pairing.mjs";
import { createBridgeServer } from "../src/bridge-server.mjs";
import { createBridgeDeviceClient } from "../src/device-client.mjs";

test("device client completes owner-approved pairing and signs requests with Web Crypto", async t => {
  const deviceRecords = new Map();
  const deviceStore = {
    async addDevice({ id, name, key }) {
      const device = { id, name, key, status: "active" };
      deviceRecords.set(device.id, device);
      return { id: device.id, name, status: "active" };
    },
    async getDevice(id) { return deviceRecords.get(id) || null; },
    async listDevices() {
      return [...deviceRecords.values()].map(({ id, name, status }) => ({ id, name, status }));
    },
    async revokeDevice(id) {
      const device = deviceRecords.get(id);
      if (!device) return false;
      device.status = "revoked";
      return true;
    }
  };
  const replayClaims = new Set();
  const replayStore = {
    async claimNonce({ deviceId, nonce }) {
      const key = deviceId + ":" + nonce;
      if (replayClaims.has(key)) return { ok: false, reason: "replayed_nonce" };
      replayClaims.add(key);
      return { ok: true };
    }
  };
  const pairingManager = createPairingManager({
    deviceStore,
    approveOwner: async () => true
  });
  const ownerToken = "owner-token-for-device-client-integration-test";
  const bridge = createBridgeServer({
    deviceStore, replayStore, pairingManager, ownerToken
  });
  const address = await bridge.listen();
  t.after(() => bridge.close());

  let secureRecord = null;
  const credentialStore = {
    async getCredential() { return secureRecord; },
    async setCredential(value) { secureRecord = value; },
    async deleteCredential() { secureRecord = null; }
  };
  let loseConfirmationResponse = true;
  const clientFetch = async (input, init) => {
    const response = await fetch(input, init);
    if (new URL(input).pathname === "/v1/pairing/confirm" && loseConfirmationResponse) {
      loseConfirmationResponse = false;
      await response.clone().text();
      throw new Error("simulated lost confirmation response");
    }
    return response;
  };
  const client = createBridgeDeviceClient({
    baseUrl: `http://127.0.0.1:${address.port}`,
    credentialStore,
    fetchImpl: clientFetch,
    cryptoImpl: webcrypto
  });

  const challenge = await client.requestPairing("Android test phone");
  const approval = await fetch(`http://127.0.0.1:${address.port}/v1/pairing/approve`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${ownerToken}`,
      "content-type": "application/json"
    },
    body: JSON.stringify({ requestId: challenge.requestId })
  });
  assert.equal(approval.status, 200);
  const approved = await approval.json();
  assert.equal(approved.credential, undefined);

  const claim = await client.claimPairing(challenge);
  assert.equal(claim.device.id, challenge.requestId);
  assert.equal(claim.confirmationPending, true);
  assert.equal(secureRecord.deviceId, challenge.requestId);
  assert.equal(typeof secureRecord.credential, "string");

  const status = await client.request({ method: "GET", path: "/v1/status" });
  assert.equal(status.ok, true);
  assert.equal((await client.confirmPairing()).confirmed, false);
  assert.equal(status.gateway, "not_connected");

  await client.clearCredential();
  await assert.rejects(
    client.request({ method: "GET", path: "/v1/status" }),
    /not paired/u
  );
});

test("device client refuses insecure or non-loopback configuration and plaintext storage", () => {
  const secureStore = {
    getCredential: async () => null,
    setCredential: async () => {},
    deleteCredential: async () => {}
  };
  assert.throws(() => createBridgeDeviceClient({
    baseUrl: "https://example.com", credentialStore: secureStore, cryptoImpl: webcrypto
  }), /loopback/u);
  assert.throws(() => createBridgeDeviceClient({
    baseUrl: "http://127.0.0.1:18790",
    credentialStore: { getCredential() {}, setCredential() {} },
    cryptoImpl: webcrypto
  }), /secure credential store/u);
});
