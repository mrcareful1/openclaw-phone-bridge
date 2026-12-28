import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { syncDirectory, withFileLock } from "./file-lock.mjs";

const FORMAT = "openclaw-mr-careful-memory-v1";
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const STATUSES = new Set(["verified", "owner_confirmed", "source_reported", "inferred", "disputed", "unknown", "superseded"]);
const SENSITIVITY = new Set(["public", "internal", "personal", "sensitive"]);

function decodeKey(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(value)) {
    throw new TypeError("Memory key must be a 32-byte base64url value.");
  }
  const key = Buffer.from(value, "base64url");
  if (key.length !== KEY_BYTES) throw new TypeError("Invalid memory key length.");
  return key;
}
function validText(value, max = 512) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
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
  try { envelope = JSON.parse(serialized); } catch { throw new Error("Memory vault is not valid JSON."); }
  if (envelope?.format !== FORMAT || typeof envelope.nonce !== "string" ||
      typeof envelope.tag !== "string" || typeof envelope.ciphertext !== "string") {
    throw new Error("Memory vault envelope is invalid or unsupported.");
  }
  const nonce = Buffer.from(envelope.nonce, "base64url");
  const tag = Buffer.from(envelope.tag, "base64url");
  const ciphertext = Buffer.from(envelope.ciphertext, "base64url");
  if (nonce.length !== NONCE_BYTES || tag.length !== 16) throw new Error("Memory vault cryptographic metadata is invalid.");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAuthTag(tag);
    const records = JSON.parse(Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8"));
    if (!Array.isArray(records) || records.some(r =>
      !r || !validText(r.memoryId, 128) || !validText(r.versionId, 128) ||
      !validText(r.ownerId, 128) || !validText(r.subjectType, 32) ||
      !validText(r.subjectId, 128) || !validText(r.namespace, 128) ||
      !validText(r.content, 20_000) || !validText(r.source, 2_000) ||
      !STATUSES.has(r.status) || !SENSITIVITY.has(r.sensitivity) ||
      !Number.isSafeInteger(Date.parse(r.createdAt)) ||
      (r.expiresAt !== null && !Number.isSafeInteger(Date.parse(r.expiresAt))))) {
      throw new Error("Memory vault records are invalid.");
    }
    return records;
  } catch (error) {
    if (error.message === "Memory vault records are invalid.") throw error;
    throw new Error("Memory vault authentication failed; refusing to load it.");
  }
}

/**
 * Encrypted, single-process, append-version memory vault.
 * Every read requires an exact owner + subject + namespace scope.
 * Corrections append a new version and supersede the previous current version.
 */
export function createMemoryStore({ filePath, masterKey, maxRecords = 50_000 }) {
  if (typeof filePath !== "string" || !path.isAbsolute(filePath)) throw new TypeError("Memory vault path must be absolute.");
  if (!Number.isSafeInteger(maxRecords) || maxRecords < 1 || maxRecords > 50_000) throw new TypeError("maxRecords must be 1–50000.");
  const key = decodeKey(masterKey);
  let queue = Promise.resolve();
  const serial = operation => {
    const result = queue.then(() => withFileLock(filePath, operation));
    queue = result.catch(() => {});
    return result;
  };
  async function load() {
    try {
      const info = await lstat(filePath);
      if (info.isSymbolicLink() || !info.isFile()) throw new Error("Memory vault must be a regular, non-symlink file.");
      if ((info.mode & 0o077) !== 0) throw new Error("Memory vault permissions are too broad; expected mode 0600.");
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
    const temporary = path.join(directory, ".memory-vault-" + randomUUID() + ".tmp");
    const handle = await open(temporary, "wx", 0o600);
    try { await handle.writeFile(seal(records, key), "utf8"); await handle.sync(); }
    finally { await handle.close(); }
    try { await rename(temporary, filePath); await chmod(filePath, 0o600); }
    catch (error) { await unlink(temporary).catch(() => {}); throw error; }
  }
  function scopeMatches(record, scope) {
    return record.ownerId === scope.ownerId &&
      record.subjectType === scope.subjectType &&
      record.subjectId === scope.subjectId &&
      record.namespace === scope.namespace;
  }
  function validateScope(scope) {
    if (!scope || !validText(scope.ownerId, 128) ||
        !["person", "project", "business", "owner"].includes(scope.subjectType) ||
        !validText(scope.subjectId, 128) || !validText(scope.namespace, 128)) {
      throw new TypeError("An exact owner, subject type, subject ID, and namespace scope is required.");
    }
  }
  return Object.freeze({
    record({ scope, memoryId, content, source, status, sensitivity = "internal", confidence = null, expiresAt = null, now = new Date() } = {}) {
      return serial(async () => {
        validateScope(scope);
        if (!validText(content, 20_000) || !validText(source, 2_000)) throw new TypeError("Memory content and provenance source are required.");
        if (!STATUSES.has(status)) throw new TypeError("Unsupported memory evidence status.");
        if (!SENSITIVITY.has(sensitivity)) throw new TypeError("Unsupported memory sensitivity.");
        if (confidence !== null && (typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 1)) throw new TypeError("Confidence must be null or between 0 and 1.");
        const created = new Date(now);
        if (!Number.isFinite(created.getTime())) throw new TypeError("Invalid memory timestamp.");
        if (expiresAt !== null && !Number.isFinite(new Date(expiresAt).getTime())) throw new TypeError("Invalid expiry timestamp.");
        const records = await load();
        const id = memoryId ?? randomUUID();
        if (!validText(id, 128)) throw new TypeError("Invalid memory ID.");
        const prior = records.filter(r => r.memoryId === id);
        if (prior.some(r => !scopeMatches(r, scope))) throw new Error("Memory ID cannot cross owner, subject, or namespace scopes.");
        const current = prior.find(r => r.status !== "superseded");
        if (current) current.status = "superseded";
        if (records.length >= maxRecords) throw new Error("Memory vault full; refusing to discard history.");
        const entry = {
          memoryId: id, versionId: randomUUID(), ownerId: scope.ownerId,
          subjectType: scope.subjectType, subjectId: scope.subjectId, namespace: scope.namespace,
          content: content.trim(), source: source.trim(), status, sensitivity, confidence,
          createdAt: created.toISOString(),
          expiresAt: expiresAt === null ? null : new Date(expiresAt).toISOString(),
          supersedesVersionId: current?.versionId ?? null
        };
        records.push(entry);
        await save(records);
        return { memoryId: id, versionId: entry.versionId, status: entry.status, createdAt: entry.createdAt };
      });
    },
    getCurrent({ scope, now = new Date() } = {}) {
      return serial(async () => {
        validateScope(scope);
        const time = new Date(now).getTime();
        if (!Number.isFinite(time)) throw new TypeError("Invalid read timestamp.");
        const records = (await load()).filter(r => scopeMatches(r, scope) &&
          r.status !== "superseded" && (r.expiresAt === null || Date.parse(r.expiresAt) > time));
        return records.map(({ ownerId, subjectType, subjectId, namespace, ...r }) => ({ ...r }));
      });
    },
    history({ scope, memoryId } = {}) {
      return serial(async () => {
        validateScope(scope);
        if (!validText(memoryId, 128)) throw new TypeError("A memory ID is required.");
        return (await load()).filter(r => scopeMatches(r, scope) && r.memoryId === memoryId)
          .map(r => ({ ...r }));
      });
    },
    exportScope({ scope } = {}) {
      return serial(async () => {
        validateScope(scope);
        const records = (await load()).filter(r => scopeMatches(r, scope));
        return { format: FORMAT, exportedAt: new Date().toISOString(), scope: { ...scope }, records: records.map(r => ({ ...r })) };
      });
    },
    exportEncryptedScope({ scope } = {}) {
      return serial(async () => {
        validateScope(scope);
        const records = (await load()).filter(r => scopeMatches(r, scope));
        return seal(records, key);
      });
    },
    importEncryptedScope({ scope, backup, now = new Date() } = {}) {
      return serial(async () => {
        validateScope(scope);
        if (typeof backup !== "string" || backup.length > 25_000_000) throw new TypeError("An encrypted memory backup string is required.");
        const timestamp = new Date(now);
        if (!Number.isFinite(timestamp.getTime())) throw new TypeError("Invalid import timestamp.");
        const incoming = unseal(backup, key);
        if (incoming.some(r => !scopeMatches(r, scope))) throw new Error("Backup contains records outside the requested exact scope.");
        const seen = new Map();
        for (const item of incoming) {
          const prior = seen.get(item.versionId);
          if (prior && JSON.stringify(prior) !== JSON.stringify(item)) throw new Error("Backup contains conflicting duplicate version IDs.");
          seen.set(item.versionId, item);
        }
        const records = await load();
        const byVersion = new Map(records.map(r => [r.versionId, r]));
        const additions = [];
        for (const item of seen.values()) {
          const existing = byVersion.get(item.versionId);
          if (existing) {
            if (JSON.stringify(existing) !== JSON.stringify(item)) throw new Error("Import conflicts with an existing memory version.");
            continue;
          }
          if (records.some(r => r.memoryId === item.memoryId && !scopeMatches(r, scope))) {
            throw new Error("Memory ID cannot cross owner, subject, or namespace scopes.");
          }
          if (records.some(r => r.memoryId === item.memoryId && scopeMatches(r, scope))) {
            throw new Error("Import conflicts with an existing memory history; restore into an empty memory ID or use a matching backup.");
          }
          additions.push(item);
        }
        if (records.length + additions.length > maxRecords) throw new Error("Memory vault capacity exceeded; refusing partial import.");
        if (additions.length) await save([...records, ...additions]);
        return { imported: additions.length, alreadyPresent: seen.size - additions.length, totalInScope: records.filter(r => scopeMatches(r, scope)).length + additions.length };
      });
    },
    deleteMemory({ scope, memoryId, confirm = false, reason } = {}) {
      return serial(async () => {
        validateScope(scope);
        if (confirm !== true) throw new Error("Explicit deletion confirmation is required.");
        if (!validText(memoryId, 128)) throw new TypeError("A memory ID is required.");
        if (!validText(reason, 500)) throw new TypeError("A deletion reason is required.");
        const records = await load();
        const retained = records.filter(r => !(scopeMatches(r, scope) && r.memoryId === memoryId));
        const deleted = records.length - retained.length;
        if (deleted) await save(retained);
        return { deletedVersions: deleted, memoryId, scope: { ...scope }, reason: reason.trim() };
      });
    },
    purgeExpired({ scope, expiredBefore, confirm = false, reason } = {}) {
      return serial(async () => {
        validateScope(scope);
        if (confirm !== true) throw new Error("Explicit retention-purge confirmation is required.");
        if (!validText(reason, 500)) throw new TypeError("A retention-purge reason is required.");
        const cutoff = new Date(expiredBefore);
        if (!Number.isFinite(cutoff.getTime())) throw new TypeError("A valid expiry cutoff is required.");
        const records = await load();
        const retained = records.filter(r => !(scopeMatches(r, scope) && r.expiresAt !== null && Date.parse(r.expiresAt) <= cutoff.getTime()));
        const deleted = records.length - retained.length;
        if (deleted) await save(retained);
        return { deletedVersions: deleted, scope: { ...scope }, expiredBefore: cutoff.toISOString(), reason: reason.trim() };
      });
    }
  });
}
export function createMemoryStoreMasterKey() {
  return randomBytes(KEY_BYTES).toString("base64url");
}
