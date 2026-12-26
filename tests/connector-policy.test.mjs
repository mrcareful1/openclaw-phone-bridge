import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateConnectorAction,
  validateConnectorManifest
} from "../src/connector-policy.mjs";

function manifest(overrides = {}) {
  return {
    schemaVersion: "1.0",
    id: "example-calendar",
    name: "Example Calendar",
    version: "1.2.3",
    publisher: { name: "Example Publisher", url: "https://example.com" },
    source: {
      type: "official_api",
      url: "https://example.com/connector",
      commit: "a".repeat(40)
    },
    categories: ["calendar"],
    dataClasses: ["calendar_events"],
    networkOrigins: ["https://api.example.com"],
    cost: { model: "free", details: "Free test connector; no paid calls." },
    lifecycle: "tested",
    actions: [{
      id: "list-events",
      description: "List events from the connected calendar.",
      risk: "read",
      requiredScopes: ["calendar.events.read"],
      inputSchema: {
        type: "object",
        properties: {
          limit: { type: "integer" },
          query: { type: "string", maxLength: 100 }
        },
        required: ["limit"],
        additionalProperties: false
      }
    }],
    ...overrides
  };
}

test("accepts a valid manifest and returns an isolated copy", () => {
  const input = manifest();
  const output = validateConnectorManifest(input);
  assert.deepEqual(output, input);
  output.actions[0].requiredScopes.push("unexpected");
  assert.deepEqual(input.actions[0].requiredScopes, ["calendar.events.read"]);
});

test("rejects non-HTTPS remote sources and network origins", () => {
  assert.throws(() => validateConnectorManifest(manifest({
    source: { type: "official_api", url: "http://example.com" }
  })), /HTTPS/u);
  assert.throws(() => validateConnectorManifest(manifest({
    networkOrigins: ["https://api.example.com/path"]
  })), /exact HTTPS origins/u);
});

test("rejects duplicate actions, unknown risk, and credential fields", () => {
  const m = manifest();
  m.actions.push({ ...m.actions[0] });
  assert.throws(() => validateConnectorManifest(m), /duplicate action/u);
  const n = manifest();
  n.actions[0].risk = "execute_anything";
  assert.throws(() => validateConnectorManifest(n), /risk/u);
  const o = manifest();
  o.actions[0].token = "should-not-be-here";
  assert.throws(() => validateConnectorManifest(o), /credentials/u);
});

test("read action requires tested state, account identity, scopes, and strict input", () => {
  const m = manifest();
  const result = evaluateConnectorAction({
    manifest: m,
    actionId: "list-events",
    input: { limit: 10 },
    grantedScopes: ["calendar.events.read"],
    accountId: "test-account"
  });
  assert.equal(result.allowed, true);
  assert.equal(result.execution, "not_started");
  assert.throws(() => evaluateConnectorAction({
    manifest: manifest({ lifecycle: "connected" }),
    actionId: "list-events",
    input: { limit: 10 },
    grantedScopes: ["calendar.events.read"],
    accountId: "test-account"
  }), /not in a tested/u);
  assert.throws(() => evaluateConnectorAction({
    manifest: m,
    actionId: "list-events",
    input: { limit: 10 },
    grantedScopes: [],
    accountId: "test-account"
  }), /scopes/u);
  assert.throws(() => evaluateConnectorAction({
    manifest: m,
    actionId: "list-events",
    input: { limit: 10, extra: true },
    grantedScopes: ["calendar.events.read"],
    accountId: "test-account"
  }), /Unexpected/u);
});

test("consequential and irreversible actions fail closed without explicit approval", () => {
  const m = manifest({
    actions: [{
      id: "send-invite",
      description: "Send an invitation to a calendar participant.",
      risk: "consequential_write",
      requiredScopes: ["calendar.events.write"],
      inputSchema: {
        type: "object",
        properties: { recipient: { type: "string", maxLength: 200 } },
        required: ["recipient"],
        additionalProperties: false
      }
    }]
  });
  const args = {
    manifest: m,
    actionId: "send-invite",
    input: { recipient: "test@example.com" },
    grantedScopes: ["calendar.events.write"],
    accountId: "test-account"
  };
  assert.throws(() => evaluateConnectorAction(args), /Explicit owner approval/u);
  assert.equal(evaluateConnectorAction({ ...args, ownerApproval: true }).approvalSatisfied, true);
});

test("requires verified account identity and bounded input types", () => {
  const args = {
    manifest: manifest(),
    actionId: "list-events",
    input: { limit: 1.5 },
    grantedScopes: ["calendar.events.read"],
    accountId: ""
  };
  assert.throws(() => evaluateConnectorAction(args), /account identity/u);
  assert.throws(() => evaluateConnectorAction({
    ...args,
    accountId: "test-account"
  }), /Invalid type/u);
});
