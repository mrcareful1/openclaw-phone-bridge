import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createMemoryMasterKey, createMemoryStore } from "../src/memory-store.mjs";

async function fixture(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "openclaw-memory-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let clock = 1_800_000_000_000;
  const masterKey = createMemoryMasterKey();
  const filePath = path.join(directory, "vault.enc");
  const store = createMemoryStore({ filePath, masterKey, now: () => clock });
  return { directory, filePath, masterKey, store, advance: ms => { clock += ms; } };
}

function candidate(overrides = {}) {
  return {
    scope: "owner", key: "reply_style", value: "Brief and direct",
    evidence: "owner-confirmed", status: "candidate",
    sourceType: "owner-message", sourceRef: "message-1",
    ...overrides
  };
}

test("persists encrypted records and reloads them", async t => {
  const f = await fixture(t);
  const saved = await f.store.put(candidate());
  assert.equal((await f.store.get({ scope: "owner" })).length, 0);
  assert.equal((await f.store.approve({ id: saved.id, approvedBy: "owner" })).status, "approved");
  const reopened = createMemoryStore({ filePath: f.filePath, masterKey: f.masterKey });
  assert.equal((await reopened.get({ scope: "owner" }))[0].value, "Brief and direct");
  const raw = await readFile(f.filePath, "utf8");
  assert.equal(raw.includes("Brief and direct"), false);
});

test("isolates contact records even when names and facts are similar", async t => {
  const f = await fixture(t);
  const one = await f.store.put(candidate({ scope: "contact", subjectId: "contact-A", key: "city", value: "Kampala" }));
  const two = await f.store.put(candidate({ scope: "contact", subjectId: "contact-B", key: "city", value: "Entebbe" }));
  await f.store.approve({ id: one.id, approvedBy: "owner" });
  await f.store.approve({ id: two.id, approvedBy: "owner" });
  assert.equal((await f.store.get({ scope: "contact", subjectId: "contact-A" }))[0].value, "Kampala");
  assert.equal((await f.store.get({ scope: "contact", subjectId: "contact-B" }))[0].value, "Entebbe");
});

test("requires stable contact identity", async t => {
  const f = await fixture(t);
  await assert.rejects(f.store.put(candidate({ scope: "contact" })), /stable contact subjectId/);
});

test("inferred or unverified memories cannot bypass the owner approval gate", async t => {
  const f = await fixture(t);
  await assert.rejects(
    f.store.put(candidate({ evidence: "inferred", status: "approved" })),
    /must enter as candidates/
  );
});

test("candidate is not returned by default and requires owner approval", async t => {
  const f = await fixture(t);
  const item = await f.store.put(candidate());
  assert.equal((await f.store.get({ scope: "owner" })).length, 0);
  assert.equal((await f.store.approve({ id: item.id, approvedBy: "owner" })).status, "approved");
  assert.equal((await f.store.get({ scope: "owner" })).length, 1);
});

test("correction supersedes the previous approved fact", async t => {
  const f = await fixture(t);
  const first = await f.store.put(candidate());
  await f.store.approve({ id: first.id, approvedBy: "owner" });
  const next = await f.store.put(candidate({ value: "Concise, clear and factual" }));
  assert.deepEqual((await f.store.get({ scope: "owner" })).map(x => x.value), ["Brief and direct"]);
  await f.store.approve({ id: next.id, approvedBy: "owner" });
  assert.deepEqual((await f.store.get({ scope: "owner" })).map(x => x.value), ["Concise, clear and factual"]);
  assert.equal((await f.store.history({ scope: "owner" })).filter(x => x.status === "superseded").length, 1);
});

test("session memories expire and are excluded", async t => {
  const f = await fixture(t);
  const item = await f.store.put(candidate({ scope: "session", expiresAt: 1_800_000_000_100 }));
  await f.store.approve({ id: item.id, approvedBy: "owner" });
  f.advance(200);
  assert.equal((await f.store.get({ scope: "session" })).length, 0);
});


test("expired session candidate cannot be approved", async t => {
  const f = await fixture(t);
  const item = await f.store.put(candidate({ scope: "session", expiresAt: 1_800_000_000_100 }));
  f.advance(200);
  assert.equal(await f.store.approve({ id: item.id, approvedBy: "owner" }), null);
  assert.equal((await f.store.get({ scope: "session", includeNonApproved: true })).length, 0);
});

test("sensitive records are excluded unless explicitly requested", async t => {
  const f = await fixture(t);
  const item = await f.store.put(candidate({ sensitivity: "sensitive" }));
  await f.store.approve({ id: item.id, approvedBy: "owner" });
  assert.equal((await f.store.get({ scope: "owner" })).length, 0);
  assert.equal((await f.store.get({ scope: "owner", includeSensitive: true })).length, 1);
});

test("deletion erases the stored value", async t => {
  const f = await fixture(t);
  const item = await f.store.put(candidate());
  await f.store.approve({ id: item.id, approvedBy: "owner" });
  assert.equal(await f.store.delete({ id: item.id }), true);
  assert.equal((await f.store.get({ scope: "owner", includeNonApproved: true })).length, 0);
  const reopened = createMemoryStore({ filePath: f.filePath, masterKey: f.masterKey });
  assert.equal((await reopened.get({ scope: "owner", includeNonApproved: true })).length, 0);
});

test("wrong key and tampering fail closed", async t => {
  const f = await fixture(t);
  await f.store.put(candidate());
  const wrong = createMemoryStore({ filePath: f.filePath, masterKey: createMemoryMasterKey() });
  await assert.rejects(wrong.get({ scope: "owner" }), /authentication failed/);
  const raw = await readFile(f.filePath, "utf8");
  const envelope = JSON.parse(raw);
  envelope.ciphertext = Buffer.from("tampered").toString("base64url");
  const { writeFile } = await import("node:fs/promises");
  await writeFile(f.filePath, JSON.stringify(envelope));
  await assert.rejects(f.store.get({ scope: "owner" }), /authentication failed/);
});


test("isolates project memories and never leaks them into owner scope", async t => {
  const f = await fixture(t);
  const a = await f.store.put(candidate({ scope: "project", subjectId: "openclaw", key: "deployment", value: "Research only" }));
  const b = await f.store.put(candidate({ scope: "project", subjectId: "mr-careful-ai", key: "deployment", value: "Separate project" }));
  await f.store.approve({ id: a.id, approvedBy: "owner" });
  await f.store.approve({ id: b.id, approvedBy: "owner" });
  assert.equal((await f.store.get({ scope: "project", subjectId: "openclaw" }))[0].value, "Research only");
  assert.equal((await f.store.get({ scope: "project", subjectId: "mr-careful-ai" }))[0].value, "Separate project");
  assert.equal((await f.store.get({ scope: "owner" })).length, 0);
});

test("disputed facts are excluded from trusted retrieval", async t => {
  const f = await fixture(t);
  const item = await f.store.put(candidate());
  await f.store.approve({ id: item.id, approvedBy: "owner" });
  assert.equal(await f.store.markDisputed({ id: item.id }), true);
  assert.equal((await f.store.get({ scope: "owner" })).length, 0);
  assert.equal((await f.store.get({ scope: "owner", includeNonApproved: true }))[0].status, "disputed");
});


test("cannot insert a memory directly in an approved or privileged state", async t => {
  const f = await fixture(t);
  await assert.rejects(
    f.store.put(candidate({ status: "approved", approvedBy: "owner" })),
    /must enter as candidates/
  );
  await assert.rejects(
    f.store.put(candidate({ status: "deleted" })),
    /must enter as candidates/
  );
});


test("creates an encrypted backup and restores it into a separate vault", async t => {
  const f = await fixture(t);
  const item = await f.store.put(candidate());
  await f.store.approve({ id: item.id, approvedBy: "owner" });
  const backupPath = path.join(f.directory, "backup.enc");
  assert.deepEqual(await f.store.backupTo({ destinationPath: backupPath }), {
    ok: true, records: 1, encrypted: true
  });
  const targetPath = path.join(f.directory, "restored", "vault.enc");
  const restored = createMemoryStore({ filePath: targetPath, masterKey: f.masterKey });
  assert.deepEqual(await restored.restoreFrom({ sourcePath: backupPath }), {
    ok: true, records: 1, restored: true
  });
  assert.equal((await restored.get({ scope: "owner" }))[0].value, "Brief and direct");
  assert.equal((await readFile(backupPath, "utf8")).includes("Brief and direct"), false);
});

test("rejects a damaged backup without overwriting the existing vault", async t => {
  const f = await fixture(t);
  const item = await f.store.put(candidate());
  await f.store.approve({ id: item.id, approvedBy: "owner" });
  const backupPath = path.join(f.directory, "damaged.enc");
  await f.store.backupTo({ destinationPath: backupPath });
  const damaged = JSON.parse(await readFile(backupPath, "utf8"));
  damaged.ciphertext = Buffer.from("tampered").toString("base64url");
  await writeFile(backupPath, JSON.stringify(damaged), { mode: 0o600 });
  await assert.rejects(f.store.restoreFrom({ sourcePath: backupPath }), /authentication failed/);
  assert.equal((await f.store.get({ scope: "owner" }))[0].value, "Brief and direct");
});

test("refuses to back up over its active vault path", async t => {
  const f = await fixture(t);
  await assert.rejects(f.store.backupTo({ destinationPath: f.filePath }), /different absolute file path/);
});

test("serializes concurrent writes without losing records", async t => {
  const f = await fixture(t);
  await Promise.all(Array.from({ length: 12 }, (_, i) =>
    f.store.put(candidate({ key: `preference_${i}`, value: `value ${i}` }))));
  assert.equal((await f.store.get({ scope: "owner", includeNonApproved: true })).length, 12);
});
