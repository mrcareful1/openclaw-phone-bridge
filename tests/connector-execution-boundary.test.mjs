import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { verifyAdapterAttestation } from "../src/connector-adapter-attestation.mjs";
import { prepareConnectorExecution } from "../src/connector-execution-boundary.mjs";

const manifest = { id: "mail-connector", version: "1.2.3", actions: [
  { id: "send-message", risk: "consequential_write" }, { id: "read-inbox", risk: "read" }
]};
const authorization = { allowed: true, execution: "not_started", connectorId: manifest.id,
  connectorVersion: manifest.version, actionId: "send-message", accountId: "account-1",
  risk: "consequential_write", approvalConsumed: true };
const now = 1_800_000_000_000;
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const trustedPublishers = new Map([["publisher-1", {
  publicKeyPem: publicKey.export({ type: "spki", format: "pem" }),
  connectorIds: [manifest.id]
}]]);
function sortedJson(value) {
  if (Array.isArray(value)) return `[${value.map(sortedJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(k =>
    `${JSON.stringify(k)}:${sortedJson(value[k])}`).join(",")}}`;
  return JSON.stringify(value);
}
function makeAdapter(overrides = {}) {
  const payload = {
    schemaVersion: "1.0", publisherId: "publisher-1", connectorId: manifest.id,
    connectorVersion: manifest.version, sourceCommit: "a".repeat(40),
    artifactSha256: "b".repeat(64), supportedActions: ["send-message", "read-inbox"],
    supportsIdempotency: true, supportsReadBack: true,
    issuedAt: now - 1000, expiresAt: now + 86_400_000, ...overrides
  };
  const signature = sign(null, Buffer.from(sortedJson(payload)), privateKey).toString("base64");
  return verifyAdapterAttestation({ attestation: { payload, signature }, trustedPublishers, now });
}
const adapter = makeAdapter();
const base = { authorization, manifest, actionId: "send-message", accountId: "account-1",
  adapter, idempotencyKey: "stable-request-key" };

test("prepares a write plan only with consumed approval and signed adapter capabilities", () => {
  const plan = prepareConnectorExecution(base);
  assert.equal(plan.permitted, true);
  assert.equal(plan.requiresReadBack, true);
  assert.equal(plan.execution, "not_started");
  assert.equal(plan.retryPolicy, "never_retry_without_same_provider_idempotency_key");
});
test("rejects missing, executed or mismatched authorization", () => {
  assert.throws(() => prepareConnectorExecution({ ...base, authorization: null }), /authorization/u);
  assert.throws(() => prepareConnectorExecution({ ...base, authorization: { ...authorization, execution: "completed" } }), /unexecuted/u);
  assert.throws(() => prepareConnectorExecution({ ...base, accountId: "other-account" }), /does not match/u);
});
test("rejects unconsumed approval for consequential actions", () => {
  assert.throws(() => prepareConnectorExecution({ ...base, authorization: { ...authorization, approvalConsumed: false } }), /consumed one-time/u);
});
test("rejects adapter descriptors not produced by signature verification", () => {
  assert.throws(() => prepareConnectorExecution({ ...base, adapter: { ...adapter } }), /verified/u);
});
test("rejects adapter versions or action declarations that do not match", () => {
  assert.throws(() => prepareConnectorExecution({ ...base, adapter: makeAdapter({ connectorVersion: "9.9.9" }) }), /verified/u);
  assert.throws(() => prepareConnectorExecution({ ...base, adapter: makeAdapter({ supportedActions: ["read-inbox"] }) }), /verified/u);
});
test("requires provider idempotency", () => {
  assert.throws(() => prepareConnectorExecution({ ...base, adapter: makeAdapter({ supportsIdempotency: false }) }), /idempotency/u);
});
test("requires read-back for all writes", () => {
  assert.throws(() => prepareConnectorExecution({ ...base, adapter: makeAdapter({ supportsReadBack: false }) }), /read-back/u);
});
test("validates bounded timeout and never claims execution", () => {
  assert.throws(() => prepareConnectorExecution({ ...base, timeoutMs: 0 }), /timeout/u);
  assert.throws(() => prepareConnectorExecution({ ...base, timeoutMs: 31_000 }), /timeout/u);
  assert.equal(prepareConnectorExecution(base).execution, "not_started");
});
test("read-only actions do not require write read-back", () => {
  const plan = prepareConnectorExecution({ ...base,
    authorization: { ...authorization, actionId: "read-inbox", risk: "read", approvalConsumed: false },
    actionId: "read-inbox",
    adapter: makeAdapter({ supportedActions: ["read-inbox"], supportsReadBack: false })
  });
  assert.equal(plan.requiresReadBack, false);
  assert.equal(plan.execution, "not_started");
});
