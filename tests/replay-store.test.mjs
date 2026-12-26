import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, chmod } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createReplayStore, createReplayStoreMasterKey } from "../src/replay-store.mjs";

async function fixture(maxEntries = 100) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oc-replay-store-"));
  const filePath = path.join(dir, "private", "replays.enc");
  const masterKey = createReplayStoreMasterKey();
  return { dir, filePath, masterKey, store: createReplayStore({ filePath, masterKey, maxEntries }) };
}

test("persists replay claims encrypted across store recreation", async t => {
  const f = await fixture();
  t.after(() => rm(f.dir, { recursive: true, force: true }));
  const claim = { deviceId: "device-1", nonce: "abcdefghijklmnop", nowMs: 1000, expiresAt: 2000 };
  assert.deepEqual(await f.store.claimNonce(claim), { ok: true });
  const raw = await readFile(f.filePath, "utf8");
  assert.equal(raw.includes(claim.deviceId), false);
  assert.equal(raw.includes(claim.nonce), false);
  assert.equal((await stat(f.filePath)).mode & 0o777, 0o600);
  const reopened = createReplayStore({ filePath: f.filePath, masterKey: f.masterKey });
  assert.deepEqual(await reopened.claimNonce(claim), { ok: false, reason: "replayed_nonce" });
});

test("separates nonce namespaces by device and prunes expired entries", async t => {
  const f = await fixture();
  t.after(() => rm(f.dir, { recursive: true, force: true }));
  const base = { nonce: "abcdefghijklmnop", nowMs: 1000, expiresAt: 2000 };
  assert.deepEqual(await f.store.claimNonce({ ...base, deviceId: "one" }), { ok: true });
  assert.deepEqual(await f.store.claimNonce({ ...base, deviceId: "two" }), { ok: true });
  assert.deepEqual(await f.store.claimNonce({
    deviceId: "one", nonce: "qrstuvwxyzABCDEF", nowMs: 2000, expiresAt: 3000
  }), { ok: true });
});

test("fails closed when capacity is reached and allows claims after expiry", async t => {
  const f = await fixture(1);
  t.after(() => rm(f.dir, { recursive: true, force: true }));
  assert.deepEqual(await f.store.claimNonce({
    deviceId: "one", nonce: "abcdefghijklmnop", nowMs: 100, expiresAt: 200
  }), { ok: true });
  assert.deepEqual(await f.store.claimNonce({
    deviceId: "two", nonce: "qrstuvwxyzABCDEF", nowMs: 100, expiresAt: 200
  }), { ok: false, reason: "replay_store_full" });
  assert.deepEqual(await f.store.claimNonce({
    deviceId: "two", nonce: "qrstuvwxyzABCDEF", nowMs: 200, expiresAt: 300
  }), { ok: true });
});

test("serializes concurrent claims and refuses tampering, wrong keys and broad permissions", async t => {
  const f = await fixture();
  t.after(() => rm(f.dir, { recursive: true, force: true }));
  const input = { deviceId: "one", nonce: "abcdefghijklmnop", nowMs: 100, expiresAt: 200 };
  const results = await Promise.all(Array.from({ length: 8 }, () => f.store.claimNonce(input)));
  assert.equal(results.filter(x => x.ok).length, 1);
  const wrong = createReplayStore({ filePath: f.filePath, masterKey: createReplayStoreMasterKey() });
  await assert.rejects(wrong.claimNonce({
    deviceId: "two", nonce: "qrstuvwxyzABCDEF", nowMs: 100, expiresAt: 200
  }), /authentication failed/u);
  await chmod(f.filePath, 0o644);
  await assert.rejects(f.store.claimNonce({
    deviceId: "two", nonce: "qrstuvwxyzABCDEF", nowMs: 100, expiresAt: 200
  }), /permissions are too broad/u);
});
