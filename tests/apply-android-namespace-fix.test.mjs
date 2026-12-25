import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { patchSource, SUPPORTED_OPENCLAW_VERSIONS } from "../scripts/apply-android-namespace-fix.mjs";

const fixture = String.raw`import fs from "node:fs";

export function readGatewayLockProcessNamespace() {
  const value = {
    pidNsInode: fs.readlinkSync("/proc/self/ns/pid").match(/^pid:\[(\d+)\]$/u)?.[1],
  };
  return value;
}
`;

test("patches only the exact known namespace probe and produces valid JavaScript", () => {
  const result = patchSource(fixture);
  assert.equal(result.changed, true);
  assert.match(result.source, /const LINUX_PID_NAMESPACE_UNSUPPORTED = "unsupported"/);
  assert.match(result.source, /error\?\.code !== "ENOENT"/);
  assert.match(result.source, /fs\.statSync\("\/proc\/self\/ns"\)\.isDirectory\(\)/);
  assert.match(result.source, /pidNsInode: readLinuxPidNamespaceInode\(\)/);

  const file = path.join(os.tmpdir(), `openclaw-patch-test-${process.pid}.mjs`);
  try {
    fs.writeFileSync(file, result.source, { flag: "wx" });
    const check = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
    assert.equal(check.status, 0, check.stderr);
  } finally {
    try { fs.unlinkSync(file); } catch {}
  }
});

test("patch is idempotent", () => {
  const once = patchSource(fixture);
  const twice = patchSource(once.source);
  assert.equal(once.changed, true);
  assert.equal(twice.changed, false);
  assert.equal(twice.source, once.source);
});

test("refuses unknown or ambiguous source without changing it", () => {
  assert.throws(() => patchSource("export function readGatewayLockProcessNamespace() {}"), /found 0/);
  assert.throws(() => patchSource(fixture + fixture), /found 2/);
});

test("does not treat a partial helper as already patched", () => {
  const partial = fixture.replace(
    "export function readGatewayLockProcessNamespace()",
    "function readLinuxPidNamespaceInode() {}\nexport function readGatewayLockProcessNamespace()"
  );
  assert.throws(() => patchSource(partial), /helper already exists/);
});

test("helper returns the sentinel only for ENOENT with a present proc namespace directory", async () => {
  const patched = patchSource(fixture).source;
  const start = patched.indexOf("/**");
  const end = patched.indexOf("export function readGatewayLockProcessNamespace()");
  const helper = patched.slice(start, end);
  const { Script } = await import("node:vm");
  const calls = [];
  const sentinel = new Script(`${helper}; readLinuxPidNamespaceInode()`);

  const result = sentinel.runInNewContext({
    fs: {
      readlinkSync: () => { throw Object.assign(new Error("missing"), { code: "ENOENT" }); },
      statSync: path => {
        calls.push(path);
        return { isDirectory: () => true };
      }
    }
  });
  assert.equal(result, "unsupported");
  assert.deepEqual(calls, ["/proc/self/ns"]);
});

test("helper preserves permission and missing-proc refusals", async () => {
  const patched = patchSource(fixture).source;
  const start = patched.indexOf("/**");
  const end = patched.indexOf("export function readGatewayLockProcessNamespace()");
  const helper = patched.slice(start, end);
  const { Script } = await import("node:vm");

  const permission = new Script(`${helper}; readLinuxPidNamespaceInode()`);
  assert.throws(() => permission.runInNewContext({
    fs: {
      readlinkSync: () => { throw Object.assign(new Error("denied"), { code: "EACCES" }); },
      statSync: () => { throw new Error("must not probe proc dir after EACCES"); }
    }
  }), /denied/);

  const missingProc = new Script(`${helper}; readLinuxPidNamespaceInode()`);
  assert.throws(() => missingProc.runInNewContext({
    fs: {
      readlinkSync: () => { throw Object.assign(new Error("missing"), { code: "ENOENT" }); },
      statSync: () => { throw Object.assign(new Error("proc missing"), { code: "ENOENT" }); }
    }
  }), /proc missing/);
});

test("helper preserves the real PID namespace inode when the link is readable", async () => {
  const patched = patchSource(fixture).source;
  const start = patched.indexOf("/**");
  const end = patched.indexOf("export function readGatewayLockProcessNamespace()");
  const helper = patched.slice(start, end);
  const { Script } = await import("node:vm");
  const script = new Script(`${helper}; readLinuxPidNamespaceInode()`);
  assert.equal(script.runInNewContext({
    fs: { readlinkSync: () => "pid:[12345]" }
  }), "12345");
});

test("supports only the two source-audited OpenClaw package versions", () => {
  assert.deepEqual(SUPPORTED_OPENCLAW_VERSIONS, ["2026.12.18", "2026.12.20"]);
  assert.equal(SUPPORTED_OPENCLAW_VERSIONS.includes("2026.12.19"), false);
});
