import test from "node:test";
import assert from "node:assert/strict";
import { reconcileLedger } from "../src/ledger-reconciliation.mjs";

const ledger = [
  { id: "l1", accountId: "test-wallet", externalRef: "TX-001", amount: 10000, currency: "UGX", direction: "credit", status: "settled", occurredAt: "2026-12-01T10:00:00Z" },
  { id: "l2", accountId: "test-wallet", externalRef: "TX-002", amount: 2500, currency: "UGX", direction: "debit", status: "settled", occurredAt: "2026-12-02T10:00:00Z" },
  { id: "l3", accountId: "test-wallet", externalRef: "TX-003", amount: 7000, currency: "UGX", direction: "credit", status: "pending", occurredAt: "2026-12-03T10:00:00Z" },
  { id: "l4", accountId: "test-wallet", externalRef: "TX-004", amount: 500, currency: "UGX", direction: "debit", status: "void", occurredAt: "2026-12-04T10:00:00Z" }
];

const statement = [
  { id: "s1", externalRef: "TX-001", amount: 10000, currency: "UGX", direction: "credit", postedAt: "2026-12-01T10:01:00Z" },
  { id: "s2", externalRef: "TX-002", amount: 2000, currency: "UGX", direction: "debit", postedAt: "2026-12-02T10:01:00Z" },
  { id: "s3", externalRef: "TX-005", amount: 400, currency: "UGX", direction: "debit", postedAt: "2026-12-05T10:01:00Z" }
];

test("matches settled transactions and isolates pending, void, and statement exceptions", () => {
  const result = reconcileLedger(ledger, statement);
  assert.deepEqual(result.matched.map(x => x.ledgerId), ["l1"]);
  assert.deepEqual(result.amountMismatches.map(x => x.ledgerId), ["l2"]);
  assert.deepEqual(result.unmatchedStatement, ["s3"]);
  assert.deepEqual(result.pendingExcluded, ["l3"]);
  assert.deepEqual(result.voidExcluded, ["l4"]);
  assert.equal(result.reconciledCount, 1);
  assert.equal(result.exceptionCount, 2);
});

test("detects direction and currency mismatches separately", () => {
  const result = reconcileLedger(
    [{ ...ledger[0], externalRef: "A" }, { ...ledger[1], externalRef: "B" }],
    [
      { id: "s1", externalRef: "A", amount: 10000, currency: "UGX", direction: "debit", postedAt: "2026-12-01T10:01:00Z" },
      { id: "s2", externalRef: "B", amount: 2500, currency: "USD", direction: "debit", postedAt: "2026-12-02T10:01:00Z" }
    ]
  );
  assert.equal(result.directionMismatches.length, 1);
  assert.equal(result.currencyMismatches.length, 1);
});

test("flags duplicate external references and does not guess a match", () => {
  const result = reconcileLedger(
    [ledger[0], { ...ledger[0], id: "l1b" }],
    [statement[0]]
  );
  assert.deepEqual(result.duplicateExternalRefs, ["TX-001"]);
  assert.equal(result.matched.length, 0);
});

test("rejects malformed and non-unique transaction rows", () => {
  assert.throws(() => reconcileLedger([{ ...ledger[0], amount: 1.5 }], []), /positive integer/u);
  assert.throws(() => reconcileLedger([ledger[0], ledger[0]], []), /unique/u);
  assert.throws(() => reconcileLedger([], [{ ...statement[0], currency: "ugx" }]), /currency/u);
});
