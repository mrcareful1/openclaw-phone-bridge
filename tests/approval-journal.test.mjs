import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApprovalJournal } from "../src/approval-journal.mjs";

async function fixture(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), "openclaw-approval-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let now = 1_800_000_000_000;
  const journal = createApprovalJournal({
    filePath: join(directory, "audit", "approvals.jsonl"),
    clock: options.clock ?? (() => now)
  });
  return {
    journal,
    filePath: join(directory, "audit", "approvals.jsonl"),
    advance: amount => { now += amount; }
  };
}

const action = {
  ownerId: "owner-1",
  accountId: "mail-account-1",
  connectorId: "mail-provider",
  connectorVersion: "1.2.3",
  actionId: "send-message",
  input: { recipient: "person@example.com", body: "hello", nested: { z: 2, a: 1 } }
};

function consumeInChild(filePath, approvalId) {
  const moduleUrl = new URL("../src/approval-journal.mjs", import.meta.url).href;
  const request = { ...action, approvalId };
  const script = `
    import { createApprovalJournal } from ${JSON.stringify(moduleUrl)};
    const journal = createApprovalJournal({ filePath: ${JSON.stringify(filePath)} });
    try {
      await journal.consume(${JSON.stringify(request)});
      process.stdout.write("CONSUMED");
    } catch (error) {
      process.stdout.write(error.message);
      process.exitCode = 2;
    }
  `;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", code => resolve({ code, stdout, stderr }));
  });
}

test("approval is durable, argument-bound, one-time, and records no raw arguments", async t => {
  const { journal, filePath } = await fixture(t);
  const issued = await journal.issue(action);
  await assert.rejects(journal.issue({ ...action, approvalId: issued.approvalId }), /already been used/u);
  assert.equal((await journal.verify()).valid, true);
  const raw = await readFile(filePath, "utf8");
  assert.equal(raw.includes("person@example.com"), false);
  assert.equal(raw.includes("hello"), false);

  await assert.rejects(journal.consume({ ...action, input: { ...action.input, body: "changed" }, approvalId: issued.approvalId }), /exact action context/u);
  await assert.rejects(journal.consume({ ...action, ownerId: "other-owner", approvalId: issued.approvalId }), /exact action context/u);
  const result = await journal.consume({ ...action, approvalId: issued.approvalId });
  assert.deepEqual(result, { approved: true, approvalId: issued.approvalId, consumed: true });
  await assert.rejects(journal.consume({ ...action, approvalId: issued.approvalId }), /already been consumed/u);
  assert.equal((await journal.verify()).records, 2);
});

test("approval expires and cannot be consumed after its deadline", async t => {
  const { journal, advance } = await fixture(t);
  const issued = await journal.issue({ ...action, ttlMs: 1000 });
  advance(1000);
  await assert.rejects(journal.consume({ ...action, approvalId: issued.approvalId }), /expired/u);
});

test("approval lifetime is capped and input must be JSON-compatible", async t => {
  const { journal } = await fixture(t);
  await assert.rejects(journal.issue({ ...action, ttlMs: 600_001 }), /10 minutes/u);
  await assert.rejects(journal.issue({ ...action, input: { callback() {} } }), /JSON-compatible/u);
});

test("owner can revoke an unused approval but cannot revoke another owner's approval", async t => {
  const { journal } = await fixture(t);
  const issued = await journal.issue(action);
  await assert.rejects(journal.revoke({ approvalId: issued.approvalId, ownerId: "other-owner" }), /does not exist/u);
  assert.deepEqual(await journal.revoke({ approvalId: issued.approvalId, ownerId: action.ownerId }), {
    revoked: true, approvalId: issued.approvalId
  });
  await assert.rejects(journal.consume({ ...action, approvalId: issued.approvalId }), /already been consumed/u);
});

test("journal detects modified records and refuses further use", async t => {
  const { journal, filePath } = await fixture(t);
  await journal.issue(action);
  const original = await readFile(filePath, "utf8");
  await import("node:fs/promises").then(({ writeFile }) =>
    writeFile(filePath, original.replace("mail-provider", "evil-provider")));
  await assert.rejects(journal.verify(), /integrity check failed/u);
  await assert.rejects(journal.issue(action), /integrity check failed/u);
});

test("journal refuses an incomplete final record", async t => {
  const { journal, filePath } = await fixture(t);
  await journal.issue(action);
  await import("node:fs/promises").then(({ appendFile }) => appendFile(filePath, "{partial"));
  await assert.rejects(journal.verify(), /incomplete final record/u);
});

test("independent Node processes cannot consume the same approval twice", async t => {
  const { journal, filePath } = await fixture(t);
  const issued = await journal.issue(action);
  const results = await Promise.all([
    consumeInChild(filePath, issued.approvalId),
    consumeInChild(filePath, issued.approvalId)
  ]);
  assert.equal(results.filter(result => result.code === 0 && result.stdout === "CONSUMED").length, 1);
  assert.equal(results.filter(result => result.code === 2 && /already been consumed/u.test(result.stdout)).length, 1);
  assert.equal((await journal.verify()).records, 2);
});

test("a pre-existing lock fails closed instead of writing concurrently", async t => {
  const { journal, filePath } = await fixture(t);
  await journal.issue(action);
  const { mkdir } = await import("node:fs/promises");
  await mkdir(`${filePath}.lock`);
  await assert.rejects(journal.verify(), /locked by another process or has a stale lock/u);
});


test("journal refuses symbolic-link paths", async t => {
  const { journal, filePath } = await fixture(t);
  await journal.issue(action);
  const { rm: remove, symlink } = await import("node:fs/promises");
  const target = `${filePath}.target`;
  await import("node:fs/promises").then(({ rename }) => rename(filePath, target));
  await symlink(target, filePath);
  await assert.rejects(journal.verify(), /symbolic link/u);
  await assert.rejects(journal.issue(action), /symbolic link/u);
  await remove(filePath);
});

test("journal refuses files with group or world permissions", async t => {
  const { journal, filePath } = await fixture(t);
  await journal.issue(action);
  const { chmod } = await import("node:fs/promises");
  await chmod(filePath, 0o644);
  await assert.rejects(journal.verify(), /permissions are too broad/u);
  await assert.rejects(journal.issue(action), /permissions are too broad/u);
});
