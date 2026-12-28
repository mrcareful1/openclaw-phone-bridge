import { createHash, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { createDeviceKey } from "./request-auth.mjs";

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const REGISTRATION_RECOVERY_GRACE_MS = DEFAULT_TTL_MS;
const CODE_PATTERN = /^\d{8}$/u;

function hashCode(code) {
  return createHash("sha256").update(code, "utf8").digest("base64url");
}
function codeMatches(code, expectedHash) {
  if (typeof code !== "string" || !CODE_PATTERN.test(code) || typeof expectedHash !== "string") return false;
  const supplied = Buffer.from(hashCode(code), "base64url");
  const expected = Buffer.from(expectedHash, "base64url");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function ephemeralStore() {
  const state = { version: 1, pending: [], approved: [], receipts: [] };
  let queue = Promise.resolve();
  const run = operation => {
    const result = queue.then(operation);
    queue = result.catch(() => {});
    return result;
  };
  return {
    read(reader) { return run(() => reader(state)); },
    transact(mutator) { return run(() => mutator(state)); }
  };
}

/**
 * Host-integrated pairing coordinator.
 * approveOwner MUST be wired to a trusted, authenticated owner-only control
 * surface. Durable mode requires an encrypted pairingStore.
 */
export function createPairingManager({
  deviceStore, pairingStore = ephemeralStore(), approveOwner,
  now = Date.now, ttlMs = DEFAULT_TTL_MS
}) {
  if (!deviceStore || typeof deviceStore.addDevice !== "function") {
    throw new TypeError("A device store is required.");
  }
  if (!pairingStore || typeof pairingStore.read !== "function" ||
      typeof pairingStore.transact !== "function") {
    throw new TypeError("A durable pairing store is required.");
  }
  if (typeof approveOwner !== "function") throw new TypeError("A trusted owner-approval callback is required.");
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 30_000 || ttlMs > DEFAULT_TTL_MS) {
    throw new TypeError("Pairing TTL must be between 30 seconds and five minutes.");
  }

  async function cleanupExpired() {
    const current = now();
    const expiredReceipts = await pairingStore.transact(state => {
      const ids = [];
      for (const item of state.receipts) {
        const expiredPending = item.status === "pending" && item.expiresAt <= current;
        const expiredRegistration = item.status === "registering" && item.recoveryExpiresAt <= current;
        if (expiredPending || expiredRegistration || item.status === "revoking") {
          item.status = "revoking";
          ids.push(item.deviceId);
        }
      }
      return ids;
    });
    if (expiredReceipts.length && typeof deviceStore.revokeDevice !== "function") {
      throw new Error("Expired unconfirmed pairing claims require device revocation support.");
    }
    for (const deviceId of expiredReceipts) await deviceStore.revokeDevice(deviceId);
    await pairingStore.transact(state => {
      state.pending = state.pending.filter(item => item.expiresAt > current);
      state.approved = state.approved.filter(item => item.expiresAt > current);
      state.receipts = state.receipts.filter(item => !(expiredReceipts.includes(item.deviceId) && item.status === "revoking"));
    });
  }

  return Object.freeze({
    async requestPairing({ name }) {
      if (typeof name !== "string" || !name.trim() || name.length > 80) {
        throw new TypeError("Device name must contain 1–80 characters.");
      }
      await cleanupExpired();
      const requestId = randomUUID();
      const code = String(randomInt(0, 100_000_000)).padStart(8, "0");
      const createdAt = now();
      const expiresAt = createdAt + ttlMs;
      await pairingStore.transact(state => {
        if (state.pending.length + state.approved.length + state.receipts.length >= 20) throw new Error("Pairing queue is full; try again later.");
        state.pending.push({
          requestId, name: name.trim(), codeHash: hashCode(code),
          createdAt, expiresAt, attempts: 0
        });
      });
      return { requestId, pairingCode: code, expiresAt };
    },

    async listPending() {
      await cleanupExpired();
      return pairingStore.read(state => state.pending.map(({ requestId, name, createdAt, expiresAt, attempts }) => ({
        requestId, name, createdAt, expiresAt, attempts
      })));
    },

    async approvePairing({ requestId }) {
      await cleanupExpired();
      const item = await pairingStore.transact(state => {
        const index = state.pending.findIndex(entry => entry.requestId === requestId);
        if (index < 0) return null;
        return state.pending.splice(index, 1)[0];
      });
      if (!item) return { ok: false, reason: "request_missing_or_expired" };
      const approvedByOwner = await approveOwner({
        requestId, deviceName: item.name,
        createdAt: item.createdAt, expiresAt: item.expiresAt
      });
      if (approvedByOwner !== true || item.expiresAt <= now()) {
        return { ok: false, reason: approvedByOwner === true ? "request_missing_or_expired" : "owner_denied" };
      }
      await pairingStore.transact(state => {
        if (!state.approved.some(entry => entry.requestId === requestId) &&
            !state.receipts.some(entry => entry.requestId === requestId)) {
          state.approved.push({
            requestId, name: item.name, codeHash: item.codeHash,
            expiresAt: item.expiresAt, attempts: 0
          });
        }
      });
      return { ok: true, device: { name: item.name, status: "approved_pending_claim" } };
    },

    async claimCredential({ requestId, pairingCode }) {
      await cleanupExpired();
      const outcome = await pairingStore.transact(state => {
        const existing = state.receipts.find(item => item.requestId === requestId);
        if (existing) {
          if (existing.status === "revoking") return {};
          if (codeMatches(pairingCode, existing.codeHash)) return { receipt: existing };
          existing.attempts += 1;
          if (existing.attempts >= MAX_ATTEMPTS) {
            existing.status = "revoking";
            return { revokeDeviceId: existing.deviceId };
          }
          return {};
        }

        const item = state.approved.find(entry => entry.requestId === requestId);
        if (!item) return {};
        if (!codeMatches(pairingCode, item.codeHash)) {
          item.attempts += 1;
          if (item.attempts >= MAX_ATTEMPTS) {
            state.approved = state.approved.filter(entry => entry.requestId !== requestId);
          }
          return {};
        }
        state.approved = state.approved.filter(entry => entry.requestId !== requestId);
        const claim = {
          requestId, deviceId: requestId, name: item.name,
          credential: createDeviceKey(), codeHash: item.codeHash,
          expiresAt: item.expiresAt,
          recoveryExpiresAt: item.expiresAt + REGISTRATION_RECOVERY_GRACE_MS,
          attempts: 0, status: "registering"
        };
        state.receipts.push(claim);
        return { receipt: claim };
      });
      if (outcome.revokeDeviceId) {
        if (typeof deviceStore.revokeDevice !== "function") {
          throw new Error("Pairing lockout requires device revocation support.");
        }
        await deviceStore.revokeDevice(outcome.revokeDeviceId);
        await pairingStore.transact(state => {
          state.receipts = state.receipts.filter(item => item.deviceId !== outcome.revokeDeviceId);
        });
      }
      const receipt = outcome.receipt;
      if (!receipt) return { ok: false, reason: "approval_not_ready_or_code_invalid" };

      // The encrypted receipt is committed before device registration. Retrying
      // after a crash reuses the same device ID and credential.
      const device = await deviceStore.addDevice({
        id: receipt.deviceId, name: receipt.name, key: receipt.credential
      });
      const ready = await pairingStore.transact(state => {
        const current = state.receipts.find(item => item.deviceId === receipt.deviceId);
        if (!current) return false;
        if (current.status === "registering") {
          current.status = "pending";
          current.expiresAt = now() + ttlMs;
          current.recoveryExpiresAt = current.expiresAt;
          return true;
        }
        return current.status === "pending" && current.expiresAt > now();
      });
      if (!ready) {
        if (typeof deviceStore.revokeDevice === "function") await deviceStore.revokeDevice(receipt.deviceId);
        await pairingStore.transact(state => {
          state.receipts = state.receipts.filter(item => item.deviceId !== receipt.deviceId);
        });
        return { ok: false, reason: "approval_not_ready_or_code_invalid" };
      }
      return { ok: true, device, credential: receipt.credential };
    },

    async confirmClaim({ deviceId }) {
      if (typeof deviceId !== "string" || !deviceId) return { ok: false };
      await cleanupExpired();
      const confirmed = await pairingStore.transact(state => {
        const item = state.receipts.find(entry => entry.deviceId === deviceId);
        if (!item || item.status !== "pending") return false;
        if (item.expiresAt <= now()) {
          item.status = "revoking";
          return false;
        }
        state.receipts = state.receipts.filter(entry => entry.deviceId !== deviceId);
        return true;
      });
      if (!confirmed) await cleanupExpired();
      return { ok: true, confirmed };
    },

    async rejectPairing({ requestId }) {
      await cleanupExpired();
      return pairingStore.transact(state => {
        const before = state.pending.length;
        state.pending = state.pending.filter(item => item.requestId !== requestId);
        return state.pending.length !== before;
      });
    },

    async clearPending() {
      return pairingStore.transact(state => {
        const count = state.pending.length;
        state.pending = [];
        state.approved = [];
        return count;
      });
    }
  });
}

export const PAIRING_DEFAULT_TTL_MS = DEFAULT_TTL_MS;
export const PAIRING_MAX_ATTEMPTS = MAX_ATTEMPTS;
export const PAIRING_RECOVERY_GRACE_MS = REGISTRATION_RECOVERY_GRACE_MS;
