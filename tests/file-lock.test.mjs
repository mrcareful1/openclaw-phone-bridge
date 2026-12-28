import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, open, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { withFileLock } from "../src/file-lock.mjs";

test("independent store instances serialize access to one vault across process-style boundaries", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oc-file-lock-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const target = path.join(dir, "vault.enc");
  const events = [];
  await Promise.all([
    withFileLock(target, async () => { events.push("a-start"); await new Promise(r => setTimeout(r, 80)); events.push("a-end"); }),
    withFileLock(target, async () => { events.push("b-start"); events.push("b-end"); })
  ]);
  assert.deepEqual(events, ["a-start", "a-end", "b-start", "b-end"]);
  await assert.rejects(stat(target + ".lock"), { code: "ENOENT" });
});

test("fails closed on an existing lock and never removes it automatically", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oc-file-lock-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const target = path.join(dir, "vault.enc");
  const lockPath = target + ".lock";
  const handle = await open(lockPath, "wx", 0o600);
  await handle.writeFile(JSON.stringify({ pid: 99999999, token: "unknown-owner" }));
  await handle.close();
  await assert.rejects(withFileLock(target, async () => "must not run", { timeoutMs: 40 }), /locked by another or interrupted writer/u);
  assert.equal(JSON.parse(await readFile(lockPath, "utf8")).token, "unknown-owner");
});
