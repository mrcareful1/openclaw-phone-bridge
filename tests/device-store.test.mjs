import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, symlink, chmod } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  createDeviceStore,
  createDeviceStoreMasterKey
} from "../src/device-store.mjs";
import { createDeviceKey } from "../src/request-auth.mjs";

async function fixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oc-device-store-"));
  const filePath = path.join(dir, "private", "devices.enc");
  const masterKey = createDeviceStoreMasterKey();
  return { dir, filePath, masterKey, store: createDeviceStore({ filePath, masterKey }) };
}

test("persists device keys encrypted and lists no key material", async t => {
  const f = await fixture();
  t.after(() => rm(f.dir, { recursive: true, force: true }));
  const key = createDeviceKey();
  const device = await f.store.addDevice({ name: "Owner phone", key });
  assert.equal((await f.store.getDevice(device.id)).key, key);
  assert.deepEqual((await f.store.listDevices()).map(({ id, name, status }) => ({
    id, name, status
  })), [{ id: device.id, name: "Owner phone", status: "active" }]);
  const raw = await readFile(f.filePath, "utf8");
  assert.equal(raw.includes(key), false);
  assert.equal(raw.includes("Owner phone"), false);
  assert.equal((await stat(f.filePath)).mode & 0o777, 0o600);
});

test("loads records after store recreation and revokes access", async t => {
  const f = await fixture();
  t.after(() => rm(f.dir, { recursive: true, force: true }));
  const device = await f.store.addDevice({ name: "Phone", key: createDeviceKey() });
  const reopened = createDeviceStore({ filePath: f.filePath, masterKey: f.masterKey });
  assert.equal((await reopened.getDevice(device.id)).name, "Phone");
  assert.equal(await reopened.revokeDevice(device.id), true);
  assert.equal(await reopened.getDevice(device.id), null);
  assert.equal(await reopened.revokeDevice(device.id), false);
});

test("serializes concurrent writes in one store instance", async t => {
  const f = await fixture();
  t.after(() => rm(f.dir, { recursive: true, force: true }));
  await Promise.all(Array.from({ length: 8 }, (_, i) =>
    f.store.addDevice({ name: `Phone ${i}`, key: createDeviceKey() })));
  assert.equal((await f.store.listDevices()).length, 8);
});

test("refuses an incorrect master key and tampered vault", async t => {
  const f = await fixture();
  t.after(() => rm(f.dir, { recursive: true, force: true }));
  const device = await f.store.addDevice({ name: "Phone", key: createDeviceKey() });
  const wrong = createDeviceStore({ filePath: f.filePath, masterKey: createDeviceStoreMasterKey() });
  await assert.rejects(wrong.getDevice(device.id), /authentication failed/u);
  const envelope = JSON.parse(await readFile(f.filePath, "utf8"));
  const first = envelope.ciphertext[0];
  envelope.ciphertext = (first === "A" ? "B" : "A") + envelope.ciphertext.slice(1);
  await (await import("node:fs/promises")).writeFile(f.filePath, JSON.stringify(envelope));
  await assert.rejects(f.store.listDevices(), /authentication failed/u);
});

test("refuses vault files with broad permissions and symlinks", async t => {
  const f = await fixture();
  t.after(() => rm(f.dir, { recursive: true, force: true }));
  await f.store.addDevice({ name: "Phone", key: createDeviceKey() });
  await chmod(f.filePath, 0o644);
  await assert.rejects(f.store.listDevices(), /permissions are too broad/u);
  const target = path.join(f.dir, "target");
  await (await import("node:fs/promises")).writeFile(target, await readFile(f.filePath));
  await rm(f.filePath);
  await symlink(target, f.filePath);
  await assert.rejects(f.store.listDevices(), /non-symlink/u);
});

test("rejects malformed input and missing absolute paths", async () => {
  assert.throws(() => createDeviceStore({ filePath: "relative", masterKey: createDeviceStoreMasterKey() }));
  const f = await fixture();
  await rm(f.dir, { recursive: true, force: true });
  const store = createDeviceStore({ filePath: f.filePath, masterKey: f.masterKey });
  await assert.rejects(store.addDevice({ name: " ", key: createDeviceKey() }), /Device name/u);
});


test("retries deterministic device registration idempotently and rejects conflicting IDs", async t => {
  const f = await fixture();
  t.after(() => rm(f.dir, { recursive: true, force: true }));
  const id = "123e4567-e89b-42d3-a456-426614174000";
  const key = createDeviceKey();
  const first = await f.store.addDevice({ id, name: "Recovery phone", key });
  const retry = await f.store.addDevice({ id, name: "Recovery phone", key });
  assert.deepEqual(retry, first);
  await assert.rejects(
    f.store.addDevice({ id, name: "Different phone", key: createDeviceKey() }),
    /conflicting or revoked/u
  );
  assert.equal((await f.store.listDevices()).length, 1);
});
