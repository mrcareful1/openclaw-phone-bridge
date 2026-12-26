import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual
} from "node:crypto";

const MAX_SKEW_MS = 5 * 60 * 1000;
const NONCE_PATTERN = /^[A-Za-z0-9_-]{16,128}$/u;
const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/u;

export function createDeviceKey() {
  return randomBytes(32).toString("base64url");
}

function asBuffer(body = "") {
  if (Buffer.isBuffer(body)) return body;
  if (typeof body === "string") return Buffer.from(body, "utf8");
  throw new TypeError("Request body must be a string or Buffer.");
}

function validate({ key, method, path, timestamp, nonce }) {
  if (typeof key !== "string" || !KEY_PATTERN.test(key)) {
    throw new TypeError("Device key must be a 32-byte base64url value.");
  }
  if (typeof method !== "string" || !/^[A-Z]{3,10}$/u.test(method)) {
    throw new TypeError("HTTP method must be uppercase.");
  }
  if (typeof path !== "string" || !path.startsWith("/") || /[\r\n]/u.test(path)) {
    throw new TypeError("Request path must be an absolute path without line breaks.");
  }
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
    throw new TypeError("Timestamp must be Unix milliseconds.");
  }
  if (typeof nonce !== "string" || !NONCE_PATTERN.test(nonce)) {
    throw new TypeError("Nonce must be 16–128 URL-safe characters.");
  }
}

function canonical({ method, path, timestamp, nonce, body }) {
  const digest = createHash("sha256").update(asBuffer(body)).digest("hex");
  return [method, path, String(timestamp), nonce, digest].join("\n");
}

export function signRequest(input) {
  validate(input);
  return createHmac("sha256", Buffer.from(input.key, "base64url"))
    .update(canonical(input))
    .digest("base64url");
}

/**
 * Verifies a device-authenticated request.
 * seenNonces is a caller-owned Map<nonce, expiryMs>, shared across requests
 * for this device and retained for at least MAX_SKEW_MS.
 */
export function verifyRequest(input, { nowMs = Date.now(), seenNonces } = {}) {
  validate(input);
  if (!(seenNonces instanceof Map)) {
    throw new TypeError("A per-device nonce Map is required.");
  }
  if (!Number.isSafeInteger(nowMs)) {
    throw new TypeError("nowMs must be an integer Unix timestamp in milliseconds.");
  }
  if (Math.abs(nowMs - input.timestamp) > MAX_SKEW_MS) {
    return { ok: false, reason: "timestamp_outside_window" };
  }
  const expected = Buffer.from(signRequest(input), "base64url");
  const supplied = typeof input.signature === "string"
    ? Buffer.from(input.signature, "base64url")
    : Buffer.alloc(0);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return { ok: false, reason: "invalid_signature" };
  }

  for (const [nonce, expiry] of seenNonces) {
    if (expiry <= nowMs) seenNonces.delete(nonce);
  }
  if (seenNonces.has(input.nonce)) {
    return { ok: false, reason: "replayed_nonce" };
  }
  seenNonces.set(input.nonce, nowMs + MAX_SKEW_MS);
  return { ok: true };
}

export const REQUEST_AUTH_MAX_SKEW_MS = MAX_SKEW_MS;
