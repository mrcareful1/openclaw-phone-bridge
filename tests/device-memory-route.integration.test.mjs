import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createBridgeServer } from "../src/bridge-server.mjs";
import { createMemoryStore, createMemoryStoreMasterKey } from "../src/memory-store.mjs";
import { createDeviceMemoryReader } from "../src/device-memory-reader.mjs";
import { createDeviceKey, signRequest } from "../src/request-auth.mjs";

const ownerToken = "owner-token-for-memory-integration-test-123";

test("signed device memory route returns only host-authorized scope and rejects invalid signatures", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oc-memory-route-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = createMemoryStore({
    filePath: path.join(dir, "vault.enc"),
    masterKey: createMemoryStoreMasterKey()
  });
  const permitted = { ownerId: "owner-1", subjectType: "person", subjectId: "contact-a", namespace: "relationship" };
  const withheld = { ...permitted, subjectId: "contact-b" };
  await store.record({ scope: permitted, memoryId: "a-fact", content: "Authorized contact fact.", source: "owner", status: "owner_confirmed" });
  await store.record({ scope: withheld, memoryId: "b-fact", content: "Different contact private fact.", source: "owner", status: "owner_confirmed" });

  const key = createDeviceKey();
  const memoryReader = createDeviceMemoryReader({
    store,
    async resolveAuthorizedScope({ deviceId }) {
      return deviceId === "device-a" ? permitted : null;
    }
  });
  const bridge = createBridgeServer({
    deviceStore: {
      async getDevice(id) { return id === "device-a" ? { id, key } : null; },
      async listDevices() { return []; }
    },
    replayStore: { async claimNonce() { return { ok: true }; } },
    pairingManager: {
      requestPairing() { return {}; },
      approvePairing() { return { ok: false }; }
    },
    ownerToken,
    memoryReader
  });
  const address = await bridge.listen();
  t.after(() => bridge.close());

  const timestamp = Date.now();
  const route = "/v1/memory/current";
  const queryNonce = "memory-integration-nonce-1";
  const querySignature = signRequest({ key, method: "GET", path: route, timestamp, nonce: queryNonce, body: "" });
  const queryResponse = await fetch(`http://127.0.0.1:${address.port}${route}?subjectId=contact-b`, {
    headers: {
      "x-bridge-device": "device-a",
      "x-bridge-timestamp": String(timestamp),
      "x-bridge-nonce": queryNonce,
      "x-bridge-signature": querySignature
    }
  });
  assert.equal(queryResponse.status, 400);

  const nonce = "memory-integration-nonce-2";
  const signature = signRequest({ key, method: "GET", path: route, timestamp, nonce, body: "" });
  const response = await fetch(`http://127.0.0.1:${address.port}${route}`, {
    headers: {
      "x-bridge-device": "device-a",
      "x-bridge-timestamp": String(timestamp),
      "x-bridge-nonce": nonce,
      "x-bridge-signature": signature
    }
  });
  assert.equal(response.status, 200);
  const records = (await response.json()).records;
  assert.deepEqual(records.map(item => item.memoryId), ["a-fact"]);
  assert.equal(JSON.stringify(records).includes("Different contact private fact."), false);

  const invalid = await fetch(`http://127.0.0.1:${address.port}${route}`, {
    headers: {
      "x-bridge-device": "device-a",
      "x-bridge-timestamp": String(timestamp),
      "x-bridge-nonce": "memory-integration-nonce-3",
      "x-bridge-signature": "invalid"
    }
  });
  assert.equal(invalid.status, 401);
});
