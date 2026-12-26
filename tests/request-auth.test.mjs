import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  createDeviceKey,
  signRequest,
  verifyRequest,
  REQUEST_AUTH_MAX_SKEW_MS
} from "../src/request-auth.mjs";

function request(key, overrides = {}) {
  const base = {
    key,
    method: "POST",
    path: "/v1/bridge/messages",
    timestamp: 1_800_000_000_000,
    nonce: randomBytes(18).toString("base64url"),
    body: Buffer.from("payload")
  };
  const value = { ...base, ...overrides };
  value.signature = signRequest(value);
  return value;
}

test("creates a cryptographically random 32-byte device key", () => {
  const key = createDeviceKey();
  assert.match(key, /^[A-Za-z0-9_-]{43}$/u);
  assert.equal(Buffer.from(key, "base64url").length, 32);
});

test("signs and verifies a request exactly once", () => {
  const key = createDeviceKey();
  const value = request(key);
  const seenNonces = new Map();
  assert.deepEqual(verifyRequest(value, { nowMs: value.timestamp, seenNonces }), { ok: true });
  assert.deepEqual(verifyRequest(value, { nowMs: value.timestamp, seenNonces }), {
    ok: false, reason: "replayed_nonce"
  });
});

test("rejects altered body, path, method, or timestamp", () => {
  const key = createDeviceKey();
  const original = request(key);
  for (const change of [
    { body: Buffer.from("altered") },
    { path: "/v1/bridge/admin" },
    { method: "GET" },
    { timestamp: original.timestamp + 1 }
  ]) {
    const seenNonces = new Map();
    assert.deepEqual(verifyRequest({ ...original, ...change }, {
      nowMs: original.timestamp, seenNonces
    }), { ok: false, reason: "invalid_signature" });
  }
});

test("rejects requests outside the five-minute timestamp window", () => {
  const key = createDeviceKey();
  const value = request(key);
  assert.deepEqual(verifyRequest(value, {
    nowMs: value.timestamp + REQUEST_AUTH_MAX_SKEW_MS + 1,
    seenNonces: new Map()
  }), { ok: false, reason: "timestamp_outside_window" });
});

test("expires old nonces before checking replay", () => {
  const key = createDeviceKey();
  const value = request(key);
  const nowMs = value.timestamp + 1000;
  const seenNonces = new Map([[value.nonce, nowMs - 1]]);
  assert.deepEqual(verifyRequest(value, { nowMs, seenNonces }), { ok: true });
});

test("rejects malformed keys, paths, methods, and nonces", () => {
  const key = createDeviceKey();
  const value = request(key);
  for (const change of [
    { key: "short" },
    { path: "https://example.com" },
    { path: "/bad\npath" },
    { method: "post" },
    { nonce: "tiny" }
  ]) {
    assert.throws(() => signRequest({ ...value, ...change }));
  }
});

test("does not accept a missing per-device replay cache", () => {
  const value = request(createDeviceKey());
  assert.throws(() => verifyRequest(value), /per-device nonce Map/u);
});
