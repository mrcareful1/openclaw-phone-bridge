import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { syncDirectory, withFileLock } from "./file-lock.mjs";

const FORMAT = "openclaw-phone-bridge-replay-v1";
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const DEFAULT_MAX_ENTRIES = 100_000;

function decodeKey(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(value)) {
    throw new TypeError("Replay-store key must be a 32-byte base64url value.");
  }
  const key = Buffer.from(value, "base64url");
  if (key.length !== KEY_BYTES) throw new TypeError("Invalid replay-store key length.");
  return key;
}

function seal(records, key) {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(records), "utf8"), cipher.final()]);
  return JSON.stringify({
    format: FORMAT,
    nonce: nonce.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
    ciphertext: ciphertext.toString("base64url")
  }) + "\n";
}

function unseal(serialized, key) {
  let envelope;
  try { envelope = JSON.parse(serialized); } catch {
    throw new Error("Replay ledger is not valid JSON.");
  }
  if (envelope?.format !== FORMAT || typeof envelope.nonce !== "string" ||
      typeof envelope.tag !== "string" || typeof envelope.ciphertext !== "string") {
    throw new Error("Replay ledger envelope is invalid or unsupported.");
  }
  const nonce = Buffer.from(envelope.nonce, "base64url");
  const tag = Buffer.from(envelope.tag, "base64url");
  const ciphertext = Buffer.from(envelope.ciphertext, "base64url");
  if (nonce.length !== NONCE_BYTES || tag.length !== 16) {
    throw new Error("Replay ledger cryptographic metadata is invalid.");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAuthTag(tag);
    const records = JSON.parse(Buffer.concat([
      decipher.update(ciphertext), decipher.final()
    ]).toString("utf8"));
    if (!Array.isArray(records) || records.some(item =>
      !item || typeof item.deviceId !== "string" || typeof item.nonce !== "string" ||
      !Number.isSafeInteger(item.expiresAt))) {
      throw new Error("Replay ledger records are invalid.");
    }
    return records;
  } catch (error) {
    if (error.message === "Replay ledger records are invalid.") throw error;
    throw new Error("Replay ledger authentication failed; refusing to load it.");
  }
}

/** Encrypted, cross-process durable nonce ledger. Full capacity fails closed. */
export function createReplayStore({ filePath, masterKey, maxEntries = DEFAULT_MAX_ENTRIES }) {
  if (typeof filePath !== "string" || !path.isAbsolute(filePath)) {
    throw new TypeError("Replay ledger path must be absolute.");
  }
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > DEFAULT_MAX_ENTRIES) {
    throw new TypeError("maxEntries must be between 1 and 100000.");
  }
  const key = decodeKey(masterKey);
  let queue = Promise.resolve();

  function serial(operation) {
    const result = queue.then(() => withFileLock(filePath, operation));
    queue = result.catch(() => {});
    return result;
  }

  async function load() {
    try {
      const info = await lstat(filePath);
      if (info.isSymbolicLink() || !info.isFile()) {
        throw new Error("Replay ledger must be a regular, non-symlink file.");
      }
      if ((info.mode & 0o077) !== 0) {
        throw new Error("Replay ledger permissions are too broad; expected mode 0600.");
      }
      return unseal(await readFile(filePath, "utf8"), key);
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  }

  async function save(records) {
    const directory = path.dirname(filePath);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await chmod(directory, 0o700);
    const temporary = path.join(directory, `.replay-ledger-${randomUUID()}.tmp`);
    const handle = await open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(seal(records, key), "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await rename(temporary, filePath);
      await chmod(filePath, 0o600);
      await syncDirectory(directory);
    } catch (error) {
      await unlink(temporary).catch(() => {});
      throw error;
    }
  }

  return Object.freeze({
    claimNonce({ deviceId, nonce, expiresAt, nowMs = Date.now() }) {
      return serial(async () => {
        if (typeof deviceId !== "string" || !deviceId || deviceId.length > 128) {
          throw new TypeError("A valid authenticated device ID is required.");
        }
        if (typeof nonce !== "string" || !/^[A-Za-z0-9_-]{16,128}$/u.test(nonce)) {
          throw new TypeError("Nonce must be 16–128 URL-safe characters.");
        }
        if (!Number.isSafeInteger(nowMs) || !Number.isSafeInteger(expiresAt) || expiresAt <= nowMs) {
          throw new TypeError("A future integer expiry and valid current time are required.");
        }
        const records = (await load()).filter(item => item.expiresAt > nowMs);
        if (records.some(item => item.deviceId === deviceId && item.nonce === nonce)) {
          return { ok: false, reason: "replayed_nonce" };
        }
        if (records.length >= maxEntries) {
          return { ok: false, reason: "replay_store_full" };
        }
        records.push({ deviceId, nonce, expiresAt });
        await save(records);
        return { ok: true };
      });
    },
    get size() {
      return serial(async () => (await load()).length);
    }
  });
}

export function createReplayStoreMasterKey() {
  return randomBytes(KEY_BYTES).toString("base64url");
}
