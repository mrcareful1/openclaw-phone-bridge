/**
 * Mr Careful core policy gate for OpenClaw integrations.
 *
 * This module is a decision primitive, not an authentication system. The host
 * MUST authenticate actorId, resolve scope permissions, and verify approval
 * records from a trusted owner-only store before calling evaluateAction().
 */
const LOW_RISK = new Set(["read", "search", "draft", "summarize"]);
const APPROVAL_REQUIRED = new Set([
  "send_message", "publish", "spend", "purchase", "delete",
  "production_change", "merge", "expose_public", "change_permissions",
  "revoke_device", "export_sensitive_data"
]);

const text = (value, max = 256) =>
  typeof value === "string" && value.length > 0 && value.length <= max;

export function evaluateAction({
  ownerId,
  actorId,
  actorRole,
  action,
  target,
  scope,
  authorizedScopes,
  approval,
  now = Date.now()
} = {}) {
  if (!text(ownerId) || !text(actorId) || !text(action, 80) || !text(target, 512)) {
    return Object.freeze({ allowed: false, reason: "invalid_identity_or_action" });
  }
  if (actorId !== ownerId && actorRole !== "trusted_agent") {
    return Object.freeze({ allowed: false, reason: "untrusted_actor" });
  }
  if (!text(scope, 256) || !Array.isArray(authorizedScopes) ||
      !authorizedScopes.includes(scope)) {
    return Object.freeze({ allowed: false, reason: "scope_not_authorized" });
  }
  if (LOW_RISK.has(action)) {
    return Object.freeze({ allowed: true, reason: "scoped_low_risk_action" });
  }
  if (!APPROVAL_REQUIRED.has(action)) {
    return Object.freeze({ allowed: false, reason: "unknown_action_denied" });
  }

  // Approval must already have been authenticated and verified by the host.
  if (!approval || approval.verified !== true ||
      approval.ownerId !== ownerId || approval.action !== action ||
      approval.target !== target || !Number.isSafeInteger(approval.expiresAt) ||
      approval.expiresAt <= now || !text(approval.approvalId, 256)) {
    return Object.freeze({ allowed: false, reason: "verified_owner_approval_required" });
  }
  return Object.freeze({
    allowed: true,
    reason: "verified_owner_approval",
    approvalId: approval.approvalId
  });
}

export function canAccessScope({ requestedScope, authorizedScopes } = {}) {
  return text(requestedScope, 256) && Array.isArray(authorizedScopes) &&
    authorizedScopes.includes(requestedScope);
}

export const CORE_POLICY_ACTIONS = Object.freeze({
  lowRisk: Object.freeze([...LOW_RISK]),
  approvalRequired: Object.freeze([...APPROVAL_REQUIRED])
});
