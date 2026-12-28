/**
 * Mr Careful core policy gate for OpenClaw integrations.
 *
 * This module is a decision primitive, not an authentication system. The host
 * MUST authenticate the owner, resolve scopes, and inject trusted verification
 * callbacks from its private identity/approval services. Never derive those
 * callbacks from request data or expose them to an untrusted caller.
 */
const LOW_RISK = new Set(["read", "search", "draft", "summarize"]);
const APPROVAL_REQUIRED = new Set([
  "send_message", "publish", "spend", "purchase", "delete",
  "production_change", "merge", "expose_public", "change_permissions",
  "revoke_device", "export_sensitive_data", "pair_device", "reject_pairing"
]);

const text = (value, max = 256) =>
  typeof value === "string" && value.length > 0 && value.length <= max;

const verifiedByHost = (verifier, value) => {
  if (typeof verifier !== "function") return false;
  try {
    return verifier(value) === true;
  } catch {
    return false;
  }
};

export function evaluateAction({
  ownerId,
  actorId,
  actorRole,
  action,
  target,
  scope,
  authorizedScopes,
  approval,
  verifyActor,
  verifyApproval,
  now = Date.now()
} = {}) {
  if (!text(ownerId) || !text(actorId) || !text(action, 80) || !text(target, 512)) {
    return Object.freeze({ allowed: false, reason: "invalid_identity_or_action" });
  }
  if (actorId !== ownerId &&
      (actorRole !== "trusted_agent" ||
       !verifiedByHost(verifyActor, { ownerId, actorId, actorRole }))) {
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

  // The host callback must authenticate the approval against its owner-only store.
  if (!approval || !verifiedByHost(verifyApproval, approval) ||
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
