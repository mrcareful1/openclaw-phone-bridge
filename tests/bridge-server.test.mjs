import test from "node:test";
import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { signRequest } from "../src/request-auth.mjs";
import { createBridgeServer } from "../src/bridge-server.mjs";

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
  assert.match(await owner.text(), /Owner Console/u);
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

test("device-authenticated offline outbox supports queue, status and cancellation", async t => {
  const key = randomBytes(32).toString("base64url");
  const queued = {
    id: "123e4567-e89b-12d3-a456-426614174000",
    deviceId: "device-1",
    status: "queued",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    expiresAt: Date.now() + 60_000,
    attempts: 0
  };
  let enqueueArgs;
  const outbox = {
    async enqueue(args) { enqueueArgs = args; return { ...queued, duplicate: false }; },
    async list({ deviceId }) { return deviceId === "device-1" ? [queued] : []; },
    async get({ id, deviceId }) {
      return id === queued.id && deviceId === "device-1"
        ? { ...queued, payload: { messages: [{ role: "user", content: "hello" }] } }
        : null;
    },
    async cancel({ id, deviceId }) { return id === queued.id && deviceId === "device-1"; },
    async purgeTerminal() { return 0; }
  };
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
    offlineOutbox: outbox
  });
  const address = await bridge.listen();
  t.after(() => bridge.close());
  const base = `http://127.0.0.1:${address.port}`;

  async function signedRequest(method, pathname, body = "") {
    const timestamp = Date.now();
    const nonce = randomBytes(24).toString("base64url");
    const signature = signRequest({ key, method, path: pathname, timestamp, nonce, body });
    return fetch(base + pathname, {
      method,
      headers: {
        "x-bridge-device": "device-1",
        "x-bridge-timestamp": String(timestamp),
        "x-bridge-nonce": nonce,
        "x-bridge-signature": signature,
        ...(body ? { "content-type": "application/json" } : {})
      },
      ...(body ? { body } : {})
    });
  }

  const body = JSON.stringify({
    idempotencyKey: "i".repeat(43),
    payload: { user: "phone-bridge:device-session", messages: [{ role: "user", content: "hello offline" }] }
  });
  const accepted = await signedRequest("POST", "/v1/offline/outbox", body);
  assert.equal(accepted.status, 202);
  assert.equal(enqueueArgs.deviceId, "device-1");
  assert.equal(enqueueArgs.payload.model, "openclaw/default");
  assert.equal(enqueueArgs.payload.user, `phone-bridge:${createHash("sha256").update("device-1", "utf8").digest("hex")}`);
  assert.equal(enqueueArgs.payload.messages[0].content, "hello offline");

  const list = await signedRequest("GET", "/v1/offline/outbox");
  assert.equal(list.status, 200);
  assert.equal((await list.json()).items.length, 1);

  const item = await signedRequest("GET", `/v1/offline/outbox/${queued.id}`);
  assert.equal(item.status, 200);
  assert.equal((await item.json()).payload.messages[0].content, "hello");

  const cancelled = await signedRequest("DELETE", `/v1/offline/outbox/${queued.id}`);
  assert.equal(cancelled.status, 200);
  assert.deepEqual(await cancelled.json(), { ok: true });

  const purgeDenied = await fetch(`${base}/v1/offline/outbox/purge`, {
    method: "POST", headers: { "content-type": "application/json" }, body: "{}"
  });
  assert.equal(purgeDenied.status, 401);
  const purgeAllowed = await fetch(`${base}/v1/offline/outbox/purge`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${ownerToken}` },
    body: "{}"
  });
  assert.equal(purgeAllowed.status, 200);
  assert.deepEqual(await purgeAllowed.json(), { removed: 0 });
});

test("offline outbox rejects unsafe payloads and unauthenticated callers", async t => {
  const payload = { messages: [{ role: "user", content: "offline" }] };
  const key = randomBytes(32).toString("base64url");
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
    offlineOutbox: {
      async enqueue() { throw new Error("should_not_enqueue"); },
      async list() { return []; },
      async get() { return null; },
      async cancel() { return false; },
      async purgeTerminal() { return 0; }
    }
  });
  const address = await bridge.listen();
  t.after(() => bridge.close());
  const url = `http://127.0.0.1:${address.port}/v1/offline/outbox`;
  const unauthenticated = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ idempotencyKey: "i".repeat(43), payload })
  });
  assert.equal(unauthenticated.status, 401);

  const body = JSON.stringify({
    idempotencyKey: "i".repeat(43),
    payload: { messages: [{ role: "tool", content: "untrusted tool result" }] }
  });
  const timestamp = Date.now();
  const nonce = randomBytes(24).toString("base64url");
  const signature = signRequest({ key, method: "POST", path: "/v1/offline/outbox", timestamp, nonce, body });
  const rejected = await fetch(url, {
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
  assert.equal(rejected.status, 400);

  const invalidSessionBody = JSON.stringify({
    idempotencyKey: "j".repeat(43),
    payload: {
      user: "x".repeat(129),
      messages: [{ role: "user", content: "offline" }]
    }
  });
  const sessionTimestamp = Date.now();
  const sessionNonce = randomBytes(24).toString("base64url");
  const sessionSignature = signRequest({
    key, method: "POST", path: "/v1/offline/outbox",
    timestamp: sessionTimestamp, nonce: sessionNonce, body: invalidSessionBody
  });
  const invalidSession = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-bridge-device": "device-1",
      "x-bridge-timestamp": String(sessionTimestamp),
      "x-bridge-nonce": sessionNonce,
      "x-bridge-signature": sessionSignature
    },
    body: invalidSessionBody
  });
  assert.equal(invalidSession.status, 400);
});
