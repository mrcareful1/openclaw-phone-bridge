import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, chmod } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createMemoryStore, createMemoryStoreMasterKey } from "../src/memory-store.mjs";

async function fixture(maxRecords = 100) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oc-memory-store-"));
  const filePath = path.join(dir, "private", "memory.enc");
  const masterKey = createMemoryStoreMasterKey();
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
