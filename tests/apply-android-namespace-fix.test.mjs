import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { patchSource } from "../scripts/apply-android-namespace-fix.mjs";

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
