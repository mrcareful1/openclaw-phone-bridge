const REQUIRED_CHECKS = Object.freeze([
  "operator_identity",
  "legal_status",
  "offer_terms",
  "revenue_model",
  "payout_conditions",
  "regulator_status"
]);

const SOURCE_TYPES = new Set([
  "official_registry", "regulator", "provider_primary",
  "independent_reporting", "party_supplied", "other"
]);

const TRUSTED_SOURCE_TYPES = new Set([
  "official_registry", "regulator", "provider_primary", "independent_reporting"
]);

const INDICATORS = Object.freeze({
  guaranteed_returns: 4,
  advance_fee_to_unlock_job_or_payout: 4,
  credential_or_otp_request: 6,
  seed_phrase_or_private_key_request: 8,
  remote_access_request: 5,
  recruitment_driven_revenue: 5,
  withdrawal_restriction_or_unexplained_delay: 4,
  impersonation_or_lookalike_domain: 6,
  pressure_or_secrecy_tactic: 2,
  unverifiable_operator_identity: 3,
  unusual_or_untraceable_payment_rail: 3,
  authoritative_fraud_determination: 0
});

function assertObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object.`);
  }
}

function assertText(value, label, max = 1000) {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new TypeError(`${label} must be a non-empty string of at most ${max} characters.`);
  }
}

function parseDate(value, label) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
    throw new TypeError(`${label} must be a valid ISO date/time.`);
  }
}

function trustedSource(source) {
  return source.independent === true && TRUSTED_SOURCE_TYPES.has(source.type);
}

function validateSource(source, index) {
  const label = `sources[${index}]`;
  assertObject(source, label);
  assertText(source.id, `${label}.id`, 100);
  if (!SOURCE_TYPES.has(source.type)) throw new TypeError(`${label}.type is unsupported.`);
  assertText(source.title, `${label}.title`, 300);
  let url;
  try { url = new URL(source.url); } catch {
    throw new TypeError(`${label}.url must be an HTTP(S) URL.`);
  }
  if (!["https:", "http:"].includes(url.protocol)) {
    throw new TypeError(`${label}.url must be an HTTP(S) URL.`);
  }
  parseDate(source.retrievedAt, `${label}.retrievedAt`);
  if (typeof source.independent !== "boolean") {
    throw new TypeError(`${label}.independent must be boolean.`);
  }
  if (source.type === "party_supplied" && source.independent) {
    throw new TypeError("Party-supplied material cannot be marked independent.");
  }
  return source;
}

/**
 * Produces a cautious, evidence-scoped triage assessment.
 * It does not browse, authenticate sources, or make a legal finding.
 */
export function assessTrustRisk(input) {
  assertObject(input, "assessment");
  assertText(input.subject, "subject", 300);
  parseDate(input.checkedAt, "checkedAt");
  if (!Array.isArray(input.sources) || input.sources.length > 100) {
    throw new TypeError("sources must be an array with at most 100 entries.");
  }
  if (!Array.isArray(input.checks) || input.checks.length !== REQUIRED_CHECKS.length) {
    throw new TypeError("checks must contain all six required due-diligence areas.");
  }
  if (!Array.isArray(input.findings) || input.findings.length > 100) {
    throw new TypeError("findings must be an array with at most 100 entries.");
  }

  const sources = new Map();
  input.sources.forEach((source, index) => {
    validateSource(source, index);
    if (sources.has(source.id)) throw new TypeError("Source IDs must be unique.");
    sources.set(source.id, source);
  });

  const verifiedSourceIds = new Set();
  const checkMap = new Map();
  for (const check of input.checks) {
    assertObject(check, "check");
    if (!REQUIRED_CHECKS.includes(check.id) || checkMap.has(check.id)) {
      throw new TypeError("Check IDs must be unique required due-diligence areas.");
    }
    if (!["verified", "not_verified", "unknown"].includes(check.status)) {
      throw new TypeError("Check status is unsupported.");
    }
    if (!Array.isArray(check.evidenceIds)) throw new TypeError("Check evidenceIds must be an array.");
    const linked = check.evidenceIds.map(id => sources.get(id));
    if (linked.some(source => !source)) throw new TypeError("A check references an unknown source.");
    const hasTrusted = linked.some(trustedSource);
    if (check.status === "verified" && !hasTrusted) {
      throw new TypeError("A verified check requires independent primary or credible evidence.");
    }
    if (check.status !== "unknown" && linked.length === 0) {
      throw new TypeError("A non-unknown check must reference evidence.");
    }
    linked.filter(trustedSource).forEach(source => verifiedSourceIds.add(source.id));
    checkMap.set(check.id, { id: check.id, status: check.status, evidenceIds: [...check.evidenceIds] });
  }
  if (checkMap.size !== REQUIRED_CHECKS.length) {
    throw new TypeError("Every required due-diligence area must be present.");
  }

  let score = 0;
  const verifiedIndicators = [];
  const allegations = [];
  let authoritativeFraud = false;
  const seenFindingIds = new Set();

  for (const finding of input.findings) {
    assertObject(finding, "finding");
    assertText(finding.id, "finding.id", 100);
    if (seenFindingIds.has(finding.id)) throw new TypeError("Finding IDs must be unique.");
    seenFindingIds.add(finding.id);
    if (!Object.hasOwn(INDICATORS, finding.indicator)) {
      throw new TypeError("Finding indicator is unsupported.");
    }
    if (!["verified", "alleged", "unknown"].includes(finding.status)) {
      throw new TypeError("Finding status is unsupported.");
    }
    assertText(finding.note, "finding.note", 1000);
    if (!Array.isArray(finding.evidenceIds)) throw new TypeError("finding.evidenceIds must be an array.");
    const linked = finding.evidenceIds.map(id => sources.get(id));
    if (linked.some(source => !source)) throw new TypeError("A finding references an unknown source.");
    if (finding.status === "verified" && !linked.some(trustedSource)) {
      throw new TypeError("A verified risk indicator requires independent evidence.");
    }
    if (finding.status === "alleged") {
      allegations.push({ id: finding.id, indicator: finding.indicator, note: finding.note });
      continue;
    }
    if (finding.status !== "verified") continue;

    if (finding.indicator === "authoritative_fraud_determination") {
      if (finding.determination !== "final") {
        throw new TypeError("A fraud determination must be explicitly final.");
      }
      const supported = linked.some(source =>
        source.type === "regulator" && source.independent === true);
      if (!supported) {
        throw new TypeError("A confirmed-fraud determination requires an independent regulator source.");
      }
      authoritativeFraud = true;
      verifiedIndicators.push({
        id: finding.id,
        indicator: finding.indicator,
        weight: 0,
        evidenceIds: [...finding.evidenceIds],
        note: finding.note
      });
      continue;
    }

    const weight = INDICATORS[finding.indicator];
    score += weight;
    verifiedIndicators.push({
      id: finding.id,
      indicator: finding.indicator,
      weight,
      evidenceIds: [...finding.evidenceIds],
      note: finding.note
    });
  }

  const cappedScore = Math.min(100, score);
  const highRisk = cappedScore >= 10;
  const mediumRisk = cappedScore >= 5;
  const allChecksVerified = [...checkMap.values()].every(check => check.status === "verified");
  const anyCheckNotVerified = [...checkMap.values()].some(check => check.status === "not_verified");
  const confidence = verifiedSourceIds.size >= 2 && allChecksVerified ? "high" :
    verifiedSourceIds.size >= 1 ? "moderate" : "low";

  let decision;
  if (authoritativeFraud) decision = "confirmed_fraud_by_authoritative_source";
  else if (highRisk) decision = "high_risk";
  else if (mediumRisk) decision = "elevated_risk";
  else if (allChecksVerified && !anyCheckNotVerified && verifiedSourceIds.size >= 2) {
    decision = "verified_within_stated_scope";
  } else if (anyCheckNotVerified) decision = "not_verified";
  else decision = "insufficient_evidence";

  return Object.freeze({
    subject: input.subject,
    checkedAt: input.checkedAt,
    decision,
    riskScore: cappedScore,
    confidence,
    requiredChecks: [...checkMap.values()],
    verifiedIndicators,
    allegations,
    unknowns: [...checkMap.values()].filter(check => check.status === "unknown").map(check => check.id),
    verifiedSourceCount: verifiedSourceIds.size,
    action: decision === "confirmed_fraud_by_authoritative_source" || decision === "high_risk" ||
      decision === "elevated_risk" || decision === "not_verified" || decision === "insufficient_evidence"
      ? "pause_and_independently_verify"
      : "proceed_only_within_verified_scope",
    limitations: [
      "This assessment is only as reliable as the supplied evidence and source verification.",
      "A low score or absence of a warning is not proof of safety.",
      "Allegations and unknowns are not treated as verified facts.",
      "This output is not a legal determination."
    ]
  });
}

export function listRequiredTrustChecks() {
  return [...REQUIRED_CHECKS];
}
