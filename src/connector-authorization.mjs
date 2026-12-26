import { evaluateConnectorAction } from "./connector-policy.mjs";

const APPROVAL_RISKS = new Set(["consequential_write", "sensitive_irreversible"]);

function requireText(value, label) {
  if (typeof value !== "string" || !value.trim() || value.length > 256) {
    throw new TypeError(`${label} must be a non-empty string of at most 256 characters.`);
  }
}

/**
 * Applies connector policy and consumes a journaled, exact-action approval.
 * The returned decision is still not execution. Owner/account identity must
 * already have been authenticated by the caller.
 */
export async function authorizeConnectorAction({
  manifest,
  actionId,
  input,
  grantedScopes,
  accountId,
  verifiedOwnerId,
  approvalId,
  approvalJournal
}) {
  // Validate all manifest, action, scope, account and input constraints before
  // consuming an approval, so invalid requests do not burn a valid approval.
  const decision = evaluateConnectorAction({
    manifest,
    actionId,
    input,
    grantedScopes,
    accountId,
    ownerApproval: true
  });

  const requiresApproval = APPROVAL_RISKS.has(decision.risk);
  if (!requiresApproval) {
    return Object.freeze({ ...decision, approvalConsumed: false });
  }

  requireText(verifiedOwnerId, "verifiedOwnerId");
  requireText(approvalId, "approvalId");
  if (!approvalJournal || typeof approvalJournal.consume !== "function") {
    throw new TypeError("A durable approval journal is required for this action.");
  }

  const consumed = await approvalJournal.consume({
    approvalId,
    ownerId: verifiedOwnerId,
    accountId,
    connectorId: decision.connectorId,
    connectorVersion: decision.connectorVersion,
    actionId: decision.actionId,
    input
  });

  if (consumed?.approved !== true || consumed?.consumed !== true ||
      consumed.approvalId !== approvalId) {
    throw new Error("Approval journal did not confirm exact one-time approval consumption.");
  }

  return Object.freeze({
    ...decision,
    approvalConsumed: true,
    approvalId
  });
}
