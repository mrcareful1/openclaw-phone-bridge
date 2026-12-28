import test from "node:test";
import assert from "node:assert/strict";
import { evaluateAction, canAccessScope } from "../src/core-policy.mjs";

const base = {
  ownerId: "owner-1",
  actorId: "owner-1",
  actorRole: "owner",
  action: "read",
  target: "contact:42",
  scope: "contacts:42",
  authorizedScopes: ["contacts:42"],
  now: 1_000
};

test("allows a low-risk action inside an authorised scope", () => {
  assert.equal(evaluateAction(base).allowed, true);
});

test("denies access to another person's scope", () => {
  assert.deepEqual(canAccessScope({
    requestedScope: "contacts:other",
    authorizedScopes: ["contacts:42"]
  }), false);
  assert.equal(evaluateAction({ ...base, scope: "contacts:other" }).allowed, false);
});

test("denies an untrusted external actor", () => {
  assert.equal(evaluateAction({
    ...base, actorId: "external-9", actorRole: "external"
  }).reason, "untrusted_actor");
});

test("denies unknown actions by default", () => {
  assert.equal(evaluateAction({ ...base, action: "run_arbitrary_code" }).allowed, false);
});

test("denies a send without owner approval", () => {
  assert.equal(evaluateAction({ ...base, action: "send_message" }).allowed, false);
});

test("accepts only verified, exact-target, unexpired owner approval", () => {
  const approval = {
    verified: true, ownerId: "owner-1", action: "send_message",
    target: "contact:42", expiresAt: 2_000, approvalId: "approval-1"
  };
  assert.equal(evaluateAction({
    ...base, actorRole: "trusted_agent", action: "send_message", approval
  }).allowed, true);
});

test("rejects approval for a different target", () => {
  const approval = {
    verified: true, ownerId: "owner-1", action: "send_message",
    target: "contact:other", expiresAt: 2_000, approvalId: "approval-1"
  };
  assert.equal(evaluateAction({
    ...base, actorRole: "trusted_agent", action: "send_message", approval
  }).allowed, false);
});

test("rejects expired approval", () => {
  const approval = {
    verified: true, ownerId: "owner-1", action: "delete",
    target: "record:42", expiresAt: 999, approvalId: "approval-2"
  };
  assert.equal(evaluateAction({
    ...base, action: "delete", target: "record:42", approval
  }).allowed, false);
});

test("rejects approval not verified by the trusted host", () => {
  const approval = {
    verified: false, ownerId: "owner-1", action: "publish",
    target: "post:42", expiresAt: 2_000, approvalId: "approval-3"
  };
  assert.equal(evaluateAction({
    ...base, action: "publish", target: "post:42", approval
  }).allowed, false);
});

test("denies missing identity and scope context", () => {
  assert.equal(evaluateAction({ ...base, ownerId: "" }).allowed, false);
  assert.equal(evaluateAction({ ...base, authorizedScopes: [] }).allowed, false);
});
