import test from "node:test";
import assert from "node:assert/strict";
import { PairingGate } from "../src/pairing-gate.mjs";

const request = { deviceId: "phone-1", deviceName: "Owner Android", publicKeyFingerprint: "SHA256:abc123" };

test("new devices remain pending until explicit owner confirmation", () => {
  const gate = new PairingGate();
  const result = gate.request(request);
  assert.equal(result.status, "pending_owner_approval");
  assert.equal(gate.status(request.deviceId).status, "pending_owner_approval");
  assert.equal(gate.approve({ deviceId: request.deviceId, challenge: result.challenge }).status, "approval_required");
  assert.equal(gate.status(request.deviceId).status, "pending_owner_approval");
});

test("approves only with the exact one-time challenge and owner confirmation", () => {
  const gate = new PairingGate();
  const result = gate.request(request);
  assert.equal(gate.approve({ deviceId: request.deviceId, challenge: "wrong", ownerConfirmed: true }).status, "invalid_challenge");
  assert.equal(gate.approve({ deviceId: request.deviceId, challenge: result.challenge, ownerConfirmed: true }).status, "approved");
  assert.equal(gate.status(request.deviceId).status, "approved");
  assert.equal(gate.approve({ deviceId: request.deviceId, challenge: result.challenge, ownerConfirmed: true }).status, "not_pending");
});

test("expires pending requests and permits revocation", () => {
  let now = 10_000;
  const gate = new PairingGate({ ttlMs: 1_000, now: () => now });
  const result = gate.request(request);
  now += 1_001;
  assert.equal(gate.approve({ deviceId: request.deviceId, challenge: result.challenge, ownerConfirmed: true }).status, "expired");
  const next = gate.request(request);
  assert.equal(gate.approve({ deviceId: request.deviceId, challenge: next.challenge, ownerConfirmed: true }).status, "approved");
  assert.equal(gate.revoke(request.deviceId).status, "revoked");
  assert.equal(gate.status(request.deviceId).status, "unknown");
});

test("validates device identity and bounded expiry", () => {
  const gate = new PairingGate();
  assert.throws(() => gate.request({ deviceId: "phone" }), /required/);
  assert.throws(() => new PairingGate({ ttlMs: 10 }), /ttlMs/);
});
