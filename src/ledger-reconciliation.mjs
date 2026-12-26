const STATUSES = new Set(["settled", "pending", "void"]);
const DIRECTIONS = new Set(["credit", "debit"]);

function validateRows(rows, label, { statement = false } = {}) {
  if (!Array.isArray(rows) || rows.length > 100000) {
    throw new TypeError(`${label} must be an array of at most 100000 rows.`);
  }
  const ids = new Set();
  for (const [index, row] of rows.entries()) {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      throw new TypeError(`${label}[${index}] must be an object.`);
    }
    if (typeof row.id !== "string" || !row.id.trim() || row.id.length > 128 ||
        ids.has(row.id)) throw new TypeError(`${label} row IDs must be unique non-empty strings.`);
    ids.add(row.id);
    if (!Number.isSafeInteger(row.amount) || row.amount <= 0) {
      throw new TypeError(`${label}[${index}].amount must be a positive integer in minor units.`);
    }
    if (typeof row.currency !== "string" || !/^[A-Z]{3}$/u.test(row.currency)) {
      throw new TypeError(`${label}[${index}].currency must be a three-letter uppercase code.`);
    }
    if (!DIRECTIONS.has(row.direction)) throw new TypeError(`${label}[${index}].direction is invalid.`);
    if (typeof row.externalRef !== "string" || !row.externalRef.trim() || row.externalRef.length > 256) {
      throw new TypeError(`${label}[${index}].externalRef is required for reconciliation.`);
    }
    if (statement) {
      if (typeof row.postedAt !== "string" || !Number.isFinite(Date.parse(row.postedAt))) {
        throw new TypeError(`${label}[${index}].postedAt must be a valid date.`);
      }
    } else {
      if (!STATUSES.has(row.status)) throw new TypeError(`${label}[${index}].status is invalid.`);
      if (typeof row.accountId !== "string" || !row.accountId.trim() || row.accountId.length > 256) {
        throw new TypeError(`${label}[${index}].accountId is required.`);
      }
      if (typeof row.occurredAt !== "string" || !Number.isFinite(Date.parse(row.occurredAt))) {
        throw new TypeError(`${label}[${index}].occurredAt must be a valid date.`);
      }
    }
  }
}

function groupByRef(rows) {
  const map = new Map();
  for (const row of rows) {
    const group = map.get(row.externalRef) ?? [];
    group.push(row);
    map.set(row.externalRef, group);
  }
  return map;
}

/**
 * Reconciles an owner-maintained ledger against a supplied provider statement.
 * It does not connect to accounts or mutate either input.
 */
export function reconcileLedger(ledgerRows, statementRows) {
  validateRows(ledgerRows, "ledgerRows");
  validateRows(statementRows, "statementRows", { statement: true });

  const settled = ledgerRows.filter(row => row.status === "settled");
  const pendingExcluded = ledgerRows.filter(row => row.status === "pending");
  const voidExcluded = ledgerRows.filter(row => row.status === "void");
  const ledgerByRef = groupByRef(settled);
  const statementByRef = groupByRef(statementRows);
  const duplicateRefs = new Set([
    ...[...ledgerByRef].filter(([, rows]) => rows.length > 1).map(([ref]) => ref),
    ...[...statementByRef].filter(([, rows]) => rows.length > 1).map(([ref]) => ref)
  ]);

  const matched = [];
  const amountMismatches = [];
  const directionMismatches = [];
  const currencyMismatches = [];
  const unmatchedLedger = [];
  const unmatchedStatement = [];

  for (const row of settled) {
    const ledgerGroup = ledgerByRef.get(row.externalRef);
    const statementGroup = statementByRef.get(row.externalRef);
    if (duplicateRefs.has(row.externalRef)) continue;
    if (!statementGroup) {
      unmatchedLedger.push(row.id);
      continue;
    }
    const statement = statementGroup[0];
    if (row.currency !== statement.currency) {
      currencyMismatches.push({ ledgerId: row.id, statementId: statement.id, externalRef: row.externalRef });
    } else if (row.direction !== statement.direction) {
      directionMismatches.push({ ledgerId: row.id, statementId: statement.id, externalRef: row.externalRef });
    } else if (row.amount !== statement.amount) {
      amountMismatches.push({
        ledgerId: row.id,
        statementId: statement.id,
        externalRef: row.externalRef,
        ledgerAmount: row.amount,
        statementAmount: statement.amount,
        currency: row.currency
      });
    } else {
      matched.push({ ledgerId: row.id, statementId: statement.id, externalRef: row.externalRef });
    }
  }

  for (const row of statementRows) {
    if (!ledgerByRef.has(row.externalRef)) unmatchedStatement.push(row.id);
  }

  return Object.freeze({
    matched,
    amountMismatches,
    directionMismatches,
    currencyMismatches,
    duplicateExternalRefs: [...duplicateRefs],
    unmatchedLedger,
    unmatchedStatement,
    pendingExcluded: pendingExcluded.map(row => row.id),
    voidExcluded: voidExcluded.map(row => row.id),
    reconciledCount: matched.length,
    exceptionCount: amountMismatches.length + directionMismatches.length +
      currencyMismatches.length + duplicateRefs.size + unmatchedLedger.length + unmatchedStatement.length,
    limitations: [
      "Only settled ledger rows are compared with the supplied statement.",
      "Pending and void ledger rows are excluded and never treated as settled cash.",
      "Matching is based on exact external reference, amount, currency, and direction.",
      "This function does not prove that a statement is authentic or complete."
    ]
  });
}
