import test from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { createPairingStore } from "../src/pairing-store.mjs";
import { createDeviceStore } from "../src/device-store.mjs";
import assert from "node:assert/strict";
import { createPairingManager, PAIRING_DEFAULT_TTL_MS } from "../src/pairing.mjs";

function fixture({ approved = true, start = 1_800_000_000_000 } = {}) {
  let time = start;
  const added = [];
  const registrations = new Map();
  const approvals = [];
  const manager = createPairingManager({
    deviceStore: {
      async addDevice(record) {
        let id = registrations.get(record.id);
        if (!id) {
          id = `device-${added.length + 1}`;
          registrations.set(record.id, id);
          added.push(record);
        }
        return { id, name: record.name, status: "active" };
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
  assert.equal((await f.manager.listPending()).length, 1);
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
  const retried = await f.manager.claimCredential({
    requestId: request.requestId, pairingCode: request.pairingCode
  });
  assert.equal(retried.ok, true);
  assert.equal(retried.credential, claimed.credential);
  await f.manager.confirmClaim({ deviceId: request.requestId });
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
  assert.equal((await f.manager.listPending()).length, 0);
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
  const request = { name: "Phone" };
  const added = new Map();
  const manager = createPairingManager({
    deviceStore: {
      async addDevice({ id, name, key }) {
        const existing = added.get(id);
        if (existing && (existing.name !== name || existing.key !== key)) throw new Error("conflict");
        if (!existing) added.set(id, { id, name, key });
        return { id, name, status: "active" };
      }
    },
    approveOwner: async () => true
  });
  const challenge = await manager.requestPairing(request);
  await manager.approvePairing({ requestId: challenge.requestId });
  const results = await Promise.all([
    manager.claimCredential({ requestId: challenge.requestId, pairingCode: challenge.pairingCode }),
    manager.claimCredential({ requestId: challenge.requestId, pairingCode: challenge.pairingCode })
  ]);
  assert.equal(results.filter(result => result.ok).length, 2);
  assert.equal(added.size, 1);
});


test("durable pairing retries the same credential after device persistence and process restart", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "bridge-pairing-recovery-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const masterKey = randomBytes(32).toString("base64url");
  const filePath = path.join(directory, "pairing.enc");
  const deviceFilePath = path.join(directory, "devices.enc");
  let clock = Date.now();
  let simulateLostResponse = true;
  const storedDevices = createDeviceStore({ filePath: deviceFilePath, masterKey });
  const deviceStore = {
    async addDevice(record) {
      const device = await storedDevices.addDevice(record);
      if (simulateLostResponse) {
        simulateLostResponse = false;
        throw new Error("simulated process loss after device persistence");
      }
      return device;
    },
    async revokeDevice(id) { return storedDevices.revokeDevice(id); },
    async getDevice(id) { return storedDevices.getDevice(id); },
    async listDevices() { return storedDevices.listDevices(); }
  };
  const first = createPairingManager({
    deviceStore,
    pairingStore: createPairingStore({ filePath, masterKey }),
    approveOwner: async () => true,
    now: () => clock
  });
  const challenge = await first.requestPairing({ name: "Recovery phone" });
  assert.equal((await first.approvePairing({ requestId: challenge.requestId })).ok, true);
  const restartedBeforeClaim = createPairingManager({
    deviceStore,
    pairingStore: createPairingStore({ filePath, masterKey }),
    approveOwner: async () => true,
    now: () => clock
  });
  await assert.rejects(restartedBeforeClaim.claimCredential({
    requestId: challenge.requestId, pairingCode: challenge.pairingCode
  }), /simulated process loss/u);
  assert.ok(await storedDevices.getDevice(challenge.requestId));
  const encryptedState = await readFile(filePath, "utf8");
  assert.equal(encryptedState.includes(challenge.pairingCode), false);
  assert.equal(encryptedState.includes((await storedDevices.getDevice(challenge.requestId)).key), false);
  assert.equal(encryptedState.includes("Recovery phone"), false);
  clock += PAIRING_DEFAULT_TTL_MS + 60_000;

  const restarted = createPairingManager({
    deviceStore,
    pairingStore: createPairingStore({ filePath, masterKey }),
    approveOwner: async () => true,
    now: () => clock
  });
  const recovered = await restarted.claimCredential({
    requestId: challenge.requestId, pairingCode: challenge.pairingCode
  });
  assert.equal(recovered.ok, true);
  assert.equal(recovered.device.id, challenge.requestId);
  assert.equal((await storedDevices.listDevices()).length, 1);

  const retried = await restarted.claimCredential({
    requestId: challenge.requestId, pairingCode: challenge.pairingCode
  });
  assert.equal(retried.credential, recovered.credential);
  assert.equal(retried.device.id, recovered.device.id);
  assert.equal((await restarted.confirmClaim({ deviceId: recovered.device.id })).confirmed, true);
  assert.deepEqual(await restarted.claimCredential({
    requestId: challenge.requestId, pairingCode: challenge.pairingCode
  }), { ok: false, reason: "approval_not_ready_or_code_invalid" });
});

test("failed pairing-code attempts survive manager restart", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "bridge-pairing-attempts-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const masterKey = randomBytes(32).toString("base64url");
  const filePath = path.join(directory, "pairing.enc");
  const deviceStore = { async addDevice() { throw new Error("must not register"); }, async revokeDevice() { return true; } };
  const first = createPairingManager({
    deviceStore, pairingStore: createPairingStore({ filePath, masterKey }),
    approveOwner: async () => true
  });
  const challenge = await first.requestPairing({ name: "Attempt test" });
  await first.approvePairing({ requestId: challenge.requestId });
  for (let i = 0; i < 4; i++) {
    assert.equal((await first.claimCredential({ requestId: challenge.requestId, pairingCode: "00000000" })).ok, false);
  }
  const restarted = createPairingManager({
    deviceStore, pairingStore: createPairingStore({ filePath, masterKey }),
    approveOwner: async () => true
  });
  assert.equal((await restarted.claimCredential({ requestId: challenge.requestId, pairingCode: "00000000" })).ok, false);
  assert.deepEqual(await restarted.claimCredential({
    requestId: challenge.requestId, pairingCode: challenge.pairingCode
  }), { ok: false, reason: "approval_not_ready_or_code_invalid" });
});


test("recovery receipts retain the five-attempt limit and revoke a locked device", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "bridge-pairing-receipt-lockout-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const masterKey = randomBytes(32).toString("base64url");
  const filePath = path.join(directory, "pairing.enc");
  const devices = new Map();
  const deviceStore = {
    async addDevice({ id, name, key }) {
      const current = devices.get(id);
      if (current && (current.name !== name || current.key !== key)) throw new Error("conflict");
      devices.set(id, { id, name, key, status: "active" });
      return { id, name, status: "active" };
    },
    async revokeDevice(id) {
      const device = devices.get(id);
      if (!device || device.status !== "active") return false;
      device.status = "revoked";
      return true;
    }
  };
  const makeManager = () => createPairingManager({
    deviceStore, pairingStore: createPairingStore({ filePath, masterKey }),
    approveOwner: async () => true
  });
  const manager = makeManager();
  const challenge = await manager.requestPairing({ name: "Protected phone" });
  await manager.approvePairing({ requestId: challenge.requestId });
  assert.equal((await manager.claimCredential({
    requestId: challenge.requestId, pairingCode: challenge.pairingCode
  })).ok, true);
  const wrongCode = challenge.pairingCode === "00000000" ? "00000001" : "00000000";
  for (let i = 0; i < 4; i++) {
    assert.equal((await manager.claimCredential({ requestId: challenge.requestId, pairingCode: wrongCode })).ok, false);
  }
  const restarted = makeManager();
  assert.equal((await restarted.claimCredential({ requestId: challenge.requestId, pairingCode: wrongCode })).ok, false);
  assert.equal(devices.get(challenge.requestId).status, "revoked");
  assert.deepEqual(await restarted.claimCredential({
    requestId: challenge.requestId, pairingCode: challenge.pairingCode
  }), { ok: false, reason: "approval_not_ready_or_code_invalid" });
});


test("expires and revokes an unconfirmed completed pairing claim", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "bridge-pairing-expiry-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const masterKey = randomBytes(32).toString("base64url");
  const filePath = path.join(directory, "pairing.enc");
  let clock = Date.now();
  const devices = new Map();
  const deviceStore = {
    async addDevice({ id, name, key }) {
      devices.set(id, { id, name, key, status: "active" });
      return { id, name, status: "active" };
    },
    async revokeDevice(id) {
      const device = devices.get(id);
      if (!device || device.status !== "active") return false;
      device.status = "revoked";
      return true;
    }
  };
  const manager = createPairingManager({
    deviceStore, pairingStore: createPairingStore({ filePath, masterKey }),
    approveOwner: async () => true, now: () => clock
  });
  const challenge = await manager.requestPairing({ name: "Unconfirmed phone" });
  await manager.approvePairing({ requestId: challenge.requestId });
  assert.equal((await manager.claimCredential({
    requestId: challenge.requestId, pairingCode: challenge.pairingCode
  })).ok, true);
  clock += PAIRING_DEFAULT_TTL_MS + 1;
  await manager.listPending();
  assert.equal(devices.get(challenge.requestId).status, "revoked");
  assert.deepEqual(await manager.claimCredential({
    requestId: challenge.requestId, pairingCode: challenge.pairingCode
  }), { ok: false, reason: "approval_not_ready_or_code_invalid" });
});

test("expires an interrupted registration after its bounded recovery grace", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "bridge-pairing-registration-expiry-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const masterKey = randomBytes(32).toString("base64url");
  const filePath = path.join(directory, "pairing.enc");
  let clock = Date.now();
  const deviceStore = {
    async addDevice() { throw new Error("simulated crash before device persistence"); },
    async revokeDevice() { return false; }
  };
  const makeManager = () => createPairingManager({
    deviceStore, pairingStore: createPairingStore({ filePath, masterKey }),
    approveOwner: async () => true, now: () => clock
  });
  const first = makeManager();
  const challenge = await first.requestPairing({ name: "Interrupted phone" });
  await first.approvePairing({ requestId: challenge.requestId });
  await assert.rejects(first.claimCredential({
    requestId: challenge.requestId, pairingCode: challenge.pairingCode
  }), /simulated crash/u);
  clock += PAIRING_DEFAULT_TTL_MS * 2 + 1;
  const restarted = makeManager();
  assert.deepEqual(await restarted.claimCredential({
    requestId: challenge.requestId, pairingCode: challenge.pairingCode
  }), { ok: false, reason: "approval_not_ready_or_code_invalid" });
});


test("pairing vault refuses wrong keys and authenticated-data tampering", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "bridge-pairing-vault-integrity-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, "pairing.enc");
  const masterKey = randomBytes(32).toString("base64url");
  const store = createPairingStore({ filePath, masterKey });
  await store.transact(state => {
    state.pending.push({
      requestId: "integrity-test", name: "Integrity phone",
      codeHash: "a".repeat(43), createdAt: Date.now(),
      expiresAt: Date.now() + PAIRING_DEFAULT_TTL_MS, attempts: 0
    });
  });

  const wrongKeyStore = createPairingStore({
    filePath, masterKey: randomBytes(32).toString("base64url")
  });
  await assert.rejects(wrongKeyStore.read(state => state.pending.length), /authentication failed/u);

  const envelope = JSON.parse(await readFile(filePath, "utf8"));
  const first = envelope.ciphertext[0] === "A" ? "B" : "A";
  envelope.ciphertext = first + envelope.ciphertext.slice(1);
  await writeFile(filePath, JSON.stringify(envelope) + "\n", { mode: 0o600 });
  await assert.rejects(store.read(state => state.pending.length), /authentication failed/u);
});
