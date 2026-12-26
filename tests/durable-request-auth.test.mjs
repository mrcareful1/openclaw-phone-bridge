import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createDeviceKey, signRequest } from "../src/request-auth.mjs";
import { createReplayStore, createReplayStoreMasterKey } from "../src/replay-store.mjs";
import { verifyRequestDurable } from "../src/durable-request-auth.mjs";

test("durable verifier rejects replay after process/store recreation", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oc-durable-auth-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, "replays.enc");
  const masterKey = createReplayStoreMasterKey();
  const store = createReplayStore({ filePath, masterKey });
  const key = createDeviceKey();
  const input = {
    key, method: "POST", path: "/v1/bridge/messages", timestamp: 1_800_000_000_000,
    nonce: "abcdefghijklmnop", body: "payload"
  };
  input.signature = signRequest(input);
  assert.deepEqual(await verifyRequestDurable(input, {
    nowMs: input.timestamp, replayStore: store, deviceId: "trusted-device-id"
  }), { ok: true });
  const reopened = createReplayStore({ filePath, masterKey });
  assert.deepEqual(await verifyRequestDurable(input, {
    nowMs: input.timestamp, replayStore: reopened, deviceId: "trusted-device-id"
  }), { ok: false, reason: "replayed_nonce" });
});

test("durable verifier does not consume nonce for invalid signature", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oc-durable-auth-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = createReplayStore({
    filePath: path.join(dir, "replays.enc"), masterKey: createReplayStoreMasterKey()
  });
  const input = {
    key: createDeviceKey(), method: "POST", path: "/v1/test",
    timestamp: 1_800_000_000_000, nonce: "abcdefghijklmnop", body: "body",
    signature: "invalid"
  };
  assert.deepEqual(await verifyRequestDurable(input, {
    nowMs: input.timestamp, replayStore: store, deviceId: "device"
  }), { ok: false, reason: "invalid_signature" });
  assert.deepEqual(await store.claimNonce({
    deviceId: "device", nonce: input.nonce, nowMs: input.timestamp,
    expiresAt: input.timestamp + 300_000
  }), { ok: true });
});

test("requires trusted device identity and durable replay store", async () => {
  await assert.rejects(verifyRequestDurable({}, {}), /durable replay store/u);
  const key = createDeviceKey();
  const input = {
    key, method: "POST", path: "/x", timestamp: 1000,
    nonce: "abcdefghijklmnop", body: ""
  };
  input.signature = signRequest(input);
  const store = { claimNonce: async () => ({ ok: true }) };
  await assert.rejects(verifyRequestDurable(input, { nowMs: 1000, replayStore: store }), /trusted authenticated device ID/u);
});
