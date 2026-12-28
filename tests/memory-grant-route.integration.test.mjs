import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createBridgeServer } from "../src/bridge-server.mjs";
import { createMemoryGrantStore, createMemoryGrantStoreMasterKey } from "../src/memory-grant-store.mjs";

const ownerToken = "owner-token-for-memory-grant-route-test-456";
const scope = { ownerId: "owner-1", subjectType: "business", subjectId: "stemcell-wellness", namespace: "business-knowledge" };

test("only the authenticated owner can grant, inspect, and revoke an active device memory scope", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oc-memory-grant-route-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const grants = createMemoryGrantStore({
    filePath: path.join(dir, "grants.enc"),
    masterKey: createMemoryGrantStoreMasterKey()
  });
  let deviceActive = true;
  const bridge = createBridgeServer({
    deviceStore: {
      async getDevice(id) { return id === "device-1" && deviceActive ? { id, key: "device-key-placeholder" } : null; },
      async listDevices() { return [{ id: "device-1", status: deviceActive ? "active" : "revoked" }]; },
      async revokeDevice(id) { if (id !== "device-1" || !deviceActive) return false; deviceActive = false; return true; }
    },
    replayStore: { async claimNonce() { return { ok: true }; } },
    pairingManager: { requestPairing() { return {}; }, approvePairing() { return { ok: false }; } },
    ownerToken,
    memoryGrantStore: grants
  });
  const address = await bridge.listen();
  t.after(() => bridge.close());
  const base = `http://127.0.0.1:${address.port}`;

  const denied = await fetch(base + "/v1/memory/grants");
  assert.equal(denied.status, 401);
  const deniedAudit = await fetch(base + "/v1/memory/audit");
  assert.equal(deniedAudit.status, 401);
  const deniedGrant = await fetch(base + "/v1/memory/grant", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ deviceId: "device-1", scope })
  });
  assert.equal(deniedGrant.status, 401);

  const malformedGrant = await fetch(base + "/v1/memory/grant", {
    method: "POST",
    headers: { authorization: `Bearer ${ownerToken}`, "content-type": "application/json" },
    body: JSON.stringify({ deviceId: "device-1", scope: { ...scope, subjectId: "" } })
  });
  assert.equal(malformedGrant.status, 400);
  const oversizedGrant = await fetch(base + "/v1/memory/grant", {
    method: "POST",
    headers: { authorization: `Bearer ${ownerToken}`, "content-type": "application/json" },
    body: JSON.stringify({ deviceId: "device-1", scope: { ...scope, namespace: "x".repeat(129) } })
  });
  assert.equal(oversizedGrant.status, 400);

  const grant = await fetch(base + "/v1/memory/grant", {
    method: "POST",
    headers: { authorization: `Bearer ${ownerToken}`, "content-type": "application/json" },
    body: JSON.stringify({ deviceId: "device-1", scope })
  });
  assert.equal(grant.status, 200);
  assert.deepEqual(await grants.getScopeForDevice({ deviceId: "device-1" }), scope);
  assert.equal(await grants.getModelContextScopeForDevice({ deviceId: "device-1" }), null);

  const contextGrant = await fetch(base + "/v1/memory/grant", {
    method: "POST",
    headers: { authorization: `Bearer ${ownerToken}`, "content-type": "application/json" },
    body: JSON.stringify({ deviceId: "device-1", scope, allowModelContext: true })
  });
  assert.equal(contextGrant.status, 200);
  assert.deepEqual(await grants.getModelContextScopeForDevice({ deviceId: "device-1" }), scope);

  const listed = await fetch(base + "/v1/memory/grants", {
    headers: { authorization: `Bearer ${ownerToken}` }
  });
  assert.equal(listed.status, 200);
  assert.equal((await listed.json()).grants.length, 1);

  const unknownDevice = await fetch(base + "/v1/memory/grant", {
    method: "POST",
    headers: { authorization: `Bearer ${ownerToken}`, "content-type": "application/json" },
    body: JSON.stringify({ deviceId: "device-unknown", scope })
  });
  assert.equal(unknownDevice.status, 404);

  const revoked = await fetch(base + "/v1/memory/revoke", {
    method: "POST",
    headers: { authorization: `Bearer ${ownerToken}`, "content-type": "application/json" },
    body: JSON.stringify({ deviceId: "device-1" })
  });
  assert.equal(revoked.status, 200);
  assert.deepEqual(await grants.getScopeForDevice({ deviceId: "device-1" }), null);

  await grants.grantScope({ deviceId: "device-1", scope });
  const deviceRevoked = await fetch(base + "/v1/devices/revoke", {
    method: "POST",
    headers: { authorization: `Bearer ${ownerToken}`, "content-type": "application/json" },
    body: JSON.stringify({ deviceId: "device-1" })
  });
  assert.equal(deviceRevoked.status, 200);
  assert.deepEqual(await grants.getScopeForDevice({ deviceId: "device-1" }), null);
  const finalAudit = await fetch(base + "/v1/memory/audit", {
    headers: { authorization: `Bearer ${ownerToken}` }
  });
  assert.equal(finalAudit.status, 200);
  assert.deepEqual((await finalAudit.json()).events.map(event => event.action), ["grant", "grant", "revoke", "grant", "revoke"]);
});
