import {
  createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID, createHash
} from "node:crypto";
import {
  chmod, lstat, mkdir, open, readFile, rename, unlink
} from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";

const FORMAT = "openclaw-phone-bridge-offline-outbox-v1";
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const MAX_PAYLOAD_BYTES = 64 * 1024;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 1_000;
const MAX_PER_DEVICE = 100;

function deriveKey(masterKey) {
  if (typeof masterKey !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(masterKey)) {
    throw new TypeError("Outbox master key must be a 32-byte base64url value.");
  }
  const root = Buffer.from(masterKey, "base64url");
  if (root.length !== KEY_BYTES) throw new TypeError("Invalid outbox master key length.");
  try {
    return Buffer.from(hkdfSync(
      "sha256",
      root,
      Buffer.from("openclaw-phone-bridge-offline-outbox-v1"),
      Buffer.from("encrypted-durable-queue"),
      KEY_BYTES
    ));
  } finally {
    root.fill(0);
  }
}

function canonical(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Outbox payload must contain finite numbers.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object" &&
      (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    return `{${Object.keys(value).sort().map(key =>
      `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  throw new TypeError("Outbox payload must be JSON-compatible data.");
}

function hashPayload(payload) {
  return createHash("sha256").update(canonical(payload)).digest("hex");
}

function seal(records, key, aad) {
  const nonce = randomBytes(NONCE_BYTES);
  const plaintext = Buffer.from(JSON.stringify(records), "utf8");
  try {
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    try {
      return JSON.stringify({
        format: FORMAT,
        nonce: nonce.toString("base64url"),
        tag: cipher.getAuthTag().toString("base64url"),
        ciphertext: ciphertext.toString("base64url")
      }) + "\n";
    } finally {
      ciphertext.fill(0);
    }
  } finally {
    plaintext.fill(0);
    nonce.fill(0);
  }
}

function unseal(serialized, key, aad) {
  if (Buffer.byteLength(serialized) > MAX_FILE_BYTES) {
    throw new Error("Offline outbox file exceeds the size limit.");
  }
  let envelope;
  try { envelope = JSON.parse(serialized); } catch {
    throw new Error("Offline outbox envelope is not valid JSON.");
  }
  if (envelope?.format !== FORMAT || typeof envelope.nonce !== "string" ||
      typeof envelope.tag !== "string" || typeof envelope.ciphertext !== "string") {
    throw new Error("Offline outbox envelope is invalid or unsupported.");
  }
  const nonce = Buffer.from(envelope.nonce, "base64url");
  const tag = Buffer.from(envelope.tag, "base64url");
  const ciphertext = Buffer.from(envelope.ciphertext, "base64url");
  if (nonce.length !== NONCE_BYTES || tag.length !== 16 || ciphertext.length > MAX_FILE_BYTES) {
    throw new Error("Offline outbox cryptographic metadata is invalid.");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    try {
      const records = JSON.parse(plaintext.toString("utf8"));
      if (!Array.isArray(records) || records.length > MAX_ENTRIES) {
        throw new Error("Offline outbox record set is invalid.");
      }
      return records;
    } finally {
      plaintext.fill(0);
    }
  } catch (error) {
    if (error.message === "Offline outbox record set is invalid.") throw error;
    throw new Error("Offline outbox authentication failed; refusing to load it.");
  } finally {
    nonce.fill(0);
    tag.fill(0);
    ciphertext.fill(0);
  }
}

function validateRecord(record) {
  if (!record || typeof record.id !== "string" || typeof record.deviceId !== "string" ||
      typeof record.idempotencyKey !== "string" || typeof record.payloadHash !== "string" ||
      !["queued", "processing", "delivered", "unknown", "failed", "cancelled", "expired"].includes(record.status) ||
      !Number.isSafeInteger(record.createdAt) || !Number.isSafeInteger(record.updatedAt) ||
      !Number.isSafeInteger(record.expiresAt) || !Number.isSafeInteger(record.attempts)) {
    throw new Error("Offline outbox contains an invalid record.");
  }
}

async function atomicWrite(filePath, serialized) {
  const directory = dirname(filePath);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const directoryInfo = await lstat(directory);
  if (directoryInfo.isSymbolicLink() || !directoryInfo.isDirectory()) {
    throw new Error("Offline outbox directory must be a regular directory.");
  }
  await chmod(directory, 0o700);
  const temporary = `${filePath}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    const handle = await open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(serialized, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, filePath);
    await chmod(filePath, 0o600);
    const dir = await open(directory, "r");
    try { await dir.sync(); } finally { await dir.close(); }
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

/**
 * Encrypted, bounded, single-process offline outbox.
 *
 * Queue items are dispatched at most once by a worker. If the process restarts
 * while an item is marked processing, it is converted to unknown and is never
 * automatically retried. This avoids duplicate delivery when the remote side
 * may have accepted a request before the process died or lost its response.
 */
export function createOfflineOutbox({
  filePath,
  masterKey,
  clock = Date.now,
  defaultTtlMs = DEFAULT_TTL_MS,
  maxEntries = MAX_ENTRIES,
  maxPerDevice = MAX_PER_DEVICE
}) {
  if (typeof filePath !== "string" || !isAbsolute(filePath)) {
    throw new TypeError("An outbox file path is required.");
  }
  if (typeof clock !== "function") throw new TypeError("clock must be a function.");
  if (!Number.isSafeInteger(defaultTtlMs) || defaultTtlMs < 60_000 || defaultTtlMs > MAX_TTL_MS) {
    throw new RangeError("Outbox TTL must be between one minute and seven days.");
  }
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > MAX_ENTRIES ||
      !Number.isSafeInteger(maxPerDevice) || maxPerDevice < 1 || maxPerDevice > MAX_PER_DEVICE) {
    throw new RangeError("Outbox capacity is invalid.");
  }
  const path = resolve(filePath);
  const key = deriveKey(masterKey);
  const instanceId = randomUUID();
  let queue = Promise.resolve();
  let closed = false;

  function serial(task) {
    if (closed) return Promise.reject(new Error("Offline outbox is closed."));
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  }

  async function load() {
    let records;
    try {
      const directoryInfo = await lstat(dirname(path));
      if (directoryInfo.isSymbolicLink() || !directoryInfo.isDirectory() ||
          (directoryInfo.mode & 0o077) !== 0) {
        throw new Error("Offline outbox directory permissions are too broad or unsafe.");
      }
      const info = await lstat(path);
      if (info.isSymbolicLink() || !info.isFile()) {
        throw new Error("Offline outbox must be a regular, non-symlink file.");
      }
      if ((info.mode & 0o077) !== 0) {
        throw new Error("Offline outbox permissions are too broad; expected mode 0600.");
      }
      if (info.size > MAX_FILE_BYTES) throw new Error("Offline outbox exceeds its file size limit.");
      records = unseal(await readFile(path, "utf8"), key, Buffer.from(`${FORMAT}:${path}`));
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
    let recovered = false;
    for (const record of records) {
      validateRecord(record);
      if (record.status === "processing" && record.claimedBy !== instanceId) {
        record.status = "unknown";
        record.updatedAt = clock();
        record.lastError = "process_restarted_during_dispatch";
        delete record.claimedBy;
        delete record.claimToken;
        recovered = true;
      }
    }
    if (recovered) await save(records);
    return records;
  }

  async function save(records) {
    const serialized = seal(records, key, Buffer.from(`${FORMAT}:${path}`));
    if (Buffer.byteLength(serialized) > MAX_FILE_BYTES) {
      throw new Error("Offline outbox reached its encrypted storage limit.");
    }
    await atomicWrite(path, serialized);
  }

  function expireRecords(records, nowMs) {
    let changed = false;
    for (const record of records) {
      if (record.expiresAt <= nowMs && ["queued", "unknown"].includes(record.status)) {
        record.status = "expired";
        record.updatedAt = nowMs;
        delete record.payload;
        changed = true;
      }
    }
    return changed;
  }

  function metadata(record) {
    return Object.freeze({
      id: record.id,
      deviceId: record.deviceId,
      idempotencyKey: record.idempotencyKey,
      status: record.status,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      expiresAt: record.expiresAt,
      attempts: record.attempts,
      lastError: record.lastError ?? null,
      responseStatus: record.responseStatus ?? null
    });
  }

  function validateIdentity(deviceId, idempotencyKey) {
    if (typeof deviceId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(deviceId)) {
      throw new TypeError("A trusted authenticated device ID is required.");
    }
    if (typeof idempotencyKey !== "string" ||
        !/^[A-Za-z0-9_-]{16,128}$/u.test(idempotencyKey)) {
      throw new TypeError("Idempotency key must be 16–128 URL-safe characters.");
    }
  }

  return Object.freeze({
    enqueue({ deviceId, idempotencyKey, payload, nowMs = clock(), ttlMs = defaultTtlMs }) {
      return serial(async () => {
        validateIdentity(deviceId, idempotencyKey);
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
          throw new TypeError("Queued payload must be a JSON object.");
        }
        const payloadText = canonical(payload);
        if (Buffer.byteLength(payloadText) > MAX_PAYLOAD_BYTES) {
          throw new TypeError("Queued payload exceeds 64 KiB.");
        }
        if (!Number.isSafeInteger(nowMs) || nowMs < 0 ||
            !Number.isSafeInteger(ttlMs) || ttlMs < 60_000 || ttlMs > MAX_TTL_MS) {
          throw new TypeError("Outbox time or expiry is invalid.");
        }
        const records = await load();
        const expired = expireRecords(records, nowMs);
        if (expired) await save(records);
        const payloadHash = hashPayload(payload);
        const duplicate = records.find(record =>
          record.deviceId === deviceId && record.idempotencyKey === idempotencyKey
        );
        if (duplicate) {
          if (duplicate.payloadHash !== payloadHash) {
            throw new Error("Idempotency key was already used for a different payload.");
          }
          return Object.freeze({ ...metadata(duplicate), duplicate: true });
        }
        const activeForDevice = records.filter(record =>
          record.deviceId === deviceId && ["queued", "processing", "unknown"].includes(record.status)
        ).length;
        if (records.length >= maxEntries || activeForDevice >= maxPerDevice) {
          throw new Error("Offline outbox is full; refusing to drop or overwrite queued work.");
        }
        const createdAt = nowMs;
        const record = {
          id: randomUUID(),
          deviceId,
          idempotencyKey,
          payloadHash,
          payload: JSON.parse(payloadText),
          status: "queued",
          createdAt,
          updatedAt: createdAt,
          expiresAt: createdAt + ttlMs,
          attempts: 0
        };
        records.push(record);
        await save(records);
        return Object.freeze({ ...metadata(record), duplicate: false });
      });
    },

    list({ deviceId, nowMs = clock() } = {}) {
      return serial(async () => {
        if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new TypeError("Outbox clock is invalid.");
        if (deviceId !== undefined && (typeof deviceId !== "string" || !deviceId)) {
          throw new TypeError("deviceId is invalid.");
        }
        const records = await load();
        const changed = expireRecords(records, nowMs);
        if (changed) await save(records);
        return records
          .filter(record => deviceId === undefined || record.deviceId === deviceId)
          .sort((a, b) => a.createdAt - b.createdAt)
          .map(metadata);
      });
    },

    get({ id, deviceId, nowMs = clock() }) {
      return serial(async () => {
        if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new TypeError("Outbox clock is invalid.");
        const records = await load();
        if (expireRecords(records, nowMs)) await save(records);
        const record = records.find(item => item.id === id && item.deviceId === deviceId);
        if (!record) return null;
        return Object.freeze({ ...metadata(record), payload: record.payload ? JSON.parse(JSON.stringify(record.payload)) : null,
          response: record.response ? JSON.parse(JSON.stringify(record.response)) : null });
      });
    },

    claimNext({ nowMs = clock() } = {}) {
      return serial(async () => {
        if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new TypeError("Outbox clock is invalid.");
        const records = await load();
        const changed = expireRecords(records, nowMs);
        const next = records
          .filter(record => record.status === "queued" && record.expiresAt > nowMs)
          .sort((a, b) => a.createdAt - b.createdAt)[0];
        if (!next) {
          if (changed) await save(records);
          return null;
        }
        next.status = "processing";
        next.attempts += 1;
        next.updatedAt = nowMs;
        next.claimedBy = instanceId;
        next.claimToken = randomUUID();
        await save(records);
        return Object.freeze({
          id: next.id,
          deviceId: next.deviceId,
          idempotencyKey: next.idempotencyKey,
          claimToken: next.claimToken,
          payload: JSON.parse(JSON.stringify(next.payload)),
          attempt: next.attempts
        });
      });
    },

    markDelivered({ id, claimToken, response, responseStatus = 200, nowMs = clock() }) {
      return serial(async () => {
        if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new TypeError("Outbox clock is invalid.");
        if (!response || typeof response !== "object" || Array.isArray(response)) {
          throw new TypeError("Delivered response must be a JSON object.");
        }
        const responseText = canonical(response);
        if (Buffer.byteLength(responseText) > MAX_RESPONSE_BYTES) {
          throw new TypeError("Delivered response exceeds one MiB.");
        }
        if (!Number.isInteger(responseStatus) || responseStatus < 200 || responseStatus > 299) {
          throw new TypeError("Delivered response status must be successful.");
        }
        const records = await load();
        const record = records.find(item => item.id === id);
        if (!record || record.status !== "processing" ||
            record.claimedBy !== instanceId || record.claimToken !== claimToken) {
          throw new Error("Outbox delivery lease is missing, stale, or already completed.");
        }
        record.status = "delivered";
        record.updatedAt = nowMs;
        record.responseStatus = responseStatus;
        record.response = JSON.parse(responseText);
        delete record.payload;
        delete record.claimedBy;
        delete record.claimToken;
        await save(records);
        return metadata(record);
      });
    },

    markUnknown({ id, claimToken, reason = "delivery_outcome_unknown", nowMs = clock() }) {
      return serial(async () => {
        if (!Number.isSafeInteger(nowMs) || nowMs < 0 ||
            typeof reason !== "string" || !/^[a-z0-9_-]{1,80}$/u.test(reason)) {
          throw new TypeError("Outbox unknown outcome code is invalid.");
        }
        const records = await load();
        const record = records.find(item => item.id === id);
        if (!record || record.status !== "processing" ||
            record.claimedBy !== instanceId || record.claimToken !== claimToken) {
          throw new Error("Outbox delivery lease is missing, stale, or already completed.");
        }
        record.status = "unknown";
        record.updatedAt = nowMs;
        record.lastError = String(reason).slice(0, 80);
        delete record.claimedBy;
        delete record.claimToken;
        await save(records);
        return metadata(record);
      });
    },

    markFailed({ id, claimToken, reason = "delivery_rejected", nowMs = clock() }) {
      return serial(async () => {
        if (!Number.isSafeInteger(nowMs) || nowMs < 0 ||
            typeof reason !== "string" || !/^[a-z0-9_-]{1,80}$/u.test(reason)) {
          throw new TypeError("Outbox failure code is invalid.");
        }
        const records = await load();
        const record = records.find(item => item.id === id);
        if (!record || record.status !== "processing" ||
            record.claimedBy !== instanceId || record.claimToken !== claimToken) {
          throw new Error("Outbox delivery lease is missing, stale, or already completed.");
        }
        record.status = "failed";
        record.updatedAt = nowMs;
        record.lastError = String(reason).slice(0, 80);
        delete record.claimedBy;
        delete record.claimToken;
        await save(records);
        return metadata(record);
      });
    },

    cancel({ id, deviceId, nowMs = clock() }) {
      return serial(async () => {
        if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new TypeError("Outbox clock is invalid.");
        const records = await load();
        if (expireRecords(records, nowMs)) await save(records);
        const record = records.find(item => item.id === id && item.deviceId === deviceId);
        if (!record || record.status !== "queued") return false;
        record.status = "cancelled";
        record.updatedAt = nowMs;
        delete record.payload;
        await save(records);
        return true;
      });
    },

    purgeTerminal({ beforeMs }) {
      return serial(async () => {
        const nowMs = clock();
        if (!Number.isSafeInteger(beforeMs) || beforeMs < 0 ||
            !Number.isSafeInteger(nowMs) || beforeMs > nowMs) {
          throw new TypeError("Purge cutoff must be a valid timestamp no later than now.");
        }
        const records = await load();
        const expired = expireRecords(records, nowMs);
        const terminal = new Set(["delivered", "failed", "cancelled", "expired"]);
        const retained = records.filter(record =>
          !terminal.has(record.status) || record.expiresAt + MAX_TTL_MS > beforeMs
        );
        const removed = records.length - retained.length;
        if (removed || expired) await save(retained);
        return removed;
      });
    },

    async close() {
      if (closed) return;
      closed = true;
      await queue;
      key.fill(0);
    }
  });
}
