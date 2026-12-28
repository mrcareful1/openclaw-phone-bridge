import {
  createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID
} from "node:crypto";
import {
  chmod, lstat, mkdir, open, readFile, rename, unlink
} from "node:fs/promises";
import path from "node:path";
import { syncDirectory, withFileLock } from "./file-lock.mjs";

const FORMAT = "openclaw-phone-bridge-pairing-v1";
const KEY_BYTES = 32;
const NONCE_BYTES = 12;

function deriveKey(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(value)) {
    throw new TypeError("Pairing master key must be a 32-byte base64url value.");
  }
  const master = Buffer.from(value, "base64url");
  if (master.length !== KEY_BYTES) throw new TypeError("Invalid pairing master key length.");
  return Buffer.from(hkdfSync("sha256", master, Buffer.from("openclaw-phone-bridge-v1"), Buffer.from("pairing-state-encryption"), KEY_BYTES));
}

function seal(state, key) {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(state), "utf8"), cipher.final()]);
  return JSON.stringify({
    format: FORMAT, nonce: nonce.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
    ciphertext: ciphertext.toString("base64url")
  }) + "\n";
}

function unseal(serialized, key) {
  let envelope;
  try { envelope = JSON.parse(serialized); } catch { throw new Error("Pairing vault is not valid JSON."); }
  if (envelope?.format !== FORMAT || typeof envelope.nonce !== "string" ||
      typeof envelope.tag !== "string" || typeof envelope.ciphertext !== "string") {
    throw new Error("Pairing vault envelope is invalid or unsupported.");
  }
  const nonce = Buffer.from(envelope.nonce, "base64url");
  const tag = Buffer.from(envelope.tag, "base64url");
  const ciphertext = Buffer.from(envelope.ciphertext, "base64url");
  if (nonce.length !== NONCE_BYTES || tag.length !== 16) throw new Error("Pairing vault metadata is invalid.");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch { throw new Error("Pairing vault authentication failed; refusing to load it."); }
}

function validateState(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      value.version !== 1 || !Array.isArray(value.pending) ||
      !Array.isArray(value.approved) || !Array.isArray(value.receipts)) {
    throw new Error("Pairing vault data is invalid.");
  }
  for (const item of [...value.pending, ...value.approved]) {
    if (!item || typeof item.requestId !== "string" || typeof item.name !== "string" ||
        typeof item.codeHash !== "string" || !Number.isSafeInteger(item.expiresAt) ||
        !Number.isSafeInteger(item.attempts)) throw new Error("Pairing vault contains an invalid challenge.");
  }
  for (const item of value.receipts) {
    if (!item || typeof item.requestId !== "string" || typeof item.deviceId !== "string" ||
        typeof item.name !== "string" || typeof item.credential !== "string" ||
        typeof item.codeHash !== "string" || !Number.isSafeInteger(item.expiresAt) ||
        !Number.isSafeInteger(item.recoveryExpiresAt) || item.recoveryExpiresAt < item.expiresAt ||
        !Number.isSafeInteger(item.attempts) || item.attempts < 0 ||
        !["registering", "pending", "revoking"].includes(item.status)) {
      throw new Error("Pairing vault contains an invalid claim receipt.");
    }
  }
  return value;
}

/** Encrypted, cross-process pairing state. Never log decrypted state or return receipts to owner APIs. */
export function createPairingStore({ filePath, masterKey }) {
  if (typeof filePath !== "string" || !path.isAbsolute(filePath)) {
    throw new TypeError("Pairing vault path must be absolute.");
  }
  const key = deriveKey(masterKey);
  let queue = Promise.resolve();

  async function locked(operation) {
    const result = queue.then(() => withFileLock(filePath, operation));
    queue = result.catch(() => {});
    return result;
  }

  async function load() {
    try {
      const info = await lstat(filePath);
      if (info.isSymbolicLink() || !info.isFile()) throw new Error("Pairing vault must be a regular, non-symlink file.");
      if ((info.mode & 0o077) !== 0) throw new Error("Pairing vault permissions are too broad; expected mode 0600.");
      return validateState(JSON.parse(unseal(await readFile(filePath, "utf8"), key)));
    } catch (error) {
      if (error.code === "ENOENT") return { version: 1, pending: [], approved: [], receipts: [] };
      throw error;
    }
  }

  async function save(state) {
    const directory = path.dirname(filePath);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await chmod(directory, 0o700);
    const tempPath = path.join(directory, `.pairing-vault-${randomUUID()}.tmp`);
    const handle = await open(tempPath, "wx", 0o600);
    try {
      await handle.writeFile(seal(state, key), "utf8");
      await handle.sync();
    } finally { await handle.close(); }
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
    read(reader) {
      if (typeof reader !== "function") throw new TypeError("Pairing reader callback is required.");
      return locked(async () => reader(await load()));
    },
    transact(mutator) {
      if (typeof mutator !== "function") throw new TypeError("Pairing transaction callback is required.");
      return locked(async () => {
        const state = await load();
        const result = await mutator(state);
        validateState(state);
        await save(state);
        return result;
      });
    }
  });
}
