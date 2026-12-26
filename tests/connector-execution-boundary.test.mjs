import test from "node:test";
import assert from "node:assert/strict";
import { prepareConnectorExecution } from "../src/connector-execution-boundary.mjs";

const manifest = { id: "mail-connector", version: "1.2.3", actions: [
  { id: "send-message", risk: "consequential_write" }, { id: "read-inbox", risk: "read" }
]};
const adapter = { verified: true, connectorId: manifest.id, connectorVersion: manifest.version,
  supportedActions: ["send-message", "read-inbox"], supportsIdempotency: true, supportsReadBack: true };
const authorization = { allowed: true, execution: "not_started", connectorId: manifest.id,
  connectorVersion: manifest.version, actionId: "send-message", accountId: "account-1",
  risk: "consequential_write", approvalConsumed: true };
const base = { authorization, manifest, actionId: "send-message", accountId: "account-1",
  adapter, idempotencyKey: "stable-request-key" };

test("prepares a write plan only with consumed approval, idempotency and read-back", () => {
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
test("rejects unverified, wrong-version or action-incompatible adapters", () => {
  assert.throws(() => prepareConnectorExecution({ ...base, adapter: { ...adapter, verified: false } }), /verified/u);
  assert.throws(() => prepareConnectorExecution({ ...base, adapter: { ...adapter, connectorVersion: "9.9.9" } }), /verified/u);
  assert.throws(() => prepareConnectorExecution({ ...base, adapter: { ...adapter, supportedActions: ["read-inbox"] } }), /verified/u);
});
test("requires provider idempotency", () => {
  assert.throws(() => prepareConnectorExecution({ ...base, adapter: { ...adapter, supportsIdempotency: false } }), /idempotency/u);
});
test("requires read-back for all writes", () => {
  assert.throws(() => prepareConnectorExecution({ ...base, adapter: { ...adapter, supportsReadBack: false } }), /read-back/u);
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
    adapter: { ...adapter, supportedActions: ["read-inbox"], supportsReadBack: false }
  });
  assert.equal(plan.requiresReadBack, false);
  assert.equal(plan.execution, "not_started");
});
