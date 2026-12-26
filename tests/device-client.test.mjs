import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createDeviceStore } from "../src/device-store.mjs";
import { createReplayStore } from "../src/replay-store.mjs";
import { createPairingManager } from "../src/pairing.mjs";
import { createBridgeServer } from "../src/bridge-server.mjs";
import { createBridgeDeviceClient } from "../src/device-client.mjs";
import { createOfflineOutbox } from "../src/offline-outbox.mjs";

test("device client completes owner-approved pairing and signs requests with Web Crypto", async t => {
  const deviceRecords = new Map();
  const deviceStore = {
    async addDevice({ name, key }) {
      const device = { id: "paired-device", name, key, status: "active" };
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
  const stateDir = await mkdtemp(path.join(tmpdir(), "bridge-device-client-"));
  const offlineOutbox = createOfflineOutbox({
    filePath: path.join(stateDir, "offline-outbox.enc"),
    masterKey: randomBytes(32).toString("base64url")
  });
  const bridge = createBridgeServer({
    deviceStore, replayStore, pairingManager, ownerToken, offlineOutbox
  });
  const address = await bridge.listen();
  t.after(async () => {
    await bridge.close();
    await offlineOutbox.close();
    await rm(stateDir, { recursive: true, force: true });
  });

  let secureRecord = null;
  const credentialStore = {
    async getCredential() { return secureRecord; },
    async setCredential(value) { secureRecord = value; },
    async deleteCredential() { secureRecord = null; }
  };
  const client = createBridgeDeviceClient({
    baseUrl: `http://127.0.0.1:${address.port}`,
    credentialStore,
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
  assert.equal(claim.device.id, "paired-device");
  assert.equal(secureRecord.deviceId, "paired-device");
  assert.equal(typeof secureRecord.credential, "string");

  const status = await client.request({ method: "GET", path: "/v1/status" });
  assert.equal(status.ok, true);
  assert.equal(status.gateway, "not_connected");

  const queued = await client.queueChat({
    messages: [{ role: "user", content: "Queue this until Gateway is online." }]
  });
  assert.equal(queued.status, "queued");
  assert.match(queued.idempotencyKey, /^[A-Za-z0-9_-]{43}$/u);
  const queueList = await client.listQueued();
  assert.equal(queueList.items.length, 1);
  const queueItem = await client.getQueued(queued.id);
  assert.equal(queueItem.payload.messages[0].content, "Queue this until Gateway is online.");
  assert.match(queueItem.payload.user, /^phone-bridge:[a-f0-9]{64}$/u);
  assert.deepEqual(await client.cancelQueued(queued.id), { ok: true });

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
