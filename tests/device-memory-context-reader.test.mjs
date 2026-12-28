import test from "node:test";
import assert from "node:assert/strict";
import { createDeviceMemoryContextReader } from "../src/device-memory-context-reader.mjs";

const scope = { ownerId: "owner-1", subjectType: "project", subjectId: "openclaw", namespace: "project-memory" };

test("reads context only from the separately owner-authorized scope and excludes sensitive records", async () => {
  const calls = [];
  const reader = createDeviceMemoryContextReader({
    store: {
      async getCurrent(input) {
        calls.push(input);
        return [
          { memoryId: "safe", content: "Verified project detail.", source: "owner", status: "owner_confirmed", sensitivity: "internal", confidence: 1, createdAt: "2026-12-28T00:00:00.000Z", expiresAt: null },
          { memoryId: "sensitive", content: "Do not expose.", source: "owner", status: "owner_confirmed", sensitivity: "sensitive", confidence: 1, createdAt: "2026-12-28T00:00:00.000Z", expiresAt: null }
        ];
      }
    },
    async resolveAuthorizedContextScope({ deviceId }) {
      assert.equal(deviceId, "device-1");
      return scope;
    }
  });
  const records = await reader.readContextForDevice({ device: { id: "device-1" } });
  assert.deepEqual(calls, [{ scope }]);
  assert.deepEqual(records.map(r => r.memoryId), ["safe"]);
});

test("returns no context when model-context consent is absent", async () => {
  const reader = createDeviceMemoryContextReader({
    store: { async getCurrent() { throw new Error("must not read"); } },
    async resolveAuthorizedContextScope() { return null; }
  });
  assert.deepEqual(await reader.readContextForDevice({ device: { id: "device-2" } }), []);
});

test("fails closed on resolver errors, invalid scopes, and oversized context", async () => {
  const store = { async getCurrent() { return [{ memoryId: "x", content: "x", sensitivity: "internal" }]; } };
  const failed = createDeviceMemoryContextReader({ store, async resolveAuthorizedContextScope() { throw new Error("denied"); } });
  await assert.rejects(failed.readContextForDevice({ device: { id: "device-1" } }), /authorization failed/u);
  const invalid = createDeviceMemoryContextReader({ store, async resolveAuthorizedContextScope() { return { ...scope, subjectId: "" }; } });
  await assert.rejects(invalid.readContextForDevice({ device: { id: "device-1" } }), /valid owner-authorized/u);
  const tooMany = createDeviceMemoryContextReader({
    store: { async getCurrent() { return Array.from({ length: 2 }, (_, i) => ({ memoryId: String(i), content: "x", sensitivity: "internal" })); } },
    async resolveAuthorizedContextScope() { return scope; },
    maxRecords: 1
  });
  await assert.rejects(tooMany.readContextForDevice({ device: { id: "device-1" } }), /record limit/u);
});
