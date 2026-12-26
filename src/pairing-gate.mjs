import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const DEFAULT_TTL_MS = 5 * 60 * 1000;

function digest(value) {\n  return createHash("sha256").update(value).digest();\n}\n\nfunction token() {
  return randomBytes(32).toString("base64url");
}

/**
 * In-memory pairing gate. This is an approval policy primitive, not a replacement
 * for OpenClaw's native device pairing. A request is never approved automatically.
 */
export class PairingGate {
  #pending = new Map();
  #approved = new Map();
  #ttl;

  constructor({ ttlMs = DEFAULT_TTL_MS, now = () => Date.now() } = {}) {
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 1_000 || ttlMs > 30 * 60 * 1000) {
      throw new RangeError("ttlMs must be between 1000 and 1800000");
    }
    this.#ttl = ttlMs;
    this.now = now;
  }

  request({ deviceId, deviceName, publicKeyFingerprint }) {
    for (const [id, item] of this.#pending) {
      if (item.expiresAt <= this.now()) this.#pending.delete(id);
    }
    if (![deviceId, deviceName, publicKeyFingerprint].every(v => typeof v === "string" && v.trim())) {
      throw new TypeError("deviceId, deviceName, and publicKeyFingerprint are required");
    }
    if (this.#approved.has(deviceId)) return { status: "already_approved" };
    const challenge = token();
    const expiresAt = this.now() + this.#ttl;
    this.#pending.set(deviceId, {
      deviceId, deviceName, publicKeyFingerprint,
      challengeHash: digest(challenge), expiresAt
    });
    return { status: "pending_owner_approval", challenge, expiresAt };
  }

  approve({ deviceId, challenge, ownerConfirmed }) {
    if (ownerConfirmed !== true) return { status: "approval_required" };
    const item = this.#pending.get(deviceId);
    if (!item) return { status: "not_pending" };
    if (item.expiresAt <= this.now()) {
      this.#pending.delete(deviceId);
      return { status: "expired" };
    }
    if (typeof challenge !== "string") return { status: "invalid_challenge" };
    const candidate = digest(challenge);
    if (candidate.length !== item.challengeHash.length ||
        !timingSafeEqual(candidate, item.challengeHash)) {
      return { status: "invalid_challenge" };
    }
    this.#pending.delete(deviceId);
    this.#approved.set(deviceId, {
      deviceName: item.deviceName,
      publicKeyFingerprint: item.publicKeyFingerprint,
      approvedAt: this.now()
    });
    return { status: "approved", deviceId };
  }

  revoke(deviceId) {
    this.#pending.delete(deviceId);
    return { status: this.#approved.delete(deviceId) ? "revoked" : "not_approved" };
  }

  status(deviceId) {
    const pending = this.#pending.get(deviceId);
    if (pending && pending.expiresAt > this.now()) {
      return { status: "pending_owner_approval", expiresAt: pending.expiresAt };
    }
    if (pending) this.#pending.delete(deviceId);
    return this.#approved.has(deviceId) ? { status: "approved" } : { status: "unknown" };
  }
}
