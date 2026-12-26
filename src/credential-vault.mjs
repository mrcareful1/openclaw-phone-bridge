import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const FORMAT = "openclaw-credential-vault";
const VERSION = 1;
const MAX_BYTES = 4 * 1024 * 1024;
const queues = new Map();

function requireId(value, label) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:@-]{0,127}$/u.test(value)) {
    throw new TypeError(`${label} must be a bounded identifier.`);
  }
}
function assertKey(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new TypeError("A host-provided 32-byte vault key is required; the vault never creates or persists it.");
  }
}
function plainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}
function serializable(value) {
  const text = JSON.stringify(value);
  if (typeof text !== "string" || Buffer.byteLength(text) > MAX_BYTES) {
    throw new TypeError("Credential payload must be JSON data no larger than 4 MiB.");
  }
  return text;
}
function keyOf(connectorId, accountId) {
  return `${connectorId}\u0000${accountId}`;
}
async function exclusive(path, task) {
  const prior = queues.get(path) ?? Promise.resolve();
  let release;
  const gate = new Promise(resolveGate => { release = resolveGate; });
  const current = prior.then(() => gate);
  queues.set(path, current);
  await prior;
  try { return await task(); }
  finally {
    release();
    if (queues.get(path) === current) queues.delete(path);
  }
}
async function readEnvelope(path) {
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    if (error.code === "ELOOP") throw new Error("Credential vault path must not be a symbolic link.");
    throw error;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error("Credential vault must be a regular file.");
    if ((stat.mode & 0o077) !== 0) throw new Error("Credential vault permissions must be owner-only (0600).");
    if (stat.size > MAX_BYTES * 2) throw new Error("Credential vault file exceeds the size limit.");
    return JSON.parse(await handle.readFile("utf8"));
  } finally { await handle.close(); }
}
function decryptEnvelope(envelope, key) {
  if (!plainObject(envelope) || envelope.format !== FORMAT || envelope.version !== VERSION ||
      typeof envelope.iv !== "string" || typeof envelope.tag !== "string" || typeof envelope.ciphertext !== "string") {
    throw new Error("Credential vault envelope is invalid or unsupported.");
  }
  const iv = Buffer.from(envelope.iv, "base64");
  const tag = Buffer.from(envelope.tag, "base64");
  const ciphertext = Buffer.from(envelope.ciphertext, "base64");
  if (iv.length !== 12 || tag.length !== 16 || ciphertext.length > MAX_BYTES) {
    throw new Error("Credential vault envelope fields are invalid.");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const clear = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  try {
    const parsed = JSON.parse(clear.toString("utf8"));
    if (!Array.isArray(parsed.records)) throw new Error("Credential vault payload is invalid.");
    return parsed;
  } finally { clear.fill(0); }
}
function encryptPayload(payload, key) {
  const clear = Buffer.from(serializable(payload), "utf8");
  const iv = randomBytes(12);
  try {
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const ciphertext = Buffer.concat([cipher.update(clear), cipher.final()]);
    return JSON.stringify({
      format: FORMAT, version: VERSION, algorithm: "aes-256-gcm",
      iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"),
      ciphertext: ciphertext.toString("base64")
    }) + "\n";
  } finally { clear.fill(0); }
}
async function writeEnvelope(path, envelopeText) {
  const directory = dirname(path);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temp = `${path}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  let handle;
  try {
    handle = await open(temp, "wx", 0o600);
    await handle.writeFile(envelopeText, "utf8");
    await handle.sync();
    await handle.close();
    handle = null;
    await rename(temp, path);
    const dir = await open(directory, constants.O_RDONLY);
    try { await dir.sync(); } finally { await dir.close(); }
  } finally {
    if (handle) await handle.close().catch(() => {});
    await rm(temp, { force: true }).catch(() => {});
  }
}

/**
 * Encrypted local credential storage primitive.
 * keyProvider must return a host-managed 32-byte key from an OS keystore or
 * equivalent protected secret source. This module does not authenticate users,
 * obtain OAuth tokens, connect providers, or execute connector actions.
 */
export function createCredentialVault({ path, keyProvider, clock = () => Date.now() }) {
  if (typeof path !== "string" || !path.trim() || typeof keyProvider !== "function") {
    throw new TypeError("Vault path and host keyProvider are required.");
  }
  const filePath = resolve(path);
  async function withPayload(task) {
    return exclusive(filePath, async () => {
      const key = await keyProvider();
      assertKey(key);
      const envelope = await readEnvelope(filePath);
      const payload = envelope ? decryptEnvelope(envelope, key) : { records: [] };
      try { return await task(payload, key); }
      finally { /* caller-owned key buffer is never retained by the vault */ }
    });
  }
  async function persist(payload, key) {
    await writeEnvelope(filePath, encryptPayload(payload, key));
  }
  return Object.freeze({
    async put({ connectorId, accountId, credential }) {
      requireId(connectorId, "connectorId");
      requireId(accountId, "accountId");
      if (!plainObject(credential)) throw new TypeError("Credential must be a plain JSON object.");
      serializable(credential);
      return withPayload(async (payload, key) => {
        const id = keyOf(connectorId, accountId);
        const existing = payload.records.find(record => record.id === id);
        const now = clock();
        if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("Vault clock returned an invalid timestamp.");
        const record = { id, connectorId, accountId, credential, createdAt: existing?.createdAt ?? now, updatedAt: now };
        payload.records = payload.records.filter(item => item.id !== id);
        payload.records.push(record);
        await persist(payload, key);
        return Object.freeze({ connectorId, accountId, createdAt: record.createdAt, updatedAt: now });
      });
    },
    async get({ connectorId, accountId }) {
      requireId(connectorId, "connectorId");
      requireId(accountId, "accountId");
      return withPayload(async payload => {
        const record = payload.records.find(item => item.id === keyOf(connectorId, accountId));
        return record ? structuredClone(record.credential) : null;
      });
    },
    async revoke({ connectorId, accountId }) {
      requireId(connectorId, "connectorId");
      requireId(accountId, "accountId");
      return withPayload(async (payload, key) => {
        const before = payload.records.length;
        payload.records = payload.records.filter(item => item.id !== keyOf(connectorId, accountId));
        if (payload.records.length !== before) await persist(payload, key);
        return Object.freeze({ revoked: payload.records.length !== before });
      });
    },
    async listMetadata() {
      return withPayload(async payload => payload.records.map(({ connectorId, accountId, createdAt, updatedAt }) =>
        Object.freeze({ connectorId, accountId, createdAt, updatedAt })));
    }
  });
}
