#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const SUPPORTED_OPENCLAW_VERSIONS = Object.freeze(["2026.12.18", "2026.12.20"]);
const ORIGINAL = String.raw`pidNsInode: fs.readlinkSync("/proc/self/ns/pid").match(/^pid:\[(\d+)\]$/u)?.[1]`;
const HELPER = `
/**
 * Guarded fallback for Linux runtimes whose mounted proc namespace directory
 * exists but has no PID namespace entry (for example Android kernels without
 * CONFIG_PID_NS). Other errors remain unverifiable.
 */
const LINUX_PID_NAMESPACE_UNSUPPORTED = "unsupported";

function readLinuxPidNamespaceInode() {
  try {
    return fs.readlinkSync("/proc/self/ns/pid").match(/^pid:\\[(\\d+)\\]$/u)?.[1];
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw error;
    }
    if (!fs.statSync("/proc/self/ns").isDirectory()) {
      throw error;
    }
    return LINUX_PID_NAMESPACE_UNSUPPORTED;
  }
}

`;

export function patchSource(source) {
  if (source.includes("function readLinuxPidNamespaceInode()")) {
    if (source.includes("pidNsInode: readLinuxPidNamespaceInode()")) {
      return { changed: false, source };
    }
    throw new Error("A namespace helper already exists, but its call site is not the expected patched form.");
  }
  const occurrences = source.split(ORIGINAL).length - 1;
  if (occurrences !== 1) {
    throw new Error(`Expected exactly one known OpenClaw namespace probe; found ${occurrences}. No file changed.`);
  }
  const anchor = "export function readGatewayLockProcessNamespace()";
  if (!source.includes(anchor)) {
    throw new Error("Expected Gateway namespace function was not found. No file changed.");
  }
  return {
    changed: true,
    source: source.replace(anchor, HELPER + anchor).replace(ORIGINAL, "pidNsInode: readLinuxPidNamespaceInode()")
  };
}

function findInstalledPackage() {
  const globalRoot = execFileSync("npm", ["root", "-g"], {
    encoding: "utf8",
    timeout: 10000,
    stdio: ["ignore", "pipe", "pipe"]
  }).trim();
  const packageRoot = path.join(globalRoot, "openclaw");
  const manifestPath = path.join(packageRoot, "package.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`OpenClaw was not found at the npm global package path: ${packageRoot}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (!SUPPORTED_OPENCLAW_VERSIONS.includes(manifest.version)) {
    throw new Error(`Refusing version ${manifest.version}; this patch is validated only against ${SUPPORTED_OPENCLAW_VERSIONS.join(", ")}.`);
  }
  return {
    version: manifest.version,
    file: path.join(packageRoot, "dist", "infra", "gateway-lock-payload.js")
  };
}

function main() {
  const apply = process.argv.includes("--apply");
  const unknown = process.argv.slice(2).filter(arg => arg !== "--apply" && arg !== "--dry-run");
  if (unknown.length || (apply && process.argv.includes("--dry-run"))) {
    throw new Error("Usage: node scripts/apply-android-namespace-fix.mjs [--dry-run | --apply]");
  }
  const target = findInstalledPackage();
  const original = fs.readFileSync(target.file, "utf8");
  const result = patchSource(original);
  if (!result.changed) {
    console.log(JSON.stringify({ status: "already-patched", version: target.version, file: target.file }, null, 2));
    return;
  }
  if (!apply) {
    console.log(JSON.stringify({
      status: "dry-run-only",
      version: target.version,
      file: target.file,
      change: "Add upstream-equivalent ENOENT + /proc/self/ns directory guard; preserve all other ownership refusals.",
      next: "Re-run with --apply only after reviewing this result."
    }, null, 2));
    return;
  }

  const backup = `${target.file}.pre-android-pidns-fix.${Date.now()}.bak`;
  const temporary = `${target.file}.patching.${process.pid}.tmp`;
  fs.copyFileSync(target.file, backup, fs.constants.COPYFILE_EXCL);
  try {
    fs.writeFileSync(temporary, result.source, { flag: "wx", mode: fs.statSync(target.file).mode });
    execFileSync(process.execPath, ["--check", temporary], {
      encoding: "utf8",
      timeout: 10000,
      stdio: ["ignore", "pipe", "pipe"]
    });
    fs.renameSync(temporary, target.file);
    console.log(JSON.stringify({
      status: "patched-and-syntax-checked",
      version: target.version,
      file: target.file,
      backup,
      note: "No OpenClaw state, SQLite database, lock, or configuration files were opened or changed. Restart is not performed."
    }, null, 2));
  } catch (error) {
    try { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); } catch {}
    try { fs.copyFileSync(backup, target.file); } catch {}
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
