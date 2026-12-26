import test from "node:test";
import assert from "node:assert/strict";
import { validateGatewayEndpoint } from "../src/endpoint-policy.mjs";

test("accepts secure remote Gateway endpoints without exposing query secrets", () => {
  const result = validateGatewayEndpoint("wss://gateway.example.com:9443/openclaw?token=secret#x");
  assert.equal(result.ok, true);
  assert.equal(result.transport, "secure-websocket");
  assert.equal(result.port, "9443");
  assert.equal(result.path, "/openclaw");
  assert.equal(JSON.stringify(result).includes("secret"), false);
});

test("allows plaintext WebSocket only for local or private network hosts", () => {
  for (const host of ["localhost", "127.0.0.1", "192.168.1.20", "10.2.3.4", "gateway.local", "[::1]", "[fd00::2]"]) {
    assert.equal(validateGatewayEndpoint(`ws://${host}:18789`).ok, true, host);
  }
  for (const host of ["gateway.example.com", "8.8.8.8", "172.32.0.1"]) {
    const result = validateGatewayEndpoint(`ws://${host}:18789`);
    assert.equal(result.ok, false, host);
    assert.equal(result.code, "insecure_remote");
  }
});

test("rejects invalid schemes, malformed URLs, and embedded credentials", () => {
  assert.equal(validateGatewayEndpoint("").code, "empty");
  assert.equal(validateGatewayEndpoint("https://gateway.example.com").code, "unsupported_scheme");
  assert.equal(validateGatewayEndpoint("not a url").code, "invalid_url");
  assert.equal(validateGatewayEndpoint("wss://user:pass@gateway.example.com").code, "unsafe_url");
});

test("does not return query strings, fragments, or credential values", () => {
  const result = validateGatewayEndpoint("wss://gateway.example.com/path?auth=private#fragment");
  assert.equal(result.ok, true);
  assert.equal(JSON.stringify(result).includes("private"), false);
  assert.equal(JSON.stringify(result).includes("fragment"), false);
});
