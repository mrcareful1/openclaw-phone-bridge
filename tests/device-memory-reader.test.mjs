import test from "node:test";
import assert from "node:assert/strict";
import { createDeviceMemoryReader } from "../src/device-memory-reader.mjs";

const scope = {
  ownerId: "owner-1",
  subjectType: "person",
  subjectId: "contact-42",
  namespace: "relationship"
};

test("reads only the exact scope granted to the authenticated device by the host", async () => {
  const calls = [];
  const reader = createDeviceMemoryReader({
    store: {
      async getCurrent(input) {
        calls.push(input);
        return [{ memoryId: "fact-1", content: "Owner-confirmed fact." }];
      }
    },
    async resolveAuthorizedScope({ deviceId }) {
      assert.equal(deviceId, "device-1");
      return scope;
    }
  });
  const result = await reader.readForDevice({ device: { id: "device-1" } });
  assert.equal(result[0].memoryId, "fact-1");
  assert.deepEqual(calls, [{ scope }]);
});

test("denies devices without owner-granted memory scope", async () => {
  const reader = createDeviceMemoryReader({
    store: { async getCurrent() { throw new Error("must not be called"); } },
    async resolveAuthorizedScope() { return null; }
  });
  await assert.rejects(reader.readForDevice({ device: { id: "device-2" } }), /no owner-authorized memory scope/u);
});

test("fails closed on resolver errors and invalid scopes", async () => {
  const store = { async getCurrent() { throw new Error("must not be called"); } };
  const resolverFailure = createDeviceMemoryReader({
    store, async resolveAuthorizedScope() { throw new Error("database unavailable"); }
  });
  await assert.rejects(resolverFailure.readForDevice({ device: { id: "device-1" } }), /authorization failed/u);
  const invalidScope = createDeviceMemoryReader({
    store, async resolveAuthorizedScope() { return { ...scope, subjectId: "" }; }
  });
  await assert.rejects(invalidScope.readForDevice({ device: { id: "device-1" } }), /no owner-authorized memory scope/u);
});

test("requires a device identity and trusted resolver at construction", async () => {
  assert.throws(() => createDeviceMemoryReader({ store: { getCurrent() {} } }), /trusted device memory-scope resolver/u);
  const reader = createDeviceMemoryReader({
    store: { async getCurrent() { return []; } },
    async resolveAuthorizedScope() { return scope; }
  });
  await assert.rejects(reader.readForDevice({ device: { id: "" } }), /authenticated device identity/u);
});
