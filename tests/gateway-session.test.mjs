import test from "node:test";
import assert from "node:assert/strict";
import { createGatewaySession } from "../src/gateway-session.mjs";

const hostDeps = {
  loadOrCreateDeviceIdentity: () => ({
    deviceId: "test-device",
    privateKeyPem: "test-private-key",
    publicKeyPem: "test-public-key"
  }),
  signDevicePayload: () => "signature",
  publicKeyRawBase64UrlFromPem: () => "public-key",
  loadDeviceAuthToken: () => null,
  storeDeviceAuthToken: () => {},
  clearDeviceAuthToken: () => {}
};

test("refuses insecure remote endpoints before creating a client", () => {
  assert.throws(
    () => createGatewaySession({ url: "ws://gateway.example.com:18789", token: "x", hostDeps }),
    (error) => error.code === "insecure_remote"
  );
});

test("requires host-owned persistent identity and token storage", () => {
  assert.throws(
    () => createGatewaySession({ url: "wss://gateway.example.com", token: "x" }),
    /secure device identity and token storage/i
  );
});

test("creates a dormant official-client session and closes safely", async () => {
  const session = createGatewaySession({
    url: "wss://gateway.example.com:18789",
    token: "bootstrap-secret",
    hostDeps
  });
  assert.equal(session.state, "idle");
  await assert.rejects(session.request("health"), /not connected/i);
  await session.close();
  assert.equal(session.state, "closed");
  assert.throws(() => session.start(), /closed/i);
});
