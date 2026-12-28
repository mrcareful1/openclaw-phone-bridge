import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, chmod } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createMemoryStore, createMemoryStoreMasterKey } from "../src/memory-store.mjs";

async function fixture(maxRecords = 100, masterKey = createMemoryStoreMasterKey()) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oc-memory-store-"));
  const filePath = path.join(dir, "private", "memory.enc");
  return { dir, filePath, masterKey, store: createMemoryStore({ filePath, masterKey, maxRecords }) };
}
const scope = { ownerId: "owner-1", subjectType: "person", subjectId: "contact-42", namespace: "relationship" };
const record = { scope, content: "Prefers a call on Wednesday.", source: "Owner-confirmed conversation, 2026-12-28", status: "owner_confirmed", sensitivity: "personal", confidence: 1 };

test("encrypts scoped records and persists them across store recreation", async t => {
  const f = await fixture(); t.after(() => rm(f.dir, { recursive: true, force: true }));
  await f.store.record(record);
  const raw = await readFile(f.filePath, "utf8");
  assert.equal(raw.includes(record.content), false);
  assert.equal(raw.includes(scope.subjectId), false);
  assert.equal((await stat(f.filePath)).mode & 0o777, 0o600);
  const reopened = createMemoryStore({ filePath: f.filePath, masterKey: f.masterKey });
  assert.equal((await reopened.getCurrent({ scope }))[0].content, record.content);
});

test("isolates people, projects, owners, and business namespaces", async t => {
  const f = await fixture(); t.after(() => rm(f.dir, { recursive: true, force: true }));
  await f.store.record(record);
  const otherPerson = { ...scope, subjectId: "contact-43" };
  const project = { ...scope, subjectType: "project", subjectId: "openclaw" };
  const business = { ...scope, subjectType: "business", subjectId: "stemcell-wellness", namespace: "products" };
  assert.deepEqual(await f.store.getCurrent({ scope: otherPerson }), []);
  assert.deepEqual(await f.store.getCurrent({ scope: project }), []);
  assert.deepEqual(await f.store.getCurrent({ scope: business }), []);
  assert.deepEqual(await f.store.getCurrent({ scope: { ...scope, namespace: "private" } }), []);
});

test("corrections append history and supersede the previous version", async t => {
  const f = await fixture(); t.after(() => rm(f.dir, { recursive: true, force: true }));
  const first = await f.store.record({ ...record, memoryId: "fact-1" });
  const second = await f.store.record({ ...record, memoryId: "fact-1", content: "Prefers a call on Thursday.", status: "owner_confirmed" });
  const history = await f.store.history({ scope, memoryId: "fact-1" });
  assert.equal(history.length, 2);
  assert.equal(history[0].status, "superseded");
  assert.equal(history[1].supersedesVersionId, first.versionId);
  assert.equal((await f.store.getCurrent({ scope })).find(x => x.memoryId === "fact-1").content, "Prefers a call on Thursday.");
  assert.equal(second.versionId, history[1].versionId);
  await assert.rejects(f.store.record({ ...record, memoryId: "fact-1", scope: { ...scope, subjectId: "contact-43" } }), /cannot cross/u);
});

test("expires records without deleting their audit history", async t => {
  const f = await fixture(); t.after(() => rm(f.dir, { recursive: true, force: true }));
  await f.store.record({ ...record, expiresAt: "2026-12-29T00:00:00.000Z" });
  assert.equal((await f.store.getCurrent({ scope, now: "2026-12-30T00:00:00.000Z" })).length, 0);
  assert.equal((await f.store.exportScope({ scope })).records.length, 1);
});

test("rejects invalid scope, evidence, sensitivity, and confidence", async t => {
  const f = await fixture(); t.after(() => rm(f.dir, { recursive: true, force: true }));
  await assert.rejects(f.store.record({ ...record, scope: { ...scope, subjectId: "" } }), /exact owner/u);
  await assert.rejects(f.store.record({ ...record, status: "made_up" }), /evidence status/u);
  await assert.rejects(f.store.record({ ...record, sensitivity: "secret" }), /sensitivity/u);
  await assert.rejects(f.store.record({ ...record, confidence: 2 }), /Confidence/u);
});

test("refuses wrong keys, tampering, and broad file permissions", async t => {
  const f = await fixture(); t.after(() => rm(f.dir, { recursive: true, force: true }));
  await f.store.record(record);
  const wrong = createMemoryStore({ filePath: f.filePath, masterKey: createMemoryStoreMasterKey() });
  await assert.rejects(wrong.getCurrent({ scope }), /authentication failed/u);
  const envelope = JSON.parse(await readFile(f.filePath, "utf8"));
  envelope.ciphertext = (envelope.ciphertext[0] === "A" ? "B" : "A") + envelope.ciphertext.slice(1);
  await (await import("node:fs/promises")).writeFile(f.filePath, JSON.stringify(envelope));
  await assert.rejects(f.store.getCurrent({ scope }), /authentication failed/u);
  await chmod(f.filePath, 0o644);
  await assert.rejects(f.store.getCurrent({ scope }), /permissions are too broad/u);
});

test("fails closed rather than discarding version history at capacity", async t => {
  const f = await fixture(1); t.after(() => rm(f.dir, { recursive: true, force: true }));
  await f.store.record(record);
  await assert.rejects(f.store.record({ ...record, content: "Correction." }), /vault full/u);
});

test("serializes concurrent records without losing writes and exports only the requested scope", async t => {
  const f = await fixture(); t.after(() => rm(f.dir, { recursive: true, force: true }));
  const other = { ...scope, subjectId: "contact-99" };
  await Promise.all(Array.from({ length: 12 }, (_, i) => f.store.record({
    ...record, memoryId: "parallel-" + i, content: "Fact " + i
  })));
  await f.store.record({ ...record, scope: other, memoryId: "other-person", content: "Private other contact fact." });
  const exported = await f.store.exportScope({ scope });
  assert.equal(exported.records.length, 12);
  assert.equal(exported.records.some(item => item.subjectId === other.subjectId), false);
});

test("encrypted scoped backup restores history idempotently and rejects cross-scope import", async t => {
  const source = await fixture(); t.after(() => rm(source.dir, { recursive: true, force: true }));
  const target = await fixture(100, source.masterKey); t.after(() => rm(target.dir, { recursive: true, force: true }));
  await source.store.record({ ...record, memoryId: "portable-1" });
  await source.store.record({ ...record, memoryId: "portable-1", content: "Corrected portable fact." });
  const backup = await source.store.exportEncryptedScope({ scope });
  assert.equal(typeof backup, "string");
  assert.equal(backup.includes("Corrected portable fact."), false);
  const restored = await target.store.importEncryptedScope({ scope, backup });
  assert.deepEqual(restored, { imported: 2, alreadyPresent: 0, totalInScope: 2 });
  assert.deepEqual(await target.store.importEncryptedScope({ scope, backup }), {
    imported: 0, alreadyPresent: 2, totalInScope: 2
  });
  assert.equal((await target.store.history({ scope, memoryId: "portable-1" })).length, 2);
  await assert.rejects(target.store.importEncryptedScope({
    scope: { ...scope, subjectId: "contact-43" }, backup
  }), /outside the requested exact scope/u);
});

test("encrypted backup restore is atomic on capacity or version conflicts", async t => {
  const source = await fixture(); t.after(() => rm(source.dir, { recursive: true, force: true }));
  const target = await fixture(1, source.masterKey); t.after(() => rm(target.dir, { recursive: true, force: true }));
  await source.store.record({ ...record, memoryId: "portable-a" });
  await source.store.record({ ...record, memoryId: "portable-b" });
  const backup = await source.store.exportEncryptedScope({ scope });
  await assert.rejects(target.store.importEncryptedScope({ scope, backup }), /capacity exceeded/u);
  assert.deepEqual(await target.store.getCurrent({ scope }), []);
  const conflictTarget = await fixture(10, source.masterKey);
  t.after(() => rm(conflictTarget.dir, { recursive: true, force: true }));
  await conflictTarget.store.record({ ...record, memoryId: "portable-a", content: "Different local version." });
  await assert.rejects(conflictTarget.store.importEncryptedScope({ scope, backup }), /conflicts with an existing/u);
  assert.equal((await conflictTarget.store.history({ scope, memoryId: "portable-a" })).length, 1);
});

test("deletes one memory and its full version history only after explicit confirmation", async t => {
  const f = await fixture(); t.after(() => rm(f.dir, { recursive: true, force: true }));
  const other = { ...scope, subjectId: "contact-43" };
  await f.store.record({ ...record, memoryId: "remove-me" });
  await f.store.record({ ...record, memoryId: "remove-me", content: "Corrected fact." });
  await f.store.record({ ...record, scope: other, memoryId: "keep-other" });
  await assert.rejects(f.store.deleteMemory({ scope, memoryId: "remove-me", reason: "Owner request" }), /confirmation is required/u);
  const result = await f.store.deleteMemory({ scope, memoryId: "remove-me", confirm: true, reason: "Owner requested erasure" });
  assert.equal(result.deletedVersions, 2);
  assert.deepEqual(await f.store.history({ scope, memoryId: "remove-me" }), []);
  assert.equal((await f.store.getCurrent({ scope: other })).length, 1);
});

test("purges only expired records within the exact scope after explicit confirmation", async t => {
  const f = await fixture(); t.after(() => rm(f.dir, { recursive: true, force: true }));
  const other = { ...scope, subjectId: "contact-43" };
  await f.store.record({ ...record, memoryId: "expired-old", expiresAt: "2026-12-01T00:00:00.000Z" });
  await f.store.record({ ...record, memoryId: "expired-new", expiresAt: "2026-12-20T00:00:00.000Z" });
  await f.store.record({ ...record, memoryId: "no-expiry" });
  await f.store.record({ ...record, scope: other, memoryId: "other-expired", expiresAt: "2026-12-01T00:00:00.000Z" });
  await assert.rejects(f.store.purgeExpired({ scope, expiredBefore: "2026-12-10T00:00:00Z", reason: "Retention policy" }), /confirmation is required/u);
  const result = await f.store.purgeExpired({
    scope, expiredBefore: "2026-12-10T00:00:00Z", confirm: true, reason: "Approved retention policy"
  });
  assert.equal(result.deletedVersions, 1);
  assert.deepEqual(await f.store.history({ scope, memoryId: "expired-old" }), []);
  assert.equal((await f.store.history({ scope, memoryId: "expired-new" })).length, 1);
  assert.equal((await f.store.history({ scope: other, memoryId: "other-expired" })).length, 1);
});
