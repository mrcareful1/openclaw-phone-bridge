import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { createOfflineOutbox } from "../src/offline-outbox.mjs";

async function fixture(options = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "openclaw-outbox-"));
  const filePath = path.join(directory, "outbox.enc");
  const masterKey = randomBytes(32).toString("base64url");
  const outbox = createOfflineOutbox({ filePath, masterKey, ...options });
  return { directory, filePath, masterKey, outbox };
}

const payload = {
  model: "openclaw/default",
  messages: [{ role: "user", content: "Please summarize my notes." }]
};
const deviceId = "device-1234";
const idempotencyKey = "a".repeat(43);

test("outbox encrypts payloads and deduplicates the same idempotency key", async t => {
  const f = await fixture();
  t.after(async () => { await f.outbox.close(); await rm(f.directory, { recursive: true, force: true }); });
  const first = await f.outbox.enqueue({ deviceId, idempotencyKey, payload, nowMs: 1000 });
  const duplicate = await f.outbox.enqueue({ deviceId, idempotencyKey, payload, nowMs: 1001 });
  assert.equal(first.id, duplicate.id);
  assert.equal(duplicate.duplicate, true);
  assert.equal(first.status, "queued");

  const stored = await readFile(f.filePath, "utf8");
  assert.equal(stored.includes("Please summarize my notes."), false);
  assert.equal(stored.includes("openclaw/default"), false);
  assert.equal((await stat(f.filePath)).mode & 0o077, 0);

  const item = await f.outbox.get({ id: first.id, deviceId, nowMs: 1002 });
  assert.deepEqual(item.payload, payload);
  const listed = await f.outbox.list({ deviceId, nowMs: 1002 });
  assert.equal(listed.length, 1);
  assert.equal(Object.hasOwn(listed[0], "payload"), false);
});

test("reusing an idempotency key for a different payload is rejected", async t => {
  const f = await fixture();
  t.after(async () => { await f.outbox.close(); await rm(f.directory, { recursive: true, force: true }); });
  await f.outbox.enqueue({ deviceId, idempotencyKey, payload });
  await assert.rejects(
    f.outbox.enqueue({
      deviceId, idempotencyKey,
      payload: { ...payload, messages: [{ role: "user", content: "Different request" }] }
    }),
    /different payload/
  );
});

test("claims one item and records successful delivery exactly once", async t => {
  const f = await fixture();
  t.after(async () => { await f.outbox.close(); await rm(f.directory, { recursive: true, force: true }); });
  const queued = await f.outbox.enqueue({ deviceId, idempotencyKey, payload, nowMs: 1000 });
  const claim = await f.outbox.claimNext({ nowMs: 2000 });
  assert.equal(claim.id, queued.id);
  assert.equal(claim.attempt, 1);
  assert.equal(await f.outbox.claimNext({ nowMs: 2001 }), null);

  const delivered = await f.outbox.markDelivered({
    id: claim.id,
    claimToken: claim.claimToken,
    response: { choices: [{ message: { role: "assistant", content: "Done." } }] },
    responseStatus: 200,
    nowMs: 3000
  });
  assert.equal(delivered.status, "delivered");
  const item = await f.outbox.get({ id: queued.id, deviceId });
  assert.equal(item.payload, null);
  assert.equal(item.response.choices[0].message.content, "Done.");
  await assert.rejects(
    f.outbox.markDelivered({ id: claim.id, claimToken: claim.claimToken, response: {}, nowMs: 4000 }),
    /lease/
  );
});

test("process restart converts an in-flight dispatch to unknown and never retries it", async t => {
  const now = Date.now();
  const f = await fixture({ clock: () => now });
  t.after(async () => { await f.outbox.close(); await rm(f.directory, { recursive: true, force: true }); });
  const queued = await f.outbox.enqueue({ deviceId, idempotencyKey, payload, nowMs: now });
  const claim = await f.outbox.claimNext({ nowMs: now + 1_000 });
  assert.equal(claim.id, queued.id);
  await f.outbox.close();

  const restarted = createOfflineOutbox({
    filePath: f.filePath, masterKey: f.masterKey, clock: () => now + 2_000
  });
  f.outbox = restarted;
  const item = await restarted.get({ id: queued.id, deviceId });
  assert.equal(item.status, "unknown");
  assert.equal(await restarted.claimNext(), null);
  assert.equal(item.payload.messages[0].content, payload.messages[0].content);
});

test("ambiguous delivery is not automatically retried; queued work can be cancelled", async t => {
  const f = await fixture();
  t.after(async () => { await f.outbox.close(); await rm(f.directory, { recursive: true, force: true }); });
  const first = await f.outbox.enqueue({ deviceId, idempotencyKey, payload });
  const claim = await f.outbox.claimNext();
  await f.outbox.markUnknown({
    id: claim.id, claimToken: claim.claimToken, reason: "network_outcome_unknown"
  });
  assert.equal((await f.outbox.get({ id: first.id, deviceId })).status, "unknown");
  assert.equal(await f.outbox.claimNext(), null);

  const second = await f.outbox.enqueue({
    deviceId, idempotencyKey: "b".repeat(43), payload: { messages: [{ role: "user", content: "Cancel me" }] }
  });
  assert.equal(await f.outbox.cancel({ id: second.id, deviceId }), true);
  assert.equal((await f.outbox.get({ id: second.id, deviceId })).status, "cancelled");
});

test("queue capacity fails closed without dropping older work", async t => {
  const f = await fixture({ maxEntries: 1, maxPerDevice: 1 });
  t.after(async () => { await f.outbox.close(); await rm(f.directory, { recursive: true, force: true }); });
  await f.outbox.enqueue({ deviceId, idempotencyKey, payload });
  await assert.rejects(
    f.outbox.enqueue({
      deviceId, idempotencyKey: "c".repeat(43),
      payload: { messages: [{ role: "user", content: "Second" }] }
    }),
    /full/
  );
  assert.equal((await f.outbox.list({ deviceId })).length, 1);
});

test("expired queued items are marked expired and never claimed", async t => {
  const f = await fixture({ defaultTtlMs: 60_000 });
  t.after(async () => { await f.outbox.close(); await rm(f.directory, { recursive: true, force: true }); });
  const queued = await f.outbox.enqueue({ deviceId, idempotencyKey, payload, nowMs: 1000 });
  assert.equal(await f.outbox.claimNext({ nowMs: 61_001 }), null);
  assert.equal((await f.outbox.get({ id: queued.id, deviceId })).status, "expired");
});

test("tampered encrypted outbox fails authentication", async t => {
  const f = await fixture();
  t.after(async () => { await f.outbox.close(); await rm(f.directory, { recursive: true, force: true }); });
  await f.outbox.enqueue({ deviceId, idempotencyKey, payload });
  let stored = await readFile(f.filePath, "utf8");
  const envelope = JSON.parse(stored);
  const changed = envelope.ciphertext[0] === "A" ? "B" : "A";
  envelope.ciphertext = changed + envelope.ciphertext.slice(1);
  await chmod(f.filePath, 0o600);
  const { writeFile } = await import("node:fs/promises");
  await writeFile(f.filePath, JSON.stringify(envelope), { mode: 0o600 });
  await assert.rejects(f.outbox.list({ deviceId }), /authentication failed/);
});

test("validates device identity, idempotency keys and bounded payloads", async t => {
  const f = await fixture();
  t.after(async () => { await f.outbox.close(); await rm(f.directory, { recursive: true, force: true }); });
  await assert.rejects(
    f.outbox.enqueue({ deviceId: "owner@example.com", idempotencyKey, payload }),
    /device ID/
  );
  await assert.rejects(
    f.outbox.enqueue({ deviceId, idempotencyKey: "bad", payload }),
    /Idempotency key/
  );
  await assert.rejects(
    f.outbox.enqueue({
      deviceId, idempotencyKey: "d".repeat(43),
      payload: { text: "x".repeat(65 * 1024) }
    }),
    /64 KiB/
  );
});
test("concurrent duplicate submissions serialize to one durable queue item", async t => {
  const f = await fixture();
  t.after(async () => { await f.outbox.close(); await rm(f.directory, { recursive: true, force: true }); });
  const results = await Promise.all(Array.from({ length: 12 }, () =>
    f.outbox.enqueue({ deviceId, idempotencyKey, payload })
  ));
  assert.equal(new Set(results.map(item => item.id)).size, 1);
  assert.equal(results.filter(item => item.duplicate).length, 11);
  assert.equal((await f.outbox.list({ deviceId })).length, 1);
});

test("terminal records retain idempotency history before safe pruning", async t => {
  const f = await fixture({ defaultTtlMs: 60_000 });
  t.after(async () => { await f.outbox.close(); await rm(f.directory, { recursive: true, force: true }); });
  const queued = await f.outbox.enqueue({ deviceId, idempotencyKey, payload, nowMs: 1_000 });
  const claim = await f.outbox.claimNext({ nowMs: 2_000 });
  await f.outbox.markDelivered({
    id: claim.id, claimToken: claim.claimToken, response: { ok: true }, nowMs: 3_000
  });
  const beforeRetention = queued.expiresAt + 7 * 24 * 60 * 60 * 1000 - 1;
  assert.equal(await f.outbox.purgeTerminal({ beforeMs: beforeRetention }), 0);
  const afterRetention = beforeRetention + 1;
  assert.equal(await f.outbox.purgeTerminal({ beforeMs: afterRetention }), 1);
  assert.equal(await f.outbox.get({ id: queued.id, deviceId }), null);
});

