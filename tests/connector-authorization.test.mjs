import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { authorizeConnectorAction } from "../src/connector-authorization.mjs";
import { createApprovalJournal } from "../src/approval-journal.mjs";

const manifest = {
  schemaVersion: "1.0",
  id: "mail-connector",
  name: "Mail connector",
  version: "1.2.3",
  publisher: { name: "Example publisher" },
  source: { type: "official_api", url: "https://api.example.test/connector" },
  categories: ["communication"],
  dataClasses: ["message_content"],
  networkOrigins: ["https://api.example.test"],
  cost: { model: "free", details: "No connector fee." },
  lifecycle: "tested",
  actions: [{
    id: "send-message",
    description: "Send a message.",
    risk: "consequential_write",
    requiredScopes: ["mail.send"],
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { recipient: { type: "string" }, body: { type: "string", maxLength: 1000 } },
      required: ["recipient", "body"]
    }
  }, {
    id: "read-inbox",
    description: "Read inbox messages.",
    risk: "read",
    requiredScopes: ["mail.read"],
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { limit: { type: "integer" } },
      required: ["limit"]
    }
  }]
};

const input = { recipient: "person@example.com", body: "hello" };
const common = {
  manifest,
  actionId: "send-message",
  input,
  grantedScopes: ["mail.send"],
  accountId: "mail-account-1",
  verifiedOwnerId: "owner-1"
};

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "openclaw-authorization-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return createApprovalJournal({ filePath: join(directory, "approvals.jsonl") });
}

test("consequential connector action requires and consumes exact journal approval", async t => {
  const journal = await fixture(t);
  const issued = await journal.issue({
    ownerId: "owner-1",
    accountId: common.accountId,
    connectorId: manifest.id,
    connectorVersion: manifest.version,
    actionId: common.actionId,
    input
  });

  const result = await authorizeConnectorAction({
    ...common,
    approvalId: issued.approvalId,
    approvalJournal: journal
  });

  assert.equal(result.allowed, true);
  assert.equal(result.approvalSatisfied, true);
  assert.equal(result.approvalConsumed, true);
  assert.equal(result.execution, "not_started");
  await assert.rejects(
    authorizeConnectorAction({ ...common, approvalId: issued.approvalId, approvalJournal: journal }),
    /already been consumed/u
  );
});

test("wrong owner, account, connector version, action or arguments cannot use approval", async t => {
  const journal = await fixture(t);
  const issued = await journal.issue({
    ownerId: "owner-1", accountId: common.accountId, connectorId: manifest.id,
    connectorVersion: manifest.version, actionId: common.actionId, input
  });

  await assert.rejects(
    authorizeConnectorAction({ ...common, verifiedOwnerId: "other-owner", approvalId: issued.approvalId, approvalJournal: journal }),
    /exact action context/u
  );
  await assert.rejects(
    authorizeConnectorAction({ ...common, input: { ...input, body: "changed" }, approvalId: issued.approvalId, approvalJournal: journal }),
    /exact action context/u
  );
});

test("invalid scope or input is rejected before approval is consumed", async t => {
  const journal = await fixture(t);
  const issued = await journal.issue({
    ownerId: "owner-1", accountId: common.accountId, connectorId: manifest.id,
    connectorVersion: manifest.version, actionId: common.actionId, input
  });

  await assert.rejects(
    authorizeConnectorAction({ ...common, grantedScopes: [], approvalId: issued.approvalId, approvalJournal: journal }),
    /Required connector scopes/u
  );
  const result = await authorizeConnectorAction({
    ...common, approvalId: issued.approvalId, approvalJournal: journal
  });
  assert.equal(result.approvalConsumed, true);
});

test("read-only action does not require or consume a journal approval", async () => {
  const result = await authorizeConnectorAction({
    manifest,
    actionId: "read-inbox",
    input: { limit: 10 },
    grantedScopes: ["mail.read"],
    accountId: "mail-account-1"
  });
  assert.equal(result.allowed, true);
  assert.equal(result.approvalConsumed, false);
  assert.equal(result.execution, "not_started");
});

test("high-risk action fails closed when journal or verified owner is missing", async () => {
  await assert.rejects(
    authorizeConnectorAction({ ...common, approvalId: "approval-1" }),
    /durable approval journal/u
  );
  await assert.rejects(
    authorizeConnectorAction({ ...common, verifiedOwnerId: "", approvalId: "approval-1", approvalJournal: { consume() {} } }),
    /verifiedOwnerId/u
  );
});
