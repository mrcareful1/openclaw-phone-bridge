import test from "node:test";
import assert from "node:assert/strict";
import { createPairingManager, PAIRING_DEFAULT_TTL_MS } from "../src/pairing.mjs";

function fixture({ approved = true, start = 1_800_000_000_000 } = {}) {
  let time = start;
  const added = [];
  const approvals = [];
  const manager = createPairingManager({
    deviceStore: {
      async addDevice(record) {
        added.push(record);
        return { id: `device-${added.length}`, name: record.name, status: "active" };
      }
    },
    approveOwner: async request => {
      approvals.push(request);
      return approved;
    },
    now: () => time
  });
  return { manager, added, approvals, advance: ms => { time += ms; } };
}

test("requires an explicit trusted owner approval before device registration", async () => {
  const f = fixture();
  const request = await f.manager.requestPairing({ name: "Owner phone" });
  assert.equal(f.added.length, 0);
  assert.equal(f.manager.listPending().length, 1);
  const result = await f.manager.approvePairing({
    requestId: request.requestId
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.device, { name: "Owner phone", status: "approved_pending_claim" });
  assert.equal(f.added.length, 0);
  assert.equal("credential" in result, false);
  const claimed = await f.manager.claimCredential({
    requestId: request.requestId, pairingCode: request.pairingCode
  });
  assert.equal(claimed.ok, true);
  assert.match(claimed.credential, /^[A-Za-z0-9_-]{43}$/u);
  assert.deepEqual(await f.manager.claimCredential({
    requestId: request.requestId, pairingCode: request.pairingCode
  }), { ok: false, reason: "approval_not_ready_or_code_invalid" });
  assert.equal(f.approvals.length, 1);
  assert.equal(f.added.length, 1);
  assert.deepEqual(claimed.device, { id: "device-1", name: "Owner phone", status: "active" });
  assert.equal(f.added[0].name, "Owner phone");
  assert.match(f.added[0].key, /^[A-Za-z0-9_-]{43}$/u);
});

test("a correct code cannot override owner denial", async () => {
  const f = fixture({ approved: false });
  const request = await f.manager.requestPairing({ name: "Untrusted device" });
  assert.deepEqual(await f.manager.approvePairing({
    requestId: request.requestId
  }), { ok: false, reason: "owner_denied" });
  assert.equal(f.added.length, 0);
  assert.equal(f.manager.listPending().length, 0);
});

test("rejects incorrect device claims and consumes approved credential after five attempts", async () => {
  const f = fixture();
  const request = await f.manager.requestPairing({ name: "Phone" });
  await f.manager.approvePairing({ requestId: request.requestId });
  for (let i = 0; i < 5; i++) {
    assert.deepEqual(await f.manager.claimCredential({
      requestId: request.requestId, pairingCode: "00000000"
    }), { ok: false, reason: "approval_not_ready_or_code_invalid" });
  }
  assert.deepEqual(await f.manager.claimCredential({
    requestId: request.requestId, pairingCode: request.pairingCode
  }), { ok: false, reason: "approval_not_ready_or_code_invalid" });
});

test("expires requests after five minutes and does not accept them", async () => {
  const f = fixture();
  const request = await f.manager.requestPairing({ name: "Phone" });
  f.advance(PAIRING_DEFAULT_TTL_MS);
  assert.deepEqual(await f.manager.approvePairing({
    requestId: request.requestId
  }), { ok: false, reason: "request_missing_or_expired" });
  assert.equal(f.added.length, 0);
});

test("rejects invalid device names and caps pending requests", async () => {
  const f = fixture();
  await assert.rejects(f.manager.requestPairing({ name: " " }), /Device name/u);
  for (let i = 0; i < 20; i++) await f.manager.requestPairing({ name: `Phone ${i}` });
  await assert.rejects(f.manager.requestPairing({ name: "Overflow" }), /queue is full/u);
});

test("rejects construction without trusted owner approval", () => {
  assert.throws(() => createPairingManager({
    deviceStore: { addDevice: async () => {} }
  }), /owner-approval callback/u);
});

test("a pairing request is one-use even when owner approval is attempted twice", async () => {
  const f = fixture();
  const request = await f.manager.requestPairing({ name: "Phone" });
  const args = { requestId: request.requestId };
  const first = await f.manager.approvePairing(args);
  const second = await f.manager.approvePairing(args);
  assert.equal(first.ok, true);
  assert.deepEqual(second, { ok: false, reason: "request_missing_or_expired" });
  assert.equal(f.added.length, 0);
});

test("concurrent approval attempts can register a pairing request only once", async () => {
  let releaseApproval;
  let approvalStarted;
  const started = new Promise(resolve => { approvalStarted = resolve; });
  const gate = new Promise(resolve => { releaseApproval = resolve; });
  const added = [];
  const manager = createPairingManager({
    deviceStore: { async addDevice(record) {
      added.push(record);
      return { id: "only-device", name: record.name, status: "active" };
    } },
    approveOwner: async () => {
      approvalStarted();
      await gate;
      return true;
    }
  });
  const request = await manager.requestPairing({ name: "Phone" });
  const first = manager.approvePairing({
    requestId: request.requestId
  });
  await started;
  const second = await manager.approvePairing({
    requestId: request.requestId
  });
  assert.deepEqual(second, { ok: false, reason: "request_missing_or_expired" });
  releaseApproval();
  assert.equal((await first).ok, true);
  assert.equal(added.length, 0);
});

test("does not create an orphan device if the bridge restarts before code claim", async () => {
  const f = fixture();
  const request = await f.manager.requestPairing({ name: "Phone" });
  await f.manager.approvePairing({ requestId: request.requestId });
  assert.equal(f.added.length, 0);
  const restarted = createPairingManager({
    deviceStore: { async addDevice(record) { f.added.push(record); return { id: "late-device", name: record.name, status: "active" }; } },
    approveOwner: async () => true
  });
  assert.deepEqual(await restarted.claimCredential({
    requestId: request.requestId, pairingCode: request.pairingCode
  }), { ok: false, reason: "approval_not_ready_or_code_invalid" });
  assert.equal(f.added.length, 0);
});

test("concurrent valid claims register a device only once", async () => {
  const f = fixture();
  const request = await f.manager.requestPairing({ name: "Phone" });
  await f.manager.approvePairing({ requestId: request.requestId });
  const results = await Promise.all([
    f.manager.claimCredential({ requestId: request.requestId, pairingCode: request.pairingCode }),
    f.manager.claimCredential({ requestId: request.requestId, pairingCode: request.pairingCode })
  ]);
  assert.equal(results.filter(result => result.ok).length, 1);
  assert.equal(f.added.length, 1);
});
