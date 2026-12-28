import { createHash, randomInt, randomUUID } from "node:crypto";
import { createDeviceKey } from "./request-auth.mjs";

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const CODE_PATTERN = /^\d{8}$/u;

function hashCode(code) {
  return createHash("sha256").update(code, "utf8").digest("hex");
}

/**
 * Host-integrated pairing coordinator.
 * approveOwner MUST be wired to a trusted, authenticated owner-only control
 * surface. It must not be an HTTP handler exposed to the requesting device.
 */
export function createPairingManager({
  deviceStore,
  approveOwner,
  now = Date.now,
  ttlMs = DEFAULT_TTL_MS
}) {
  if (!deviceStore || typeof deviceStore.addDevice !== "function") {
    throw new TypeError("A device store is required.");
  }
  if (typeof approveOwner !== "function") {
    throw new TypeError("A trusted owner-approval callback is required.");
  }
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 30_000 || ttlMs > DEFAULT_TTL_MS) {
    throw new TypeError("Pairing TTL must be between 30 seconds and five minutes.");
  }

  const pending = new Map();
  const approved = new Map();

  function expire() {
    const current = now();
    for (const [id, item] of pending) {
      if (item.expiresAt <= current) pending.delete(id);
    }
    for (const [id, item] of approved) {
      if (item.expiresAt <= current) {
        item.credential = "";
        approved.delete(id);
      }
    }
  }

  return Object.freeze({
    requestPairing({ name }) {
      if (typeof name !== "string" || !name.trim() || name.length > 80) {
        throw new TypeError("Device name must contain 1–80 characters.");
      }
      expire();
      if (pending.size >= 20) {
        throw new Error("Pairing queue is full; try again later.");
      }
      const requestId = randomUUID();
      const code = String(randomInt(0, 100_000_000)).padStart(8, "0");
      const createdAt = now();
      const expiresAt = createdAt + ttlMs;
      pending.set(requestId, {
        requestId,
        name: name.trim(),
        codeHash: hashCode(code),
        createdAt,
        expiresAt,
        attempts: 0
      });
      return { requestId, pairingCode: code, expiresAt };
    },

    listPending() {
      expire();
      return [...pending.values()].map(({ requestId, name, createdAt, expiresAt, attempts }) => ({
        requestId, name, createdAt, expiresAt, attempts
      }));
    },

    async approvePairing({ requestId }) {
      expire();
      const item = pending.get(requestId);
      if (!item) return { ok: false, reason: "request_missing_or_expired" };

      // Only the authenticated owner control surface can call this method.
      pending.delete(requestId);
      const approvedByOwner = await approveOwner({
        requestId,
        deviceName: item.name,
        createdAt: item.createdAt,
        expiresAt: item.expiresAt
      });
      if (approvedByOwner !== true) {
        return { ok: false, reason: "owner_denied" };
      }

      const key = createDeviceKey();
      try {
        const device = await deviceStore.addDevice({ name: item.name, key });
        approved.set(requestId, {
          codeHash: item.codeHash,
          name: item.name,
          expiresAt: item.expiresAt,
          attempts: 0
        });
        return { ok: true, device: { name: item.name, status: "approved_pending_claim" } };
      } catch (error) {
        key.fill?.(0);
        throw error;
      }
    },

    async claimCredential({ requestId, pairingCode }) {
      expire();
      const item = approved.get(requestId);
      if (!item) return { ok: false, reason: "approval_not_ready_or_code_invalid" };
      if (typeof pairingCode !== "string" || !CODE_PATTERN.test(pairingCode) ||
          hashCode(pairingCode) !== item.codeHash) {
        item.attempts += 1;
        if (item.attempts >= MAX_ATTEMPTS) approved.delete(requestId);
        return { ok: false, reason: "approval_not_ready_or_code_invalid" };
      }
      // Consume approval before the asynchronous write: concurrent claims can
      // never register more than one device. A restart before claim creates no
      // orphan device credential because registration happens only here.
      approved.delete(requestId);
      const credential = createDeviceKey();
      try {
        const device = await deviceStore.addDevice({ name: item.name, key: credential });
        return { ok: true, device, credential };
      } catch (error) {
        throw error;
      }
    },

    rejectPairing({ requestId }) {
      return pending.delete(requestId);
    },

    clearPending() {
      const count = pending.size;
      pending.clear();
      
      approved.clear();
      return count;
    }
  });
}

export const PAIRING_DEFAULT_TTL_MS = DEFAULT_TTL_MS;
export const PAIRING_MAX_ATTEMPTS = MAX_ATTEMPTS;
