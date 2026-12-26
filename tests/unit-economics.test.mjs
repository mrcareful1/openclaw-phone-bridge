import test from "node:test";
import assert from "node:assert/strict";
import { calculateUnitEconomics } from "../src/unit-economics.mjs";

const base = {
  currency: "UGX",
  currencyDecimals: 0,
  basis: "actual",
  period: "2026-12",
  grossRevenue: 1000000,
  refunds: 50000,
  productCosts: 300000,
  fulfilmentCosts: 50000,
  platformFees: 20000,
  marketingSpend: 80000,
  operatingCosts: 100000,
  taxes: 0,
  cashReceived: 800000,
  cashCostsPaid: 400000,
  pendingSettlements: 150000,
  receivables: 50000
};

test("calculates revenue, contribution, operating profit, net profit and cash separately", () => {
  const result = calculateUnitEconomics(base);
  assert.equal(result.netRevenue, 950000);
  assert.equal(result.costOfSales, 370000);
  assert.equal(result.contributionProfit, 580000);
  assert.equal(result.operatingProfit, 400000);
  assert.equal(result.netProfit, 400000);
  assert.equal(result.netCashMovement, 400000);
  assert.equal(result.pendingSettlements, 150000);
  assert.equal(result.receivables, 50000);
  assert.equal(result.netProfitMargin, 400000 / 950000);
});

test("does not count pending settlements or receivables as settled cash", () => {
  const result = calculateUnitEconomics({
    ...base,
    cashReceived: 0,
    cashCostsPaid: 0,
    pendingSettlements: 500000,
    receivables: 300000
  });
  assert.equal(result.netCashMovement, 0);
  assert.equal(result.pendingSettlements, 500000);
  assert.equal(result.receivables, 300000);
});

test("supports estimates and non-UGX currencies without changing integer precision", () => {
  const result = calculateUnitEconomics({
    ...base,
    currency: "USD",
    currencyDecimals: 2,
    basis: "forecast",
    grossRevenue: 12500,
    refunds: 500
  });
  assert.equal(result.currency, "USD");
  assert.equal(result.grossRevenue, 12500);
  assert.equal(result.basis, "forecast");
});

test("rejects invalid currencies, negative values, fractions and impossible refunds", () => {
  assert.throws(() => calculateUnitEconomics({ ...base, currency: "ugx" }), /currency/u);
  assert.throws(() => calculateUnitEconomics({ ...base, refunds: -1 }), /non-negative/u);
  assert.throws(() => calculateUnitEconomics({ ...base, grossRevenue: 1.5 }), /safe integer/u);
  assert.throws(() => calculateUnitEconomics({ ...base, refunds: 1000001 }), /exceed/u);
});

test("reports cash reconciliation warning without altering profit", () => {
  const result = calculateUnitEconomics({
    ...base,
    cashReceived: 1200000
  });
  assert.match(result.cashReconciliationWarning, /exceeds gross revenue/u);
  assert.equal(result.netProfit, 400000);
});

test("rejects integer overflow", () => {
  assert.throws(() => calculateUnitEconomics({
    ...base,
    productCosts: Number.MAX_SAFE_INTEGER,
    fulfilmentCosts: 1
  }), /safe integer precision/u);
});
