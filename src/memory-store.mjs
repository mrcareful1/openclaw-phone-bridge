import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import path from "node:path";

const FORMAT = "openclaw-memory-v1";
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const SCOPES = new Set(["owner", "contact", "business", "project", "session", "system"]);
const EVIDENCE = new Set(["owner-confirmed", "source-verified", "directly-observed", "inferred", "unverified"]);
const STATUSES = new Set(["candidate", "approved", "disputed", "superseded", "expired", "deleted"]);
const MAX_RECORDS = 50_000;
const MAX_VALUE_BYTES = 32_768;

function keyFrom(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(value)) {
    throw new TypeError("Memory encryption key must be a 32-byte base64url value.");
  }
  const key = Buffer.from(value, "base64url");
  if (key.length !== KEY_BYTES) throw new TypeError("Invalid memory encryption key.");
  return key;
}

function validateScope(scope, subjectId) {
  if (!SCOPES.has(scope)) throw new TypeError("Unsupported memory scope.");
  if (scope === "contact" && (typeof subjectId !== "string" || !subjectId.trim())) {
    throw new TypeError("Contact memories require a stable contact subjectId.");
  }
  if (["business", "project"].includes(scope) && (typeof subjectId !== "string" || !subjectId.trim())) {
    throw new TypeError(`${scope} memories require a stable subjectId.`);
  }
}

function validateRecord(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error("Invalid memory record.");
  validateScope(record.scope, record.subjectId);
  if (typeof record.id !== "string" || typeof record.key !== "string" || !record.key.trim() ||
      typeof record.value !== "string" || Buffer.byteLength(record.value, "utf8") > MAX_VALUE_BYTES ||
      !EVIDENCE.has(record.evidence) || !STATUSES.has(record.status) ||
      typeof record.sourceType !== "string" || typeof record.sourceRef !== "string" ||
      typeof record.createdAt !== "string" || !Number.isFinite(Date.parse(record.createdAt)) ||
      !Number.isSafeInteger(record.version) || record.version < 1) {
    throw new Error("Memory record failed schema validation.");
  }
  if (record.scope === "session" && (!Number.isSafeInteger(record.expiresAt) || record.expiresAt <= 0)) {
    throw new Error("Session memory requires an expiry timestamp.");
  }
  if (record.scope !== "session" && record.expiresAt !== null) {
    throw new Error("Only session memories may have an expiry timestamp.");
  }
  if (["inferred", "unverified"].includes(record.evidence) && record.status === "approved") {
    throw new Error("Inferred or unverified memories cannot be approved.");
  }
  return record;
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
  try { envelope = JSON.parse(serialized); } catch { throw new Error("Memory vault envelope is invalid."); }
  if (envelope?.format !== FORMAT || typeof envelope.nonce !== "string" ||
      typeof envelope.tag !== "string" || typeof envelope.ciphertext !== "string") {
    throw new Error("Memory vault format is unsupported.");
  }
  const nonce = Buffer.from(envelope.nonce, "base64url");
  const tag = Buffer.from(envelope.tag, "base64url");
  const ciphertext = Buffer.from(envelope.ciphertext, "base64url");
  if (nonce.length !== NONCE_BYTES || tag.length !== 16) throw new Error("Memory vault metadata is invalid.");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAuthTag(tag);
    const records = JSON.parse(Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8"));
    if (!Array.isArray(records) || records.length > MAX_RECORDS) throw new Error("Memory vault records are invalid.");
    records.forEach(validateRecord);
    return records;
  } catch (error) {
    if (error.message === "Memory vault records are invalid." || error.message === "Memory record failed schema validation.") throw error;
    throw new Error("Memory vault authentication failed; refusing to load it.");
  }
}

/**
 * Scope-aware encrypted memory prototype.
 * Persistence is a single-process encrypted snapshot, not a multi-process database.
 * Use only on a trusted host; keep masterKey outside the vault file.
 */
export function createMemoryStore({ filePath, masterKey, now = Date.now }) {
  if (typeof filePath !== "string" || !path.isAbsolute(filePath)) {
    throw new TypeError("Memory vault path must be absolute.");
  }
  if (typeof now !== "function") throw new TypeError("now must be a function.");
  const key = keyFrom(masterKey);
  let queue = Promise.resolve();

  function serial(operation) {
    const result = queue.then(operation);
    queue = result.catch(() => {});
    return result;
  }

  async function load() {
    try {
      const info = await lstat(filePath);
      if (info.isSymbolicLink() || !info.isFile()) throw new Error("Memory vault must be a regular, non-symlink file.");
      if ((info.mode & 0o077) !== 0) throw new Error("Memory vault permissions must be 0600.");
      return unseal(await readFile(filePath, "utf8"), key);
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  }

  async function save(records) {
    const directory = path.dirname(filePath);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `.memory-vault-${randomUUID()}.tmp`);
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
    } catch (error) {
      await unlink(temporary).catch(() => {});
      throw error;
    }
  }

  return Object.freeze({
    put({ scope, subjectId = null, key: memoryKey, value, evidence, status = "candidate",
      sourceType, sourceRef, expiresAt = null, sensitivity = "normal", approvedBy = null }) {
      return serial(async () => {
        validateScope(scope, subjectId);
        if (typeof memoryKey !== "string" || !memoryKey.trim() || memoryKey.length > 160) {
          throw new TypeError("Memory key must contain 1–160 characters.");
        }
        if (typeof value !== "string" || !value.trim() || Buffer.byteLength(value, "utf8") > MAX_VALUE_BYTES) {
          throw new TypeError("Memory value must contain 1–32768 UTF-8 bytes.");
        }
        if (!EVIDENCE.has(evidence) || !STATUSES.has(status)) throw new TypeError("Invalid evidence or status.");
        if (["inferred", "unverified"].includes(evidence) && status === "approved") {
          throw new Error("Inferred or unverified memories cannot be approved.");
        }
        if (typeof sourceType !== "string" || !sourceType.trim() ||
            typeof sourceRef !== "string" || !sourceRef.trim()) {
          throw new TypeError("Memory provenance is required.");
        }
        if (typeof sensitivity !== "string" || !["normal", "sensitive", "restricted"].includes(sensitivity)) {
          throw new TypeError("Invalid sensitivity classification.");
        }
        if (scope === "session" && (!Number.isSafeInteger(expiresAt) || expiresAt <= now())) {
          throw new TypeError("Session memory must expire in the future.");
        }
        if (scope !== "session" && expiresAt !== null) throw new TypeError("Expiry is only valid for session scope.");
        if (status === "approved" && (evidence !== "owner-confirmed" || typeof approvedBy !== "string" || !approvedBy.trim())) {
          throw new Error("Only owner-confirmed evidence with an approver can be approved.");
        }

        const records = await load();
        if (records.length >= MAX_RECORDS) throw new Error("Memory vault is full.");
        const existing = records.filter(item => item.scope === scope &&
          item.subjectId === subjectId && item.key === memoryKey && item.status !== "deleted");
        const version = existing.reduce((max, item) => Math.max(max, item.version), 0) + 1;
        const record = {
          id: randomUUID(), scope, subjectId, key: memoryKey, value, evidence, status,
          sourceType, sourceRef, createdAt: new Date(now()).toISOString(), expiresAt,
          sensitivity, approvedBy: status === "approved" ? approvedBy : null, version
        };
        validateRecord(record);
        records.push(record);
        await save(records);
        return { ...record };
      });
    },

    approve({ id, approvedBy }) {
      return serial(async () => {
        if (typeof approvedBy !== "string" || !approvedBy.trim()) throw new TypeError("Owner approver is required.");
        const records = await load();
        const record = records.find(item => item.id === id);
        if (!record || record.status !== "candidate" || record.evidence !== "owner-confirmed" ||\n            (record.scope === "session" && record.expiresAt <= now())) return null;
        for (const previous of records) {
          if (previous.id !== record.id && previous.scope === record.scope &&
              previous.subjectId === record.subjectId && previous.key === record.key &&
              previous.status === "approved") previous.status = "superseded";
        }
        record.status = "approved";
        record.approvedBy = approvedBy;
        await save(records);
        return { ...record };
      });
    },

    get({ scope, subjectId = null, includeNonApproved = false, includeSensitive = false } = {}) {
      return serial(async () => {
        if (!SCOPES.has(scope)) throw new TypeError("A valid memory scope is required.");
        validateScope(scope, subjectId);
        const current = now();
        const records = await load();
        return records.filter(item => item.scope === scope && item.subjectId === subjectId &&
          (includeNonApproved || item.status === "approved") &&
          (includeSensitive || item.sensitivity === "normal") &&
          item.status !== "deleted" && item.status !== "superseded" &&
          !(item.scope === "session" && item.expiresAt <= current))
          .map(item => ({ ...item }));
      });
    },

    history({ scope, subjectId = null } = {}) {
      return serial(async () => {
        if (!SCOPES.has(scope)) throw new TypeError("A valid memory scope is required.");
        validateScope(scope, subjectId);
        return (await load())
          .filter(item => item.scope === scope && item.subjectId === subjectId)
          .map(item => ({ ...item }));
      });
    },

    markDisputed({ id }) {
      return serial(async () => {
        const records = await load();
        const record = records.find(item => item.id === id && item.status === "approved");
        if (!record) return false;
        record.status = "disputed";
        await save(records);
        return true;
      });
    },

    delete({ id }) {
      return serial(async () => {
        const records = await load();
        const record = records.find(item => item.id === id && item.status !== "deleted");
        if (!record) return false;
        record.value = "";
        record.status = "deleted";
        record.sourceRef = "content-erased";
        await save(records);
        return true;
      });
    },

    async integrityCheck() {
      return serial(async () => ({ ok: true, records: (await load()).length }));
    }
  });
}

export function createMemoryMasterKey() {
  return randomBytes(KEY_BYTES).toString("base64url");
}
