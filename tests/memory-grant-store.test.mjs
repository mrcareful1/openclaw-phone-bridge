import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createCipheriv, randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { createMemoryGrantStore, createMemoryGrantStoreMasterKey } from "../src/memory-grant-store.mjs";

async function fixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oc-memory-grants-"));
  const filePath = path.join(dir, "private", "grants.enc");
  const masterKey = createMemoryGrantStoreMasterKey();
  return { dir, filePath, masterKey, store: createMemoryGrantStore({ filePath, masterKey }) };
}
const scope = { ownerId: "owner-1", subjectType: "project", subjectId: "openclaw", namespace: "project-memory" };

test("persists encrypted exact-scope grants and lists no key material", async t => {
  const f = await fixture(); t.after(() => rm(f.dir, { recursive: true, force: true }));
  await f.store.grantScope({ deviceId: "device-1", scope });
  assert.deepEqual(await f.store.getScopeForDevice({ deviceId: "device-1" }), scope);
  const raw = await readFile(f.filePath, "utf8");
  assert.equal(raw.includes("device-1"), false);
  assert.equal(raw.includes(scope.namespace), false);
  assert.equal((await stat(f.filePath)).mode & 0o777, 0o600);
  const reopened = createMemoryGrantStore({ filePath: f.filePath, masterKey: f.masterKey });
  assert.deepEqual(await reopened.listGrants(), [{
    deviceId: "device-1", scope, allowModelContext: false, createdAt: (await reopened.listGrants())[0].createdAt
  }]);
  assert.equal(await reopened.getModelContextScopeForDevice({ deviceId: "device-1" }), null);
});

test("keeps grants isolated by device and replaces a grant only for its target device", async t => {
  const f = await fixture(); t.after(() => rm(f.dir, { recursive: true, force: true }));
  await f.store.grantScope({ deviceId: "device-1", scope });
  const other = { ...scope, subjectId: "stemcell-wellness", subjectType: "business" };
  await f.store.grantScope({ deviceId: "device-2", scope: other });
  const updated = { ...scope, namespace: "owner-memory" };
  await f.store.grantScope({ deviceId: "device-1", scope: updated, allowModelContext: true });
  assert.deepEqual(await f.store.getScopeForDevice({ deviceId: "device-1" }), updated);
  assert.deepEqual(await f.store.getModelContextScopeForDevice({ deviceId: "device-1" }), updated);
  assert.deepEqual(await f.store.getScopeForDevice({ deviceId: "device-2" }), other);
  assert.equal(await f.store.getModelContextScopeForDevice({ deviceId: "device-2" }), null);
});

test("revokes only the selected device grant", async t => {
  const f = await fixture(); t.after(() => rm(f.dir, { recursive: true, force: true }));
  await f.store.grantScope({ deviceId: "device-1", scope });
  await f.store.grantScope({ deviceId: "device-2", scope });
  assert.equal(await f.store.revokeScope({ deviceId: "device-1" }), true);
  assert.equal(await f.store.getScopeForDevice({ deviceId: "device-1" }), null);
  assert.deepEqual(await f.store.getScopeForDevice({ deviceId: "device-2" }), scope);
  assert.equal(await f.store.revokeScope({ deviceId: "device-1" }), false);
});

test("refuses malformed scopes, wrong keys, and tampered grant vaults", async t => {
  const f = await fixture(); t.after(() => rm(f.dir, { recursive: true, force: true }));
  await assert.rejects(f.store.grantScope({ deviceId: "device-1", scope: { ...scope, subjectId: "" } }), /exact device ID/u);
  await f.store.grantScope({ deviceId: "device-1", scope });
  const wrong = createMemoryGrantStore({ filePath: f.filePath, masterKey: createMemoryGrantStoreMasterKey() });
  await assert.rejects(wrong.listGrants(), /authentication failed/u);
  const envelope = JSON.parse(await readFile(f.filePath, "utf8"));
  envelope.ciphertext = (envelope.ciphertext[0] === "A" ? "B" : "A") + envelope.ciphertext.slice(1);
  await (await import("node:fs/promises")).writeFile(f.filePath, JSON.stringify(envelope));
  await assert.rejects(f.store.listGrants(), /authentication failed/u);
});

test("retains encrypted append-only grant and revoke audit events", async t => {
  const f = await fixture(); t.after(() => rm(f.dir, { recursive: true, force: true }));
  await f.store.grantScope({ deviceId: "device-1", scope, allowModelContext: true });
  await f.store.grantScope({ deviceId: "device-1", scope: { ...scope, namespace: "updated" } });
  await f.store.revokeScope({ deviceId: "device-1" });
  const events = await f.store.listAudit();
  assert.deepEqual(events.map(event => event.action), ["grant", "grant", "revoke"]);
  assert.equal(events[0].allowModelContext, true);
  assert.equal(events[1].scope.namespace, "updated");
  assert.equal(events[2].scope.namespace, "updated");
  const raw = await readFile(f.filePath, "utf8");
  assert.equal(raw.includes("device-1"), false);
  const reopened = createMemoryGrantStore({ filePath: f.filePath, masterKey: f.masterKey });
  assert.deepEqual(await reopened.listAudit(), events);
  assert.deepEqual(await reopened.listGrants(), []);
});

test("migrates legacy encrypted grants with model-context access disabled", async t => {
  const f = await fixture(); t.after(() => rm(f.dir, { recursive: true, force: true }));
  await mkdir(path.dirname(f.filePath), { recursive: true });
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(f.masterKey, "base64url"), nonce);
  const legacyRecords = [{ deviceId: "legacy-device", scope, createdAt: "2026-12-27T00:00:00.000Z" }];
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(legacyRecords), "utf8"), cipher.final()]);
  await writeFile(f.filePath, JSON.stringify({
    format: "openclaw-phone-bridge-memory-grants-v1",
    nonce: nonce.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
    ciphertext: ciphertext.toString("base64url")
  }), { mode: 0o600 });
  const migrated = createMemoryGrantStore({ filePath: f.filePath, masterKey: f.masterKey });
  assert.equal((await migrated.listGrants())[0].allowModelContext, false);
  assert.deepEqual(await migrated.listAudit(), []);
  await migrated.grantScope({ deviceId: "legacy-device", scope, allowModelContext: true });
  assert.equal((await migrated.listGrants())[0].allowModelContext, true);
  assert.equal((await migrated.listAudit()).length, 1);
});
