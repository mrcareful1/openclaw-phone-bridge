import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const MAX_TTL_MS = 10 * 60 * 1000;
const DEFAULT_TTL_MS = 5 * 60 * 1000;
const LOCK_WAIT_MS = 5_000;
const LOCK_POLL_MS = 20;
const locks = new Map();

function assertText(value, label, max = 256) {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new TypeError(`${label} must be a non-empty string of at most ${max} characters.`);
  }
}

function canonical(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Approval input must contain finite numbers.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return `{${Object.keys(value).sort().map(key =>
      `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  throw new TypeError("Approval input must be JSON-compatible data.");
}

function digest(value) {
  return createHash("sha256").update(canonical(value)).digest("hex");
}

function hashEvent(event) {
  return createHash("sha256").update(canonical(event)).digest("hex");
}

async function withFileLock(path, task) {
  const lockPath = `${path}.lock`;
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const startedAt = Date.now();
  let acquired = false;

  while (!acquired) {
    try {
      // mkdir is atomic across independent Node processes on the same filesystem.
      await mkdir(lockPath, { mode: 0o700 });
      acquired = true;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (Date.now() - startedAt >= LOCK_WAIT_MS) {
        throw new Error(
          "Approval journal is locked by another process or has a stale lock; refusing concurrent access. " +
          `Inspect ${lockPath} and remove it only after confirming no journal writer is active.`
        );
      }
      await new Promise(resolveWait => setTimeout(resolveWait, LOCK_POLL_MS));
    }
  }

  try {
    await writeFile(
      `${lockPath}/owner.json`,
      JSON.stringify({ pid: process.pid, acquiredAt: Date.now() }),
      { flag: "wx", mode: 0o600 }
    );
    return await task();
  } finally {
    // A hard process termination leaves the lock behind. Recovery is deliberately
    // manual and fail-closed; never guess whether a PID is still the lock owner.
    await rm(lockPath, { recursive: true, force: true });
  }
}

function withLock(path, task) {
  const previous = locks.get(path) ?? Promise.resolve();
  const current = previous.then(
    () => withFileLock(path, task),
    () => withFileLock(path, task)
  );
  locks.set(path, current.catch(() => {}));
  return current;
}

async function readJournalContent(path) {
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    if (error.code === "ELOOP") throw new Error("Approval journal must not be a symbolic link.");
    throw error;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error("Approval journal must be a regular file.");
    if ((stat.mode & 0o077) !== 0) {
      throw new Error("Approval journal permissions are too broad; owner-only access (0600) is required.");
    }
    return await handle.readFile("utf8");
  } finally {
    await handle.close();
  }
}

async function readVerified(path) {
  const content = await readJournalContent(path);
  if (content === null || !content) return [];
  if (!content.endsWith("\n")) throw new Error("Approval journal has an incomplete final record; refusing to continue.");
  const lines = content.trimEnd().split("\n");
  const events = [];
  let previousHash = "0".repeat(64);
  for (let index = 0; index < lines.length; index += 1) {
    let record;
    try { record = JSON.parse(lines[index]); } catch {
      throw new Error(`Approval journal contains invalid JSON at record ${index + 1}.`);
    }
    const { event, previousHash: claimedPrevious, hash, sequence } = record;
    if (!event || sequence !== index + 1 || claimedPrevious !== previousHash ||
        typeof hash !== "string" || hashEvent({ sequence, previousHash: claimedPrevious, event }) !== hash) {
      throw new Error(`Approval journal integrity check failed at record ${index + 1}.`);
    }
    events.push(event);
    previousHash = hash;
  }
  return events;
}

async function appendVerified(path, events, event) {
  let lastHash = "0".repeat(64);
  if (events.length) {
    const content = await readJournalContent(path);
    if (content === null) throw new Error("Approval journal disappeared during append.");
    lastHash = JSON.parse(content.trimEnd().split("\n").at(-1)).hash;
  }
  const sequence = events.length + 1;
  const record = { sequence, previousHash: lastHash, event, hash: hashEvent({ sequence, previousHash: lastHash, event }) };
  const flags = constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0);
  let handle;
  try {
    handle = await open(path, flags, 0o600);
  } catch (error) {
    if (error.code === "ELOOP") throw new Error("Approval journal must not be a symbolic link.");
    throw error;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error("Approval journal must be a regular file.");
    if ((stat.mode & 0o077) !== 0) {
      throw new Error("Approval journal permissions are too broad; owner-only access (0600) is required.");
    }
    await handle.writeFile(`${JSON.stringify(record)}\n`, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  return event;
}

/**
 * Local append-only, hash-chained approval journal.
 * Stores only a digest of action arguments, never the arguments or credentials.
 * A journal file is tamper-evident, not tamper-proof: protect it with OS permissions
 * and back up its final hash independently for stronger tamper detection.
 */
export function createApprovalJournal({ filePath, clock = Date.now } = {}) {
  assertText(filePath, "filePath", 4096);
  if (typeof clock !== "function") throw new TypeError("clock must be a function.");
  const path = resolve(filePath);

  async function load() {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    return readVerified(path);
  }

  return Object.freeze({
    async issue({
      ownerId, accountId, connectorId, connectorVersion, actionId, input,
      ttlMs = DEFAULT_TTL_MS, approvalId = randomUUID()
    }) {
      for (const [value, label] of [
        [ownerId, "ownerId"], [accountId, "accountId"], [connectorId, "connectorId"],
        [connectorVersion, "connectorVersion"], [actionId, "actionId"], [approvalId, "approvalId"]
      ]) assertText(value, label);
      if (!Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > MAX_TTL_MS) {
        throw new RangeError("Approval lifetime must be between 1 ms and 10 minutes.");
      }
      const inputHash = digest(input);
      const issuedAt = clock();
      if (!Number.isSafeInteger(issuedAt) || issuedAt < 0) throw new TypeError("clock must return a valid timestamp.");
      const event = {
        type: "issued", approvalId, ownerId, accountId, connectorId, connectorVersion,
        actionId, inputHash, issuedAt, expiresAt: issuedAt + ttlMs
      };
      await withLock(path, async () => {
        const events = await load();
        if (events.some(existing => existing.approvalId === approvalId)) {
          throw new Error("Approval ID has already been used.");
        }
        await appendVerified(path, events, event);
      });
      return Object.freeze({
        approvalId, ownerId, accountId, connectorId, connectorVersion, actionId,
        inputHash, issuedAt, expiresAt: event.expiresAt
      });
    },

    async consume({ approvalId, ownerId, accountId, connectorId, connectorVersion, actionId, input }) {
      assertText(approvalId, "approvalId");
      assertText(ownerId, "ownerId");
      const inputHash = digest(input);
      return withLock(path, async () => {
        const events = await load();
        const issued = events.find(event => event.type === "issued" && event.approvalId === approvalId);
        if (!issued) throw new Error("Approval does not exist.");
        if (events.some(event => event.approvalId === approvalId && event.type !== "issued")) {
          throw new Error("Approval has already been consumed or revoked.");
        }
        if (clock() >= issued.expiresAt) throw new Error("Approval has expired.");
        const expected = { ownerId, accountId, connectorId, connectorVersion, actionId, inputHash };
        for (const key of Object.keys(expected)) {
          if (issued[key] !== expected[key]) throw new Error("Approval does not match this exact action context.");
        }
        await appendVerified(path, events, {
          type: "consumed", approvalId, consumedAt: clock(), ownerId, inputHash
        });
        return Object.freeze({ approved: true, approvalId, consumed: true });
      });
    },

    async revoke({ approvalId, ownerId }) {
      assertText(approvalId, "approvalId");
      assertText(ownerId, "ownerId");
      return withLock(path, async () => {
        const events = await load();
        const issued = events.find(event => event.type === "issued" && event.approvalId === approvalId);
        if (!issued || issued.ownerId !== ownerId) throw new Error("Approval does not exist for this owner.");
        if (events.some(event => event.approvalId === approvalId && event.type !== "issued")) {
          throw new Error("Approval has already been consumed or revoked.");
        }
        await appendVerified(path, events, { type: "revoked", approvalId, revokedAt: clock(), ownerId });
        return Object.freeze({ revoked: true, approvalId });
      });
    },

    async verify() {
      return withLock(path, async () => {
        const events = await load();
        return Object.freeze({ valid: true, records: events.length });
      });
    }
  });
}
