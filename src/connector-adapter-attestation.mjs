import { createHash, verify as verifySignature } from "node:crypto";

const verifiedAdapters = new WeakSet();
const MAX_VALIDITY_MS = 30 * 24 * 60 * 60 * 1000;
const PAYLOAD_KEYS = [
  "schemaVersion", "publisherId", "connectorId", "connectorVersion", "sourceCommit",
  "artifactSha256", "supportedActions", "supportsIdempotency", "supportsReadBack",
  "issuedAt", "expiresAt"
];

function isPlainObject(value) {
  return value !== null && typeof value === "object" &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}
function canonical(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isPlainObject(value)) return `{${Object.keys(value).sort().map(key =>
    `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  throw new TypeError("Attestation payload must contain only JSON-compatible values.");
}
function requireText(value, label, max = 256) {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new TypeError(`${label} must be a non-empty string of at most ${max} characters.`);
  }
}

/**
 * Verifies a publisher-signed adapter descriptor against an independently
 * configured host trust registry. No source download or code execution occurs.
 */
export function verifyAdapterAttestation({ attestation, trustedPublishers, now = Date.now() }) {
  if (!isPlainObject(attestation) || !isPlainObject(attestation.payload) ||
      !(trustedPublishers instanceof Map)) {
    throw new TypeError("A signed adapter attestation and host trust registry are required.");
  }
  const payload = attestation.payload;
  const keys = Object.keys(payload).sort();
  if (keys.length !== PAYLOAD_KEYS.length ||
      keys.some((key, index) => key !== [...PAYLOAD_KEYS].sort()[index])) {
    throw new TypeError("Adapter attestation payload has missing or unexpected fields.");
  }
  if (payload.schemaVersion !== "1.0") throw new Error("Unsupported adapter attestation schema.");
  for (const [value, label] of [
    [payload.publisherId, "publisherId"], [payload.connectorId, "connectorId"],
    [payload.connectorVersion, "connectorVersion"]
  ]) requireText(value, label);
  if (!/^[a-f0-9]{40}$/u.test(payload.sourceCommit) ||
      !/^[a-f0-9]{64}$/u.test(payload.artifactSha256)) {
    throw new TypeError("Adapter source commit or artifact SHA-256 digest is invalid.");
  }
  if (!Array.isArray(payload.supportedActions) || payload.supportedActions.length < 1 ||
      payload.supportedActions.length > 100 ||
      payload.supportedActions.some(action => typeof action !== "string" ||
        !/^[a-z0-9][a-z0-9._-]{0,62}$/u.test(action)) ||
      new Set(payload.supportedActions).size !== payload.supportedActions.length) {
    throw new TypeError("Adapter supportedActions must be a unique, bounded action list.");
  }
  if (typeof payload.supportsIdempotency !== "boolean" ||
      typeof payload.supportsReadBack !== "boolean") {
    throw new TypeError("Adapter capability declarations must be explicit booleans.");
  }
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(payload.issuedAt) ||
      !Number.isSafeInteger(payload.expiresAt) || payload.issuedAt > now + 60_000 ||
      payload.expiresAt <= now || payload.expiresAt <= payload.issuedAt ||
      payload.expiresAt - payload.issuedAt > MAX_VALIDITY_MS) {
    throw new Error("Adapter attestation is expired or has an invalid validity window.");
  }

  const publisher = trustedPublishers.get(payload.publisherId);
  if (!publisher || publisher.revoked === true ||
      typeof publisher.publicKeyPem !== "string" ||
      !Array.isArray(publisher.connectorIds) ||
      !publisher.connectorIds.includes(payload.connectorId)) {
    throw new Error("Adapter publisher is not trusted for this connector.");
  }
  if (typeof attestation.signature !== "string" ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(attestation.signature)) {
    throw new TypeError("Adapter signature must be canonical base64.");
  }
  const signature = Buffer.from(attestation.signature, "base64");
  if (signature.toString("base64") !== attestation.signature ||
      !verifySignature(null, Buffer.from(canonical(payload)), publisher.publicKeyPem, signature)) {
    throw new Error("Adapter publisher signature is invalid.");
  }

  const descriptor = Object.freeze({
    verified: true,
    publisherId: payload.publisherId,
    connectorId: payload.connectorId,
    connectorVersion: payload.connectorVersion,
    sourceCommit: payload.sourceCommit,
    artifactSha256: payload.artifactSha256,
    supportedActions: Object.freeze([...payload.supportedActions]),
    supportsIdempotency: payload.supportsIdempotency,
    supportsReadBack: payload.supportsReadBack,
    attestationDigest: createHash("sha256").update(canonical(payload)).digest("hex"),
    expiresAt: payload.expiresAt
  });
  verifiedAdapters.add(descriptor);
  return descriptor;
}

/** True only for the exact in-memory descriptor returned by verification. */
export function isVerifiedAdapterDescriptor(value) {
  return Boolean(value && typeof value === "object" && verifiedAdapters.has(value));
}
