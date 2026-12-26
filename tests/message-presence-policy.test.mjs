import test from "node:test";
import assert from "node:assert/strict";
import { decideMessageAction } from "../src/message-presence-policy.mjs";

const base = {
  channelId: "whatsapp",
  accountId: "business-account-1",
  conversationId: "chat-123",
  content: "The corrected appointment time is 3 PM.",
  nowMs: 1_800_000_000_000
};

const prior = overrides => ({
  id: "message-1",
  accountId: base.accountId,
  conversationId: base.conversationId,
  author: "assistant",
  status: "sent",
  content: "The corrected appointment time is 2 PM.",
  sentAt: base.nowMs - 1000,
  ...overrides
});

test("holds while the owner is actively composing or sending", () => {
  for (const state of ["composing", "sending"]) {
    const result = decideMessageAction({
      ...base,
      ownerPresence: { state, observedAt: base.nowMs - 1000 }
    });
    assert.equal(result.action, "hold");
    assert.equal(result.reason, "owner_is_active");
    assert.equal(result.execution, "not_started");
  }
});

test("does not hold for stale owner presence", () => {
  const result = decideMessageAction({
    ...base,
    ownerPresence: { state: "composing", observedAt: base.nowMs - 20_000 }
  });
  assert.equal(result.action, "send_new");
});

test("suppresses a duplicate pending or sent outbound message in the same conversation", () => {
  for (const status of ["pending", "sent"]) {
    const result = decideMessageAction({
      ...base,
      existingMessage: prior({ status, content: base.content })
    });
    assert.equal(result.action, "suppress_duplicate");
    assert.equal(result.messageId, "message-1");
  }
});

test("does not suppress messages from another account or conversation", () => {
  const result = decideMessageAction({
    ...base,
    existingMessage: prior({ accountId: "different-account", content: base.content })
  });
  assert.equal(result.action, "send_new");
});

test("prefers editing the exact verified outbound message when supported", () => {
  const result = decideMessageAction({
    ...base,
    intent: "correct",
    existingMessage: prior(),
    capabilities: { editOwnMessages: true }
  });
  assert.equal(result.action, "edit_existing");
  assert.equal(result.messageId, "message-1");
  assert.equal(result.execution, "not_started");
});

test("does not edit a message from another account or conversation", () => {
  const result = decideMessageAction({
    ...base,
    intent: "correct",
    existingMessage: prior({ accountId: "different-account" }),
    capabilities: { editOwnMessages: true }
  });
  assert.equal(result.action, "manual_review");
});

test("does not edit messages not confirmed sent", () => {
  const result = decideMessageAction({
    ...base,
    intent: "correct",
    existingMessage: prior({ status: "pending" }),
    capabilities: { editOwnMessages: true }
  });
  assert.equal(result.action, "hold");
});

test("does not send a replacement correction unless explicitly allowed", () => {
  const args = {
    ...base,
    intent: "correct",
    existingMessage: prior(),
    capabilities: { editOwnMessages: false }
  };
  assert.equal(decideMessageAction(args).action, "manual_review");
  assert.equal(decideMessageAction({ ...args, allowSendAsCorrection: true }).action, "send_correction");
});

test("never permits correction of a message not owned by the assistant or owner", () => {
  const result = decideMessageAction({
    ...base,
    intent: "correct",
    existingMessage: prior({ author: "other" }),
    capabilities: { editOwnMessages: true }
  });
  assert.equal(result.action, "manual_review");
});

test("rejects malformed or future-dated presence and unsafe timing bounds", () => {
  assert.throws(() => decideMessageAction({
    ...base, ownerPresence: { state: "typing", observedAt: base.nowMs }
  }), /ownerPresence/u);
  assert.throws(() => decideMessageAction({
    ...base, ownerPresence: { state: "composing", observedAt: base.nowMs + 1 }
  }), /ownerPresence/u);
  assert.throws(() => decideMessageAction({ ...base, presenceTtlMs: 999_999 }), /presenceTtlMs/u);
});

test("idempotency key is stable for the same scoped message and changes with content", () => {
  const first = decideMessageAction(base);
  const repeated = decideMessageAction(base);
  const changed = decideMessageAction({ ...base, content: "A different message." });
  assert.equal(first.idempotencyKey, repeated.idempotencyKey);
  assert.notEqual(first.idempotencyKey, changed.idempotencyKey);
});
