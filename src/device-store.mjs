import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID
} from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  open,
  readFile,
  rename,
  unlink
} from "node:fs/promises";
import path from "node:path";
import { syncDirectory, withFileLock } from "./file-lock.mjs";

const FORMAT = "openclaw-phone-bridge-device-v1";
const KEY_BYTES = 32;
const NONCE_BYTES = 12;

function decodeMasterKey(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(value)) {
    throw new TypeError("Master key must be a 32-byte base64url value.");
  }
  const key = Buffer.from(value, "base64url");
  if (key.length !== KEY_BYTES) throw new TypeError("Invalid master key length.");
  return key;
}

function encrypt(plain, key) {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return JSON.stringify({
    format: FORMAT,
    nonce: nonce.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
    ciphertext: ciphertext.toString("base64url")
  }) + "\n";
}

function decrypt(serialized, key) {
  let envelope;
  try { envelope = JSON.parse(serialized); } catch {
    throw new Error("Device vault is not valid JSON.");
  }
  if (envelope?.format !== FORMAT ||
      typeof envelope.nonce !== "string" ||
      typeof envelope.tag !== "string" ||
      typeof envelope.ciphertext !== "string") {
    throw new Error("Device vault envelope is invalid or unsupported.");
  }
  const nonce = Buffer.from(envelope.nonce, "base64url");
  const tag = Buffer.from(envelope.tag, "base64url");
  const ciphertext = Buffer.from(envelope.ciphertext, "base64url");
  if (nonce.length !== NONCE_BYTES || tag.length !== 16) {
    throw new Error("Device vault cryptographic metadata is invalid.");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("Device vault authentication failed; refusing to load it.");
  }
}

function parseRecords(serialized) {
  let records;
  try { records = JSON.parse(serialized); } catch {
    throw new Error("Decrypted device vault data is invalid.");
  }
  if (!Array.isArray(records)) throw new Error("Device vault records must be an array.");
  for (const record of records) {
    if (!record || typeof record.id !== "string" ||
        typeof record.name !== "string" ||
        typeof record.key !== "string" ||
        typeof record.createdAt !== "string" ||
        !["active", "revoked"].includes(record.status)) {
      throw new Error("Device vault contains an invalid record.");
    }
  }
  return records;
}

/**
 * Encrypted, cross-process device-key registry.
 * Pairing code must call addDevice only after owner approval and successful one-time code claim.
 * Keep the master key outside this file (e.g. a protected environment secret).
 */
export function createDeviceStore({ filePath, masterKey }) {
  if (typeof filePath !== "string" || !path.isAbsolute(filePath)) {
    throw new TypeError("Device vault path must be absolute.");
  }
  const encryptionKey = decodeMasterKey(masterKey);
  let queue = Promise.resolve();

  async function withLock(operation) {
    const result = queue.then(() => withFileLock(filePath, operation));
    queue = result.catch(() => {});
    return result;
  }

  async function load() {
    try {
      const info = await lstat(filePath);
      if (info.isSymbolicLink() || !info.isFile()) {
        throw new Error("Device vault must be a regular, non-symlink file.");
      }
      if ((info.mode & 0o077) !== 0) {
        throw new Error("Device vault permissions are too broad; expected mode 0600.");
      }
      return parseRecords(decrypt(await readFile(filePath, "utf8"), encryptionKey));
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  }

  async function save(records) {
    const directory = path.dirname(filePath);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await chmod(directory, 0o700);
    const tempPath = path.join(directory, `.device-vault-${randomUUID()}.tmp`);
    const handle = await open(tempPath, "wx", 0o600);
    try {
      await handle.writeFile(encrypt(JSON.stringify(records), encryptionKey), "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await rename(tempPath, filePath);
      await chmod(filePath, 0o600);
      await syncDirectory(directory);
    } catch (error) {
      await unlink(tempPath).catch(() => {});
      throw error;
    }
  }

  return Object.freeze({
    addDevice({ id = randomUUID(), name, key }) {
      return withLock(async () => {
        if (typeof id !== "string" || !/^[0-9a-f-]{36}$/iu.test(id)) {
          throw new TypeError("Device ID must be a UUID.");
        }
        if (typeof name !== "string" || !name.trim() || name.length > 80) {
          throw new TypeError("Device name must contain 1–80 characters.");
        }
        if (typeof key !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(key) ||
            Buffer.from(key, "base64url").length !== KEY_BYTES) {
          throw new TypeError("Device key must be a 32-byte base64url value.");
        }
        const records = await load();
        const existing = records.find(record => record.id === id);
        if (existing) {
          if (existing.status === "active" && existing.name === name.trim() && existing.key === key) {
            return { id, name: existing.name, status: "active" };
          }
          throw new Error("Device ID already exists with conflicting or revoked credentials.");
        }
        records.push({
          id, name: name.trim(), key, status: "active",
          createdAt: new Date().toISOString()
        });
        await save(records);
        return { id, name: name.trim(), status: "active" };
      });
    },

    getDevice(id) {
      return withLock(async () => {
        const record = (await load()).find(item => item.id === id);
        if (!record || record.status !== "active") return null;
        return { id: record.id, name: record.name, key: record.key, status: record.status };
      });
    },

    listDevices() {
      return withLock(async () => (await load()).map(({ id, name, status, createdAt }) => ({
        id, name, status, createdAt
      })));
    },

    revokeDevice(id) {
      return withLock(async () => {
        const records = await load();
        const record = records.find(item => item.id === id);
        if (!record || record.status !== "active") return false;
        record.status = "revoked";
        record.key = randomBytes(KEY_BYTES).toString("base64url");
        await save(records);
        return true;
      });
    }
  });
}

export function createDeviceStoreMasterKey() {
  return randomBytes(KEY_BYTES).toString("base64url");
}
