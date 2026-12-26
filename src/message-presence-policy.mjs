import { createHash } from "node:crypto";

const PRESENCE_STATES = new Set(["composing", "sending", "idle"]);
const OUTBOUND_AUTHORS = new Set(["owner", "assistant"]);
const DEFAULT_PRESENCE_TTL_MS = 15_000;
const DEFAULT_DEDUPE_WINDOW_MS = 120_000;

function requireText(value, label, max = 256) {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new TypeError(`${label} must be a non-empty string of at most ${max} characters.`);
  }
}

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * Plans a safe messaging action. It never sends, edits, or deletes a message.
 * Unknown provider capability is treated conservatively.
 */
export function decideMessageAction({
  intent = "send",
  channelId,
  accountId,
  conversationId,
  content,
  nowMs = Date.now(),
  ownerPresence,
  existingMessage,
  capabilities = {},
  allowSendAsCorrection = false,
  presenceTtlMs = DEFAULT_PRESENCE_TTL_MS,
  dedupeWindowMs = DEFAULT_DEDUPE_WINDOW_MS
}) {
  requireText(channelId, "channelId");
  requireText(accountId, "accountId");
  requireText(conversationId, "conversationId");
  requireText(content, "content", 100_000);
  if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new TypeError("nowMs must be a valid timestamp.");
  if (!Number.isSafeInteger(presenceTtlMs) || presenceTtlMs < 0 || presenceTtlMs > 120_000) {
    throw new RangeError("presenceTtlMs must be between 0 and 120 seconds.");
  }
  if (!Number.isSafeInteger(dedupeWindowMs) || dedupeWindowMs < 0 || dedupeWindowMs > 24 * 60 * 60 * 1000) {
    throw new RangeError("dedupeWindowMs must be between 0 and 24 hours.");
  }
  if (!["send", "correct"].includes(intent)) throw new TypeError("intent must be send or correct.");
  if (typeof allowSendAsCorrection !== "boolean") throw new TypeError("allowSendAsCorrection must be boolean.");

  const idempotencyKey = hash(JSON.stringify([channelId, accountId, conversationId, content]));

  if (ownerPresence !== undefined && ownerPresence !== null) {
    if (!PRESENCE_STATES.has(ownerPresence.state) ||
        !Number.isSafeInteger(ownerPresence.observedAt) ||
        ownerPresence.observedAt < 0 || ownerPresence.observedAt > nowMs) {
      throw new TypeError("ownerPresence must contain a valid state and observation timestamp.");
    }
    const fresh = nowMs - ownerPresence.observedAt <= presenceTtlMs;
    if (fresh && ["composing", "sending"].includes(ownerPresence.state)) {
      return Object.freeze({
        action: "hold",
        reason: "owner_is_active",
        idempotencyKey,
        execution: "not_started"
      });
    }
  }

  if (intent === "correct") {
    if (!existingMessage || typeof existingMessage !== "object") {
      throw new TypeError("A specific existing message is required for correction.");
    }
    requireText(existingMessage.id, "existingMessage.id");
    if (existingMessage.accountId !== accountId ||
        existingMessage.conversationId !== conversationId ||
        !OUTBOUND_AUTHORS.has(existingMessage.author)) {
      return Object.freeze({
        action: "manual_review",
        reason: "message_ownership_or_conversation_not_verified",
        idempotencyKey,
        execution: "not_started"
      });
    }
    if (existingMessage.status !== "sent") {
      return Object.freeze({
        action: "hold",
        reason: "existing_message_not_confirmed_sent",
        messageId: existingMessage.id,
        idempotencyKey,
        execution: "not_started"
      });
    }
    if (capabilities.editOwnMessages === true) {
      return Object.freeze({
        action: "edit_existing",
        reason: "provider_supports_edit_and_message_ownership_is_verified",
        messageId: existingMessage.id,
        idempotencyKey,
        execution: "not_started"
      });
    }
    if (allowSendAsCorrection === true) {
      return Object.freeze({
        action: "send_correction",
        reason: "provider_edit_unavailable_and_explicit_fallback_allowed",
        replacesMessageId: existingMessage.id,
        idempotencyKey,
        execution: "not_started"
      });
    }
    return Object.freeze({
      action: "manual_review",
      reason: "provider_edit_capability_not_verified",
      messageId: existingMessage.id,
      idempotencyKey,
      execution: "not_started"
    });
  }

  if (existingMessage && typeof existingMessage === "object") {
    requireText(existingMessage.id, "existingMessage.id");
    const sameScope = existingMessage.accountId === accountId &&
      existingMessage.conversationId === conversationId;
    const sameContent = existingMessage.content === content;
    const recent = Number.isSafeInteger(existingMessage.sentAt) &&
      existingMessage.sentAt <= nowMs &&
      nowMs - existingMessage.sentAt <= dedupeWindowMs;
    if (sameScope && sameContent && recent &&
        ["pending", "sent"].includes(existingMessage.status) &&
        OUTBOUND_AUTHORS.has(existingMessage.author)) {
      return Object.freeze({
        action: "suppress_duplicate",
        reason: "matching_outbound_message_already_exists",
        messageId: existingMessage.id,
        idempotencyKey,
        execution: "not_started"
      });
    }
  }

  return Object.freeze({
    action: "send_new",
    reason: "no_active_owner_presence_or_matching_outbound_message",
    idempotencyKey,
    execution: "not_started"
  });
}
