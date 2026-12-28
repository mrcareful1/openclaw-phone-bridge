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

const trustedAgent = {
  verifyActor: ({ ownerId, actorId, actorRole }) =>
    ownerId === "owner-1" && actorId === "agent-1" && actorRole === "trusted_agent"
};

const approval = {
  approvalId: "approval-1",
  ownerId: "owner-1",
  action: "send_message",
  target: "contact:42",
  expiresAt: 2_000
};

test("allows a low-risk action inside an authorised scope", () => {
  assert.equal(evaluateAction(base).allowed, true);
});

test("denies access to another person's scope", () => {
  assert.equal(canAccessScope({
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

test("does not trust a caller-supplied trusted_agent role", () => {
  assert.equal(evaluateAction({
    ...base, actorId: "agent-1", actorRole: "trusted_agent"
  }).reason, "untrusted_actor");
});

test("allows a trusted agent only after host identity verification", () => {
  assert.equal(evaluateAction({
    ...base, actorId: "agent-1", actorRole: "trusted_agent", ...trustedAgent
  }).allowed, true);
});

test("denies unknown actions by default", () => {
  assert.equal(evaluateAction({ ...base, action: "run_arbitrary_code" }).allowed, false);
});

test("denies a send without owner approval", () => {
  assert.equal(evaluateAction({ ...base, action: "send_message" }).allowed, false);
});

test("accepts exact-target unexpired approval verified by the host", () => {
  assert.equal(evaluateAction({
    ...base,
    actorId: "agent-1",
    actorRole: "trusted_agent",
    ...trustedAgent,
    action: "send_message",
    approval,
    verifyApproval: candidate => candidate === approval
  }).allowed, true);
});

test("rejects a forged verified flag without host verification", () => {
  assert.equal(evaluateAction({
    ...base, action: "send_message",
    approval: { ...approval, verified: true }
  }).allowed, false);
});

test("rejects approval for a different target", () => {
  const wrongTarget = { ...approval, target: "contact:other" };
  assert.equal(evaluateAction({
    ...base, action: "send_message", approval: wrongTarget,
    verifyApproval: candidate => candidate === wrongTarget
  }).allowed, false);
});

test("rejects expired approval", () => {
  const expired = { ...approval, action: "delete", target: "record:42", expiresAt: 999 };
  assert.equal(evaluateAction({
    ...base, action: "delete", target: "record:42", approval: expired,
    verifyApproval: candidate => candidate === expired
  }).allowed, false);
});

test("rejects approval verifier failures closed", () => {
  assert.equal(evaluateAction({
    ...base, action: "publish", target: "post:42", approval,
    verifyApproval: () => { throw new Error("verification unavailable"); }
  }).allowed, false);
});

test("denies missing identity and scope context", () => {
  assert.equal(evaluateAction({ ...base, ownerId: "" }).allowed, false);
  assert.equal(evaluateAction({ ...base, authorizedScopes: [] }).allowed, false);
});
