import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { createOfflineOutbox } from "../src/offline-outbox.mjs";
import { createOfflineOutboxWorker } from "../src/offline-outbox-worker.mjs";

async function fixture() {
  const directory = await mkdtemp(path.join(tmpdir(), "openclaw-outbox-worker-"));
  const outbox = createOfflineOutbox({
    filePath: path.join(directory, "outbox.enc"),
    masterKey: randomBytes(32).toString("base64url")
  });
  return { directory, outbox };
}

const deviceId = "device-1234";
const idempotencyKey = "z".repeat(43);
const payload = {
  model: "openclaw/default",
  messages: [{ role: "user", content: "Continue my task." }]
};

test("worker dispatches a queued request once and stores the encrypted response", async t => {
  const f = await fixture();
  t.after(async () => { await f.outbox.close(); await rm(f.directory, { recursive: true, force: true }); });
  const queued = await f.outbox.enqueue({ deviceId, idempotencyKey, payload });
  const calls = [];
  const worker = createOfflineOutboxWorker({
    outbox: f.outbox,
    gatewayUrl: "http://127.0.0.1:18789",
    gatewayToken: "g".repeat(32),
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      if (String(url).endsWith("/readyz")) return new Response("ready", { status: 200 });
      return new Response(JSON.stringify({
        choices: [{ message: { role: "assistant", content: "Task resumed." } }]
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
  });
  t.after(() => worker.close());

  const result = await worker.runOnce();
  assert.equal(result.status, "delivered");
  assert.equal(result.id, queued.id);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].options.headers["idempotency-key"], idempotencyKey);
  assert.equal(calls[1].options.redirect, "error");
  const stored = await f.outbox.get({ id: queued.id, deviceId });
  assert.equal(stored.status, "delivered");
  assert.equal(stored.response.choices[0].message.content, "Task resumed.");
  assert.equal(await worker.runOnce().then(value => value.status), "idle");
});

test("worker leaves queued work untouched while Gateway is unavailable", async t => {
  const f = await fixture();
  t.after(async () => { await f.outbox.close(); await rm(f.directory, { recursive: true, force: true }); });
  const queued = await f.outbox.enqueue({ deviceId, idempotencyKey, payload });
  let calls = 0;
  const worker = createOfflineOutboxWorker({
    outbox: f.outbox,
    gatewayUrl: "http://127.0.0.1:18789",
    gatewayToken: "g".repeat(32),
    fetchImpl: async () => { calls++; return new Response("not ready", { status: 503 }); }
  });
  t.after(() => worker.close());
  assert.equal((await worker.runOnce()).status, "gateway_not_ready");
  assert.equal(calls, 1);
  assert.equal((await f.outbox.get({ id: queued.id, deviceId })).status, "queued");
});

test("ambiguous network and server failures become unknown and are not retried", async t => {
  const f = await fixture();
  t.after(async () => { await f.outbox.close(); await rm(f.directory, { recursive: true, force: true }); });
  const queued = await f.outbox.enqueue({ deviceId, idempotencyKey, payload });
  let posts = 0;
  const worker = createOfflineOutboxWorker({
    outbox: f.outbox,
    gatewayUrl: "http://127.0.0.1:18789",
    gatewayToken: "g".repeat(32),
    fetchImpl: async url => {
      if (String(url).endsWith("/readyz")) return new Response("ready", { status: 200 });
      posts++;
      throw new Error("socket closed after request write");
    }
  });
  t.after(() => worker.close());
  assert.equal((await worker.runOnce()).status, "unknown");
  assert.equal((await f.outbox.get({ id: queued.id, deviceId })).status, "unknown");
  assert.equal((await worker.runOnce()).status, "idle");
  assert.equal(posts, 1);
});

test("definitive client rejection is marked failed without retry", async t => {
  const f = await fixture();
  t.after(async () => { await f.outbox.close(); await rm(f.directory, { recursive: true, force: true }); });
  const queued = await f.outbox.enqueue({ deviceId, idempotencyKey, payload });
  const worker = createOfflineOutboxWorker({
    outbox: f.outbox,
    gatewayUrl: "http://127.0.0.1:18789",
    gatewayToken: "g".repeat(32),
    fetchImpl: async url => String(url).endsWith("/readyz")
      ? new Response("ready", { status: 200 })
      : new Response("bad request", { status: 400 })
  });
  t.after(() => worker.close());
  assert.equal((await worker.runOnce()).status, "failed");
  assert.equal((await f.outbox.get({ id: queued.id, deviceId })).status, "failed");
  assert.equal((await worker.runOnce()).status, "idle");
});

test("worker refuses public or non-loopback Gateway URLs", async t => {
  const f = await fixture();
  t.after(async () => { await f.outbox.close(); await rm(f.directory, { recursive: true, force: true }); });
  assert.throws(() => createOfflineOutboxWorker({
    outbox: f.outbox,
    gatewayUrl: "https://example.com",
    gatewayToken: "g".repeat(32)
  }), /loopback/);
  assert.throws(() => createOfflineOutboxWorker({
    outbox: f.outbox,
    gatewayUrl: "http://192.168.1.10:18789",
    gatewayToken: "g".repeat(32)
  }), /loopback/);
});
