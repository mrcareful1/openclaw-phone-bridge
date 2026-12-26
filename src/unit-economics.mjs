const MONEY_FIELDS = [
  "grossRevenue",
  "refunds",
  "productCosts",
  "fulfilmentCosts",
  "platformFees",
  "marketingSpend",
  "operatingCosts",
  "taxes",
  "cashReceived",
  "cashCostsPaid",
  "pendingSettlements",
  "receivables"
];

function amount(value, field) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${field} must be a non-negative safe integer in currency minor units.`);
  }
  return value;
}

function sum(values, label) {
  const result = values.reduce((total, value) => total + value, 0);
  if (!Number.isSafeInteger(result)) throw new RangeError(`${label} exceeds safe integer precision.`);
  return result;
}

/**
 * Calculates a transparent, single-period business snapshot.
 * All money inputs are integer minor units (UGX uses 0 decimal places).
 * Pending settlements and receivables are reported separately, never counted
 * as settled cash or net profit.
 */
export function calculateUnitEconomics(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("Financial snapshot must be an object.");
  }
  if (typeof input.currency !== "string" || !/^[A-Z]{3}$/u.test(input.currency)) {
    throw new TypeError("currency must be a three-letter uppercase code.");
  }
  if (!Number.isInteger(input.currencyDecimals) ||
      input.currencyDecimals < 0 || input.currencyDecimals > 4) {
    throw new TypeError("currencyDecimals must be an integer from 0 to 4.");
  }
  if (!["actual", "estimate", "forecast"].includes(input.basis)) {
    throw new TypeError("basis must be actual, estimate, or forecast.");
  }
  if (typeof input.period !== "string" || !input.period.trim() || input.period.length > 80) {
    throw new TypeError("period must be a non-empty label of at most 80 characters.");
  }

  const values = {};
  for (const field of MONEY_FIELDS) values[field] = amount(input[field] ?? 0, field);

  const netRevenue = values.grossRevenue - values.refunds;
  if (netRevenue < 0) throw new RangeError("Refunds cannot exceed gross revenue.");

  const costOfSales = sum([
    values.productCosts, values.fulfilmentCosts, values.platformFees
  ], "cost of sales");
  const contributionProfit = netRevenue - costOfSales;
  const operatingProfit = contributionProfit - values.marketingSpend - values.operatingCosts;
  const netProfit = operatingProfit - values.taxes;
  const totalCosts = sum([
    values.refunds, values.productCosts, values.fulfilmentCosts,
    values.platformFees, values.marketingSpend, values.operatingCosts, values.taxes
  ], "total costs");
  const netCashMovement = values.cashReceived - values.cashCostsPaid;

  return Object.freeze({
    currency: input.currency,
    currencyDecimals: input.currencyDecimals,
    basis: input.basis,
    period: input.period,
    grossRevenue: values.grossRevenue,
    refunds: values.refunds,
    netRevenue,
    productCosts: values.productCosts,
    fulfilmentCosts: values.fulfilmentCosts,
    platformFees: values.platformFees,
    costOfSales,
    contributionProfit,
    contributionMargin: netRevenue === 0 ? null : contributionProfit / netRevenue,
    marketingSpend: values.marketingSpend,
    operatingCosts: values.operatingCosts,
    operatingProfit,
    taxes: values.taxes,
    netProfit,
    netProfitMargin: netRevenue === 0 ? null : netProfit / netRevenue,
    totalCosts,
    cashReceived: values.cashReceived,
    cashCostsPaid: values.cashCostsPaid,
    netCashMovement,
    pendingSettlements: values.pendingSettlements,
    receivables: values.receivables,
    cashReconciliationWarning: values.cashReceived > values.grossRevenue
      ? "Cash received exceeds gross revenue; reconcile opening balances, prior-period receipts, or data entry."
      : null,
    limitations: [
      "All monetary amounts are integer minor units in the stated currency.",
      "Pending settlements and receivables are not included in settled cash or profit.",
      "This is a period calculation, not a complete accounting statement or tax filing.",
      "Actual results require source-document and transaction reconciliation."
    ]
  });
}
