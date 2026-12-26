import { isVerifiedAdapterDescriptor } from "./connector-adapter-attestation.mjs";

const HIGH_RISK = new Set(["consequential_write", "sensitive_irreversible"]);
const WRITE_RISK = new Set(["reversible_write", "consequential_write", "sensitive_irreversible"]);

function requireText(value, label, max = 256) {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new TypeError(`${label} must be a non-empty string of at most ${max} characters.`);
  }
}

/** Creates a pre-execution plan; never invokes providers or loads connector code. */
export function prepareConnectorExecution({
  authorization, manifest, actionId, accountId, adapter, idempotencyKey, timeoutMs = 10_000
}) {
  if (!authorization || authorization.allowed !== true || authorization.execution !== "not_started") {
    throw new Error("A successful, unexecuted connector authorization is required.");
  }
  requireText(accountId, "accountId");
  requireText(actionId, "actionId");
  requireText(idempotencyKey, "idempotencyKey", 512);
  if (!manifest || typeof manifest.id !== "string" || typeof manifest.version !== "string" ||
      !Array.isArray(manifest.actions)) throw new TypeError("A validated connector manifest is required.");
  if (authorization.connectorId !== manifest.id || authorization.connectorVersion !== manifest.version ||
      authorization.actionId !== actionId || authorization.accountId !== accountId) {
    throw new Error("Authorization does not match this connector, action, version, and account.");
  }
  const action = manifest.actions.find(item => item?.id === actionId);
  if (!action || authorization.risk !== action.risk) {
    throw new Error("Authorized action is absent or its risk classification changed.");
  }
  if (HIGH_RISK.has(action.risk) && authorization.approvalConsumed !== true) {
    throw new Error("A consumed one-time owner approval is required for this action.");
  }
  if (!isVerifiedAdapterDescriptor(adapter) || adapter.verified !== true || adapter.connectorId !== manifest.id ||
      adapter.connectorVersion !== manifest.version || !Array.isArray(adapter.supportedActions) ||
      !adapter.supportedActions.includes(actionId)) {
    throw new Error("A verified, version-matched adapter explicitly supporting this action is required.");
  }
  if (adapter.supportsIdempotency !== true) {
    throw new Error("Provider-side idempotency support is mandatory; refusing unsafe retries.");
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30_000) {
    throw new RangeError("Execution timeout must be between 100 ms and 30 seconds.");
  }
  const requiresReadBack = WRITE_RISK.has(action.risk);
  if (requiresReadBack && adapter.supportsReadBack !== true) {
    throw new Error("Write actions require provider read-back verification.");
  }
  return Object.freeze({
    permitted: true, connectorId: manifest.id, connectorVersion: manifest.version,
    actionId, accountId, risk: action.risk, idempotencyKey, timeoutMs, requiresReadBack,
    retryPolicy: "never_retry_without_same_provider_idempotency_key",
    timeoutOutcome: "unknown_requires_read_back_before_any_retry",
    execution: "not_started"
  });
}
