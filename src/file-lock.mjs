import { randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, open, readFile, unlink } from "node:fs/promises";
import path from "node:path";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Flush directory metadata after lock creation/removal or atomic vault replacement. */
export async function syncDirectory(directory) {
  const handle = await open(directory, "r");
  try { await handle.sync(); }
  finally { await handle.close(); }
}

/**
 * Cross-process exclusive lock for a private local vault directory.
 * A lock left by a crashed process is deliberately not auto-reclaimed: PID
 * reuse and stale-owner races make automatic takeover unsafe. Recovery is an
 * explicit operator action after confirming no writer is active.
 */
export async function withFileLock(filePath, operation, { timeoutMs = 15_000 } = {}) {
  if (typeof filePath !== "string" || !path.isAbsolute(filePath)) throw new TypeError("Lock path must be absolute.");
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) throw new TypeError("Invalid lock timeout.");
  const directory = path.dirname(filePath);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const dirInfo = await lstat(directory);
  if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) throw new Error("Memory vault directory must be a real directory.");
  await chmod(directory, 0o700);
  const lockPath = filePath + ".lock";
  const token = randomUUID();
  const started = Date.now();
  let handle;
  while (!handle) {
    try {
      handle = await open(lockPath, "wx", 0o600);
      await handle.writeFile(JSON.stringify({ pid: process.pid, token, createdAt: new Date().toISOString() }), "utf8");
      await handle.sync();
      await syncDirectory(directory);
    } catch (error) {
      if (handle) {
        await handle.close().catch(() => {});
        handle = undefined;
        await unlink(lockPath).catch(() => {});
      }
      if (error.code !== "EEXIST") throw error;
      if (Date.now() - started >= timeoutMs) throw new Error("Memory vault is locked by another or interrupted writer; refusing concurrent access.");
      await sleep(25);
    }
  }
  try {
    return await operation();
  } finally {
    await handle.close();
    try {
      const current = await readFile(lockPath, "utf8");
      if (JSON.parse(current).token === token) {
        await unlink(lockPath);
        await syncDirectory(directory);
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
}
