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
const procNamespaceDirectoryExists = existsSync(namespaceDir);
const selfProbe = results[0];
let finding = "namespace-links-readable";
if (!procNamespaceDirectoryExists) finding = "proc-namespace-directory-unavailable";
else if (!selfProbe.readlink.ok && selfProbe.readlink.code === "ENOENT") finding = "pid-namespace-link-absent";
else if (results.some(result => !result.readlink.ok || !result.stat.ok)) finding = "namespace-probe-error";

console.log(JSON.stringify({
  scope: "read-only local diagnostics; no OpenClaw state or SQLite files are opened",
  platform: process.platform,
  architecture: process.arch,
  openclawVersion: version,
  procNamespaceDirectoryExists,
  probes: results,
  finding,
  interpretation: finding === "pid-namespace-link-absent"
    ? "The PID namespace link is absent in this process view. This is consistent with the reported Android kernel case, but does not by itself prove the kernel configuration."
    : "Compare self and thread-self results. ENOENT, EACCES, and readable links are distinct outcomes; none authorizes bypassing Gateway ownership checks."
}, null, 2));
