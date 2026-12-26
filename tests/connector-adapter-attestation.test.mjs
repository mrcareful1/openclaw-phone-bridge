import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { isVerifiedAdapterDescriptor, verifyAdapterAttestation } from "../src/connector-adapter-attestation.mjs";

const now = 1_800_000_000_000;
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const trustedPublishers = new Map([["publisher-1", {
  publicKeyPem: publicKey.export({ type: "spki", format: "pem" }),
  connectorIds: ["mail-connector"]
}]]);
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(k =>
    `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  return JSON.stringify(value);
}
const payload = {
  schemaVersion: "1.0", publisherId: "publisher-1", connectorId: "mail-connector",
  connectorVersion: "1.2.3", sourceCommit: "a".repeat(40), artifactSha256: "b".repeat(64),
  supportedActions: ["read-inbox", "send-message"], supportsIdempotency: true,
  supportsReadBack: true, issuedAt: now - 1000, expiresAt: now + 86_400_000
};
function attestation(value = payload, key = privateKey) {
  return { payload: value, signature: sign(null, Buffer.from(canonical(value)), key).toString("base64") };
}

test("verifies a signed descriptor against the host's pinned publisher key", () => {
  const adapter = verifyAdapterAttestation({ attestation: attestation(), trustedPublishers, now });
  assert.equal(isVerifiedAdapterDescriptor(adapter), true);
  assert.equal(adapter.connectorId, "mail-connector");
  assert.equal(adapter.supportsIdempotency, true);
  assert.equal(isVerifiedAdapterDescriptor({ ...adapter }), false);
});

test("rejects payload tampering and an invalid signature", () => {
  const signed = attestation();
  const altered = { ...signed, payload: { ...signed.payload, supportsReadBack: false } };
  assert.throws(() => verifyAdapterAttestation({ attestation: altered, trustedPublishers, now }), /signature is invalid/u);
  assert.throws(() => verifyAdapterAttestation({
    attestation: { ...signed, signature: "AAAA" }, trustedPublishers, now
  }), /signature is invalid/u);
});

test("rejects unknown, revoked, or connector-unapproved publishers", () => {
  assert.throws(() => verifyAdapterAttestation({
    attestation: attestation({ ...payload, publisherId: "unknown" }), trustedPublishers, now
  }), /not trusted/u);
  const revoked = new Map([["publisher-1", { ...trustedPublishers.get("publisher-1"), revoked: true }]]);
  assert.throws(() => verifyAdapterAttestation({ attestation: attestation(), trustedPublishers: revoked, now }), /not trusted/u);
  const wrongScope = new Map([["publisher-1", { ...trustedPublishers.get("publisher-1"), connectorIds: ["other"] }]]);
  assert.throws(() => verifyAdapterAttestation({ attestation: attestation(), trustedPublishers: wrongScope, now }), /not trusted/u);
});

test("rejects expired, future-dated, and overlong attestations", () => {
  assert.throws(() => verifyAdapterAttestation({
    attestation: attestation({ ...payload, expiresAt: now - 1 }), trustedPublishers, now
  }), /validity window/u);
  assert.throws(() => verifyAdapterAttestation({
    attestation: attestation({ ...payload, issuedAt: now + 60_001 }), trustedPublishers, now
  }), /validity window/u);
  assert.throws(() => verifyAdapterAttestation({
    attestation: attestation({ ...payload, expiresAt: now + 31 * 86_400_000 }), trustedPublishers, now
  }), /validity window/u);
});

test("rejects duplicate or malformed action declarations and unknown fields", () => {
  assert.throws(() => verifyAdapterAttestation({
    attestation: attestation({ ...payload, supportedActions: ["read-inbox", "read-inbox"] }),
    trustedPublishers, now
  }), /unique/u);
  assert.throws(() => verifyAdapterAttestation({
    attestation: attestation({ ...payload, unexpected: true }), trustedPublishers, now
  }), /unexpected fields/u);
});
