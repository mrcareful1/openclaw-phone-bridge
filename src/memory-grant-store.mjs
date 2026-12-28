import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { syncDirectory, withFileLock } from "./file-lock.mjs";

const FORMAT = "openclaw-phone-bridge-memory-grants-v1";
const KEY_BYTES = 32;
const validText = (value, max = 128) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const validScope = scope => Boolean(scope && validText(scope.ownerId) &&
  ["person", "project", "business", "owner"].includes(scope.subjectType) &&
  validText(scope.subjectId) && validText(scope.namespace));

function decodeKey(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(value) || Buffer.from(value, "base64url").length !== KEY_BYTES) {
    throw new TypeError("Memory-grant key must be a 32-byte base64url value.");
  }
  return Buffer.from(value, "base64url");
}
function seal(records, key) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(records), "utf8"), cipher.final()]);
  return JSON.stringify({ format: FORMAT, nonce: nonce.toString("base64url"), tag: cipher.getAuthTag().toString("base64url"), ciphertext: ciphertext.toString("base64url") }) + "\n";
}
function validGrant(r) {
  return Boolean(r && validText(r.deviceId) && validScope(r.scope) &&
    typeof r.allowModelContext === "boolean" && validText(r.createdAt, 64));
}
function validAuditEvent(event) {
  return Boolean(event && validText(event.eventId, 64) &&
    ["grant", "revoke"].includes(event.action) && validText(event.deviceId) &&
    validScope(event.scope) && typeof event.allowModelContext === "boolean" &&
    validText(event.createdAt, 64));
}
function unseal(raw, key) {
  let envelope;
  try { envelope = JSON.parse(raw); } catch { throw new Error("Memory-grant vault is not valid JSON."); }
  if (envelope?.format !== FORMAT || typeof envelope.nonce !== "string" || typeof envelope.tag !== "string" || typeof envelope.ciphertext !== "string") {
    throw new Error("Memory-grant vault envelope is invalid.");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.nonce, "base64url"));
    decipher.setAuthTag(Buffer.from(envelope.tag, "base64url"));
    const payload = JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, "base64url")), decipher.final()]).toString("utf8"));
    // Accept the original encrypted array format and migrate it on the next write.
    const state = Array.isArray(payload) ? { grants: payload.map(r => ({ ...r, allowModelContext: r?.allowModelContext === true })), audit: [] } : payload;
    if (!state || !Array.isArray(state.grants) || !Array.isArray(state.audit) ||
        state.grants.some(r => !validGrant(r)) || state.audit.some(event => !validAuditEvent(event))) {
      throw new Error("Memory-grant records are invalid.");
    }
    return state;
  } catch (error) {
    if (error.message === "Memory-grant records are invalid.") throw error;
    throw new Error("Memory-grant vault authentication failed; refusing to load it.");
  }
}

/** Encrypted, cross-process, owner-managed exact-scope device memory grants. */
export function createMemoryGrantStore({ filePath, masterKey } = {}) {
  if (typeof filePath !== "string" || !path.isAbsolute(filePath)) throw new TypeError("Memory-grant vault path must be absolute.");
  const key = decodeKey(masterKey);
  async function load() {
    try {
      const info = await lstat(filePath);
      if (info.isSymbolicLink() || !info.isFile()) throw new Error("Memory-grant vault must be a regular, non-symlink file.");
      if ((info.mode & 0o077) !== 0) throw new Error("Memory-grant vault permissions are too broad; expected mode 0600.");
      return unseal(await readFile(filePath, "utf8"), key);
    } catch (error) {
      if (error.code === "ENOENT") return { grants: [], audit: [] };
      throw error;
    }
  }
  async function save(records) {
    const directory = path.dirname(filePath);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await chmod(directory, 0o700);
    const temp = path.join(directory, ".memory-grants-" + randomUUID() + ".tmp");
    const handle = await open(temp, "wx", 0o600);
    try { await handle.writeFile(seal(records, key), "utf8"); await handle.sync(); }
    finally { await handle.close(); }
    try { await rename(temp, filePath); await chmod(filePath, 0o600); await syncDirectory(directory); }
    catch (error) { await unlink(temp).catch(() => {}); throw error; }
  }
  return Object.freeze({
    grantScope({ deviceId, scope, allowModelContext = false } = {}) {
      return withFileLock(filePath, async () => {
        if (!validText(deviceId) || !validScope(scope) || typeof allowModelContext !== "boolean") throw new TypeError("An exact device ID, memory scope, and boolean context permission are required.");
        const state = await load();
        const grant = { deviceId, scope: { ...scope }, allowModelContext, createdAt: new Date().toISOString() };
        const index = state.grants.findIndex(r => r.deviceId === deviceId);
        if (index < 0) state.grants.push(grant); else state.grants[index] = grant;
        if (state.audit.length >= 50_000) throw new Error("Memory-grant audit is full; refusing an unaudited permission change.");
        state.audit.push({ eventId: randomUUID(), action: "grant", deviceId, scope: { ...scope }, allowModelContext, createdAt: grant.createdAt });
        await save(state);
        return { deviceId, scope: { ...scope }, allowModelContext, createdAt: grant.createdAt };
      });
    },
    revokeScope({ deviceId } = {}) {
      return withFileLock(filePath, async () => {
        if (!validText(deviceId)) throw new TypeError("A device ID is required.");
        const state = await load();
        const existing = state.grants.find(r => r.deviceId === deviceId);
        if (!existing) return false;
        if (state.audit.length >= 50_000) throw new Error("Memory-grant audit is full; refusing an unaudited permission change.");
        state.grants = state.grants.filter(r => r.deviceId !== deviceId);
        state.audit.push({
          eventId: randomUUID(), action: "revoke", deviceId,
          scope: { ...existing.scope }, allowModelContext: existing.allowModelContext,
          createdAt: new Date().toISOString()
        });
        await save(state);
        return true;
      });
    },
    getScopeForDevice({ deviceId } = {}) {
      return withFileLock(filePath, async () => {
        if (!validText(deviceId)) return null;
        const grant = (await load()).grants.find(r => r.deviceId === deviceId);
        return grant ? { ...grant.scope } : null;
      });
    },
    getModelContextScopeForDevice({ deviceId } = {}) {
      return withFileLock(filePath, async () => {
        if (!validText(deviceId)) return null;
        const grant = (await load()).grants.find(r => r.deviceId === deviceId && r.allowModelContext === true);
        return grant ? { ...grant.scope } : null;
      });
    },
    listGrants() {
      return withFileLock(filePath, async () => (await load()).grants.map(r => ({
        deviceId: r.deviceId, scope: { ...r.scope }, allowModelContext: r.allowModelContext, createdAt: r.createdAt
      })));
    },
    listAudit() {
      return withFileLock(filePath, async () => (await load()).audit.map(event => ({
        ...event, scope: { ...event.scope }
      })));
    }
  });
}

export function createMemoryGrantStoreMasterKey() {
  return randomBytes(KEY_BYTES).toString("base64url");
}
