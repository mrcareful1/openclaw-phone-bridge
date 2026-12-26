import test from "node:test";
import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import { createHash } from "node:crypto";
import { createBridgeServer } from "../src/bridge-server.mjs";
import { createDeviceKey, signRequest } from "../src/request-auth.mjs";

test("forwards only authenticated non-streaming default-agent chat to loopback Gateway", async t => {
  let captured;
  const gateway = createHttpServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    captured = {
      url: request.url,
      authorization: request.headers.authorization,
      payload: JSON.parse(Buffer.concat(chunks).toString("utf8"))
    };
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ id: "reply-1", choices: [{ message: { content: "hello" } }] }));
  });
  await new Promise(resolve => gateway.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => gateway.close(resolve)));
  const key = createDeviceKey();
  const device = { id: "approved-device", key, status: "active" };
  const used = new Set();
  const bridge = createBridgeServer({
    deviceStore: {
      async getDevice(id) { return id === device.id ? device : null; },
      async listDevices() { return []; }
    },
    replayStore: {
      async claimNonce({ deviceId, nonce }) {
        const identity = `${deviceId}:${nonce}`;
        if (used.has(identity)) return { ok: false, reason: "replayed_nonce" };
        used.add(identity);
        return { ok: true };
      }
    },
    pairingManager: {
      requestPairing() { return {}; },
      async approvePairing() { return { ok: false }; }
    },
    ownerToken: "owner-token-for-gateway-forwarding-tests",
    gatewayUrl: `http://127.0.0.1:${gateway.address().port}`,
    gatewayToken: "gateway-token-that-is-never-forwarded-to-device"
  });
  const address = await bridge.listen();
  t.after(() => bridge.close());

  const body = JSON.stringify({
    model: "openclaw/default",
    user: "attacker-selected-session",
    messages: [{ role: "user", content: "hello" }]
  });
  const timestamp = Date.now();
  const nonce = "abcdefghijklmnop";
  const signature = signRequest({
    key, method: "POST", path: "/v1/chat/completions", timestamp, nonce, body
  });
  const response = await fetch(`http://127.0.0.1:${address.port}/v1/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-bridge-device": device.id,
      "x-bridge-timestamp": String(timestamp),
      "x-bridge-nonce": nonce,
      "x-bridge-signature": signature
    },
    body
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).id, "reply-1");
  assert.deepEqual(captured, {
    url: "/v1/chat/completions",
    authorization: "Bearer gateway-token-that-is-never-forwarded-to-device",
    payload: {
      model: "openclaw/default",
      user: `phone-bridge:${createHash("sha256").update(device.id, "utf8").digest("hex")}`,
      messages: [{ role: "user", content: "hello" }]
    }
  });
});

test("returns a clear unavailable response when Gateway credentials are not configured", async t => {
  const key = createDeviceKey();
  const device = { id: "approved-device", key, status: "active" };
  const bridge = createBridgeServer({
    deviceStore: { async getDevice(id) { return id === device.id ? device : null; }, async listDevices() { return []; } },
    replayStore: { async claimNonce() { return { ok: true }; } },
    pairingManager: { requestPairing() {}, async approvePairing() {} },
    ownerToken: "owner-token-for-gateway-forwarding-tests"
  });
  const address = await bridge.listen();
  t.after(() => bridge.close());
  const body = JSON.stringify({ messages: [{ role: "user", content: "hi" }] });
  const timestamp = Date.now();
  const nonce = "abcdefghijklmnop";
  const signature = signRequest({ key, method: "POST", path: "/v1/chat/completions", timestamp, nonce, body });
  const response = await fetch(`http://127.0.0.1:${address.port}/v1/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-bridge-device": device.id,
      "x-bridge-timestamp": String(timestamp),
      "x-bridge-nonce": nonce,
      "x-bridge-signature": signature
    },
    body
  });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "gateway_not_configured" });
});

test("rejects non-loopback Gateway targets and weak Gateway tokens", () => {
  const base = {
    deviceStore: { getDevice() {}, listDevices() {} },
    replayStore: { claimNonce() {} },
    pairingManager: { requestPairing() {}, approvePairing() {} },
    ownerToken: "owner-token-for-gateway-forwarding-tests"
  };
  assert.throws(() => createBridgeServer({
    ...base, gatewayUrl: "http://example.com:18789", gatewayToken: "x".repeat(32)
  }), /loopback HTTP URL/u);
  assert.throws(() => createBridgeServer({
    ...base, gatewayUrl: "http://127.0.0.1:18789", gatewayToken: "short"
  }), /private token/u);
});
