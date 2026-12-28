import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createMemoryStore, createMemoryStoreMasterKey } from "../src/memory-store.mjs";
import { createDeviceStore, createDeviceStoreMasterKey } from "../src/device-store.mjs";
import { createReplayStore, createReplayStoreMasterKey } from "../src/replay-store.mjs";
import { createMemoryGrantStore, createMemoryGrantStoreMasterKey } from "../src/memory-grant-store.mjs";
import { randomBytes } from "node:crypto";

function runChild(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", args.script, ...args.values], { stdio: "ignore" });
    child.once("error", reject);
    child.once("exit", (code, signal) => code === 0 ? resolve() : reject(new Error("Child exited " + code + " (" + signal + ").")));
  });
}


function runChildCapture(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", args.script, ...args.values], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    child.once("error", reject);
    child.once("exit", code => {
      if (code !== 0) return reject(new Error("Child exited " + code + ": " + stderr));
      try { resolve(JSON.parse(stdout)); } catch { reject(new Error("Child returned invalid JSON: " + stdout)); }
    });
  });
}

test("independent Node processes do not lose concurrent memory writes", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oc-file-lock-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, "private", "vault.enc");
  const masterKey = createMemoryStoreMasterKey();
  const scope = { ownerId: "owner-1", subjectType: "project", subjectId: "openclaw", namespace: "test" };
  const moduleUrl = pathToFileURL(path.resolve("src/memory-store.mjs")).href;
  const script = `
    const [{ createMemoryStore }, filePath, masterKey, scopeJson, memoryId] = await Promise.all([
      import(process.argv[1]), Promise.resolve(process.argv[2]), Promise.resolve(process.argv[3]),
      Promise.resolve(process.argv[4]), Promise.resolve(process.argv[5])
    ]);
    const store = createMemoryStore({ filePath, masterKey });
    await store.record({ scope: JSON.parse(scopeJson), memoryId, content: memoryId, source: "concurrency test", status: "owner_confirmed" });
  `;
  await Promise.all(["from-process-a", "from-process-b"].map(memoryId => runChild({
    script, values: [moduleUrl, filePath, masterKey, JSON.stringify(scope), memoryId]
  })));
  const store = createMemoryStore({ filePath, masterKey });
  const records = await store.getCurrent({ scope });
  assert.deepEqual(records.map(r => r.memoryId).sort(), ["from-process-a", "from-process-b"]);
});

test("fails closed on an existing lock and never removes it automatically", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oc-file-lock-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, "vault.enc");
  const lockPath = filePath + ".lock";
  const { open, readFile } = await import("node:fs/promises");
  const handle = await open(lockPath, "wx", 0o600);
  await handle.writeFile(JSON.stringify({ pid: 99999999, token: "unknown-owner" }));
  await handle.close();
  const { withFileLock } = await import("../src/file-lock.mjs");
  await assert.rejects(withFileLock(filePath, async () => "must not run", { timeoutMs: 40 }), /locked by another or interrupted writer/u);
  assert.equal(JSON.parse(await readFile(lockPath, "utf8")).token, "unknown-owner");
});

test("independent Node processes preserve concurrent device registrations", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oc-device-lock-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, "private", "devices.enc");
  const masterKey = createDeviceStoreMasterKey();
  const moduleUrl = pathToFileURL(path.resolve("src/device-store.mjs")).href;
  const script = `
    const [{ createDeviceStore }, filePath, masterKey, name, key] = await Promise.all([
      import(process.argv[1]), Promise.resolve(process.argv[2]), Promise.resolve(process.argv[3]),
      Promise.resolve(process.argv[4]), Promise.resolve(process.argv[5])
    ]);
    const store = createDeviceStore({ filePath, masterKey });
    await store.addDevice({ name, key });
  `;
  await Promise.all(["phone-a", "phone-b"].map(name => runChild({
    script, values: [moduleUrl, filePath, masterKey, name, randomBytes(32).toString("base64url")]
  })));
  const store = createDeviceStore({ filePath, masterKey });
  assert.deepEqual((await store.listDevices()).map(item => item.name).sort(), ["phone-a", "phone-b"]);
});

test("independent Node processes cannot both claim the same replay nonce", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oc-replay-lock-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, "private", "replays.enc");
  const masterKey = createReplayStoreMasterKey();
  const moduleUrl = pathToFileURL(path.resolve("src/replay-store.mjs")).href;
  const script = `
    const [{ createReplayStore }, filePath, masterKey] = await Promise.all([
      import(process.argv[1]), Promise.resolve(process.argv[2]), Promise.resolve(process.argv[3])
    ]);
    const store = createReplayStore({ filePath, masterKey });
    const result = await store.claimNonce({
      deviceId: "device-1", nonce: "cross-process-nonce-1234",
      nowMs: 1000, expiresAt: 100000
    });
    process.stdout.write(JSON.stringify(result));
  `;
  const results = await Promise.all([1, 2].map(() => runChildCapture({
    script, values: [moduleUrl, filePath, masterKey]
  })));
  assert.equal(results.filter(item => item.ok).length, 1);
  assert.equal(results.filter(item => item.reason === "replayed_nonce").length, 1);
});

test("independent Node processes preserve concurrent memory grants and audit events", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oc-grant-lock-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, "private", "grants.enc");
  const masterKey = createMemoryGrantStoreMasterKey();
  const scope = { ownerId: "owner-1", subjectType: "project", subjectId: "openclaw", namespace: "test" };
  const moduleUrl = pathToFileURL(path.resolve("src/memory-grant-store.mjs")).href;
  const script = `
    const [{ createMemoryGrantStore }, filePath, masterKey, scopeJson, deviceId] = await Promise.all([
      import(process.argv[1]), Promise.resolve(process.argv[2]), Promise.resolve(process.argv[3]),
      Promise.resolve(process.argv[4]), Promise.resolve(process.argv[5])
    ]);
    const store = createMemoryGrantStore({ filePath, masterKey });
    await store.grantScope({ deviceId, scope: JSON.parse(scopeJson), allowModelContext: true });
  `;
  await Promise.all(["device-a", "device-b"].map(deviceId => runChild({
    script, values: [moduleUrl, filePath, masterKey, JSON.stringify(scope), deviceId]
  })));
  const store = createMemoryGrantStore({ filePath, masterKey });
  assert.deepEqual((await store.listGrants()).map(item => item.deviceId).sort(), ["device-a", "device-b"]);
  assert.equal((await store.listAudit()).length, 2);
});
