import test from "node:test";
import assert from "node:assert/strict";
import { createConnectorRegistry } from "../src/connector-registry.mjs";

function manifest() {
  return {
    schemaVersion: "1.0",
    id: "test-notes",
    name: "Test Notes",
    version: "1.0.0",
    publisher: { name: "Local Test" },
    source: { type: "local", url: "file:///opt/connectors/test-notes" },
    categories: ["notes"],
    dataClasses: ["notes"],
    networkOrigins: [],
    cost: { model: "free", details: "Local synthetic test connector." },
    actions: [{
      id: "read-notes",
      description: "Read test notes.",
      risk: "read",
      requiredScopes: ["notes.read"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false
      }
    }]
  };
}

test("registers metadata only, prevents duplicates, and supports search", () => {
  const registry = createConnectorRegistry();
  const registered = registry.register(manifest());
  assert.equal(registered.lifecycle, "discovered");
  assert.equal(registry.list({ category: "notes" }).length, 1);
  assert.equal(registry.list({ query: "local test" }).length, 1);
  assert.throws(() => registry.register(manifest()), /already registered/u);
  registered.manifest.name = "tampered";
  assert.equal(registry.get("test-notes").manifest.name, "Test Notes");
});

test("enforces lifecycle transitions, owner approval, and test evidence", () => {
  const registry = createConnectorRegistry();
  registry.register(manifest());
  registry.transition("test-notes", "reviewed");
  registry.transition("test-notes", "available");
  registry.transition("test-notes", "awaiting_owner_authentication");
  assert.throws(() => registry.transition("test-notes", "connected"), /Owner approval/u);
  registry.transition("test-notes", "connected", { ownerApproved: true });
  registry.transition("test-notes", "authorised", { ownerApproved: true });
  assert.throws(() => registry.transition("test-notes", "tested"), /evidence/u);
  registry.transition("test-notes", "tested", { evidence: "Synthetic read-only test passed." });
  registry.transition("test-notes", "operational", { evidence: "Health check and revocation test passed." });
  assert.equal(registry.get("test-notes").lifecycle, "operational");
  assert.equal(registry.history("test-notes").length, 7);
});

test("revoked and removed connectors cannot be reactivated", () => {
  const registry = createConnectorRegistry();
  registry.register(manifest());
  registry.transition("test-notes", "removed");
  assert.throws(() => registry.transition("test-notes", "reviewed"), /not registered/u);
});

test("does not permit skipped lifecycle stages", () => {
  const registry = createConnectorRegistry();
  registry.register(manifest());
  assert.throws(() => registry.transition("test-notes", "operational", {
    evidence: "not enough"
  }), /not allowed/u);
});
