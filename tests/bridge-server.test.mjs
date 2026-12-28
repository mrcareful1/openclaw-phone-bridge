import test from "node:test";
import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import { createBridgeServer } from "../src/bridge-server.mjs";
import { createDeviceKey, signRequest } from "../src/request-auth.mjs";

const ownerToken = "owner-token-for-tests-with-more-than-32-chars";
function setup(maxBodyBytes = 64 * 1024) {
  const pending = new Map();
  const approvedRequests = new Map();
  let approved = false;
  const devices = [];
  const pairingManager = {
    requestPairing({ name }) {
      const item = { requestId: "request-1", name, pairingCode: "12345678" };
      pending.set(item.requestId, item);
      return item;
    },
    listPending() { return [...pending.values()].map(({ pairingCode, ...rest }) => rest); },
    async approvePairing({ requestId, pairingCode }) {
      const item = pending.get(requestId);
      if (!item || !approved) return { ok: false, reason: "owner_denied" };
      pending.delete(requestId);
      approvedRequests.set(requestId, item);
      return { ok: true, device: { id: "device-1", name: item.name } };
    },
    claimCredential({ requestId, pairingCode }) {
      const item = approvedRequests.get(requestId);
      if (!item || pairingCode !== item.pairingCode) return { ok: false, reason: "invalid" };
      approvedRequests.delete(requestId);
      return { ok: true, device: { id: "device-1", name: item.name }, credential: "one-time-secret" };
    },
    rejectPairing({ requestId }) { return pending.delete(requestId); }
  };
  const bridge = createBridgeServer({
    deviceStore: {
      async getDevice() { return null; },
      async listDevices() { return devices; },
      async revokeDevice(id) { return id === "device-1"; }
    },
    replayStore: { async claimNonce() { return { ok: true }; } },
    pairingManager,
    ownerToken,
    maxBodyBytes
  });
  return { bridge, setApproved: value => { approved = value; } };
}

test("binds only to loopback, reports Gateway state, and serves the owner console", async t => {
  const { bridge } = setup();
  const address = await bridge.listen();
  t.after(() => bridge.close());
  assert.equal(address.host, "127.0.0.1");
  const response = await fetch(`http://127.0.0.1:${address.port}/healthz`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true, service: "openclaw-phone-bridge", gateway: "not_connected"
  });
  const owner = await fetch(`http://127.0.0.1:${address.port}/owner`);
  assert.equal(owner.status, 200);
  const ownerHtml = await owner.text();
  assert.match(ownerHtml, /Owner Console/u);
  assert.match(ownerHtml, /Device memory permissions/u);
  assert.match(ownerHtml, /allowModelContext/u);
  assert.match(ownerHtml, /Permission audit history/u);
});

test("requires owner authentication to view pending pairings and devices", async t => {
  const { bridge } = setup();
  const address = await bridge.listen();
  t.after(() => bridge.close());
  const pending = await fetch(`http://127.0.0.1:${address.port}/v1/pairing/pending`);
  assert.equal(pending.status, 401);
  const devices = await fetch(`http://127.0.0.1:${address.port}/v1/devices`);
  assert.equal(devices.status, 401);
  const allowed = await fetch(`http://127.0.0.1:${address.port}/v1/devices`, {
    headers: { authorization: `Bearer ${ownerToken}` }
  });
  assert.equal(allowed.status, 200);
});

test("pairing requires owner-authenticated approval and returns credential only there", async t => {
  const { bridge, setApproved } = setup();
  const address = await bridge.listen();
  t.after(() => bridge.close());
  const base = `http://127.0.0.1:${address.port}`;
  const request = await fetch(`${base}/v1/pairing/request`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Test phone" })
  });
  assert.equal(request.status, 201);
  const pairing = await request.json();
  const denied = await fetch(`${base}/v1/pairing/approve`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ requestId: pairing.requestId, pairingCode: pairing.pairingCode })
  });
  assert.equal(denied.status, 401);
  setApproved(true);
  const approved = await fetch(`${base}/v1/pairing/approve`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${ownerToken}` },
    body: JSON.stringify({ requestId: pairing.requestId, pairingCode: pairing.pairingCode })
  });
  assert.equal(approved.status, 200);
  assert.equal((await approved.json()).credential, undefined);
  const claim = await fetch(`${base}/v1/pairing/claim`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ requestId: pairing.requestId, pairingCode: pairing.pairingCode })
  });
  assert.equal(claim.status, 200);
  assert.equal((await claim.json()).credential, "one-time-secret");
});

test("rejects oversized and malformed JSON bodies", async t => {
  const { bridge } = setup(8);
  const address = await bridge.listen();
  t.after(() => bridge.close());
  const base = `http://127.0.0.1:${address.port}`;
  const malformed = await fetch(`${base}/v1/pairing/request`, {
    method: "POST", body: "{"
  });
  assert.equal(malformed.status, 400);
  const oversized = await fetch(`${base}/v1/pairing/request`, {
    method: "POST", body: JSON.stringify({ name: "This body exceeds the configured test limit" })
  });
  assert.equal(oversized.status, 413);
});


test("device revocation requires owner authentication", async t => {
  const { bridge } = setup();
  const address = await bridge.listen();
  t.after(() => bridge.close());
  const url = `http://127.0.0.1:${address.port}/v1/devices/revoke`;
  const denied = await fetch(url, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ deviceId: "device-1" })
  });
  assert.equal(denied.status, 401);
  const allowed = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${ownerToken}` },
    body: JSON.stringify({ deviceId: "device-1" })
  });
  assert.equal(allowed.status, 200);
  assert.deepEqual(await allowed.json(), { ok: true });
});

test("reports Gateway readiness only after a successful /readyz probe", async t => {
  const gateway = createHttpServer((request, response) => {
    if (request.url === "/readyz") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ready: true }));
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise(resolve => gateway.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => gateway.close(resolve)));

  const gatewayPort = gateway.address().port;
  const pairingManager = {
    requestPairing() { return {}; },
    approvePairing() { return { ok: false }; }
  };
  const bridge = createBridgeServer({
    deviceStore: {
      async getDevice() { return null; },
      async listDevices() { return []; }
    },
    replayStore: { async claimNonce() { return { ok: true }; } },
    pairingManager,
    ownerToken,
    gatewayUrl: `http://127.0.0.1:${gatewayPort}`,
    gatewayToken: "test-gateway-token-long-enough"
  });
  const address = await bridge.listen();
  t.after(() => bridge.close());

  const response = await fetch(`http://127.0.0.1:${address.port}/healthz`);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).gateway, "ready");
});

test("memory reads require a signed paired device and use the trusted memory reader", async t => {
  const key = createDeviceKey();
  let readerCalls = 0;
  const bridge = createBridgeServer({
    deviceStore: {
      async getDevice(id) { return id === "device-1" ? { id, key } : null; },
      async listDevices() { return []; }
    },
    replayStore: { async claimNonce() { return { ok: true }; } },
    pairingManager: {
      requestPairing() { return {}; },
      approvePairing() { return { ok: false }; }
    },
    ownerToken,
    memoryReader: {
      async readForDevice({ device }) {
        readerCalls++;
        assert.equal(device.id, "device-1");
        return [{ memoryId: "fact-1", content: "Scoped owner-approved memory." }];
      }
    }
  });
  const address = await bridge.listen();
  t.after(() => bridge.close());
  const timestamp = Date.now();
  const nonce = "memory-read-nonce-0001";
  const path = "/v1/memory/current";
  const signature = signRequest({ key, method: "GET", path, timestamp, nonce, body: "" });
  const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
    method: "GET",
    headers: {
      "x-bridge-device": "device-1",
      "x-bridge-timestamp": String(timestamp),
      "x-bridge-nonce": nonce,
      "x-bridge-signature": signature
    }
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).records[0].memoryId, "fact-1");
  assert.equal(readerCalls, 1);
});

test("rejects device-supplied system and developer roles before Gateway forwarding", async t => {
  const key = createDeviceKey();
  let forwarded = 0;
  const gateway = createHttpServer((request, response) => {
    if (request.url === "/v1/chat/completions") {
      forwarded++;
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ choices: [] }));
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise(resolve => gateway.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => gateway.close(resolve)));
  const bridge = createBridgeServer({
    deviceStore: {
      async getDevice(id) { return id === "device-1" ? { id, key } : null; },
      async listDevices() { return []; }
    },
    replayStore: { async claimNonce() { return { ok: true }; } },
    pairingManager: { requestPairing() { return {}; }, approvePairing() { return { ok: false }; } },
    ownerToken,
    gatewayUrl: `http://127.0.0.1:${gateway.address().port}`,
    gatewayToken: "test-gateway-token-long-enough"
  });
  const address = await bridge.listen();
  t.after(() => bridge.close());
  let sequence = 0;
  async function send(messages) {
    const path = "/v1/chat/completions";
    const body = JSON.stringify({ messages });
    const timestamp = Date.now();
    const nonce = `chat-role-test-nonce-${++sequence}`;
    const signature = signRequest({ key, method: "POST", path, timestamp, nonce, body });
    return fetch(`http://127.0.0.1:${address.port}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-bridge-device": "device-1",
        "x-bridge-timestamp": String(timestamp),
        "x-bridge-nonce": nonce,
        "x-bridge-signature": signature
      },
      body
    });
  }
  for (const role of ["system", "developer", "tool"]) {
    const response = await send([{ role, content: "untrusted privileged instruction" }]);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid_chat_request" });
  }
  assert.equal(forwarded, 0);
  const accepted = await send([{ role: "user", content: "Hello" }]);
  assert.equal(accepted.status, 200);
  assert.equal(forwarded, 1);
});
