#!/usr/bin/env node

import { existsSync, readlinkSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";

const namespaceDir = "/proc/self/ns";
const probes = [
  "/proc/self/ns/pid",
  "/proc/thread-self/ns/pid"
];

function inspect(path, operation) {
  try {
    if (operation === "readlink") return { ok: true, value: readlinkSync(path) };
    const value = statSync(path);
    return { ok: true, inode: String(value.ino), mode: value.mode };
  } catch (error) {
    return { ok: false, code: error.code ?? "UNKNOWN", message: error.message };
  }
}

let version;
try {
  version = execFileSync("openclaw", ["--version"], {
    encoding: "utf8",
    timeout: 5000,
    stdio: ["ignore", "pipe", "ignore"]
  }).trim().slice(0, 160);
} catch (error) {
  version = error.code === "ENOENT" ? "openclaw-not-found" : `version-check-failed:${error.code ?? error.name}`;
}

const results = probes.map(path => ({
  path,
  readlink: inspect(path, "readlink"),
  stat: inspect(path, "stat")
}));
let procNamespaceDirectory;
try {
  const directoryStat = statSync(namespaceDir);
  procNamespaceDirectory = {
    ok: true,
    isDirectory: directoryStat.isDirectory()
  };
} catch (error) {
  procNamespaceDirectory = {
    ok: false,
    code: error.code ?? "UNKNOWN",
    message: error.message
  };
}
const procNamespaceDirectoryIsPresent = procNamespaceDirectory.ok && procNamespaceDirectory.isDirectory;
const selfProbe = results[0];
let finding = "namespace-links-readable";
if (!procNamespaceDirectoryIsPresent) finding = "proc-namespace-directory-unavailable";
else if (!selfProbe.readlink.ok && selfProbe.readlink.code === "ENOENT" &&
         !selfProbe.stat.ok && selfProbe.stat.code === "ENOENT") {
  finding = "missing-pid-link-with-proc-ns-directory";
} else if (results.some(result => !result.readlink.ok || !result.stat.ok)) {
  finding = "namespace-probe-error";
}

console.log(JSON.stringify({
  scope: "read-only local diagnostics; no OpenClaw state or SQLite files are opened",
  platform: process.platform,
  architecture: process.arch,
  openclawVersion: version,
  procNamespaceDirectory,
  probes: results,
  finding,
  interpretation: finding === "missing-pid-link-with-proc-ns-directory"
    ? "Both readlink and stat of /proc/self/ns/pid return ENOENT while /proc/self/ns is a directory. This matches the exact filesystem precondition used by upstream PR #195664; it does not prove that the installed OpenClaw bundle contains the fix."
    : "Compare self and thread-self results. ENOENT, EACCES, and readable links are distinct outcomes; none authorizes bypassing Gateway ownership checks."
}, null, 2));
