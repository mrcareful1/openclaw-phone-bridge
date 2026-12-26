import test from "node:test";
import assert from "node:assert/strict";
import { assessTrustRisk, listRequiredTrustChecks } from "../src/trust-assessment.mjs";

const checks = (status = "verified") => listRequiredTrustChecks().map(id => ({
  id,
  status,
  evidenceIds: status === "unknown" ? [] : ["registry", "provider"]
}));

function sources() {
  return [
    {
      id: "registry",
      type: "official_registry",
      title: "Official company register entry",
      url: "https://registry.example.test/entity/123",
      retrievedAt: "2026-12-26T10:00:00Z",
      independent: true
    },
    {
      id: "provider",
      type: "provider_primary",
      title: "Provider terms and payout rules",
      url: "https://provider.example.test/terms",
      retrievedAt: "2026-12-26T10:05:00Z",
      independent: true
    },
    {
      id: "regulator",
      type: "regulator",
      title: "Regulator enforcement decision",
      url: "https://regulator.example.test/notices/456",
      retrievedAt: "2026-12-26T10:07:00Z",
      independent: true
    },
    {
      id: "offer",
      type: "party_supplied",
      title: "Promotional message from offer owner",
      url: "https://offer.example.test/promo",
      retrievedAt: "2026-12-26T10:06:00Z",
      independent: false
    }
  ];
}

function assessment(overrides = {}) {
  return {
    subject: "Example earning platform",
    checkedAt: "2026-12-26T10:10:00Z",
    sources: sources(),
    checks: checks(),
    findings: [],
    ...overrides
  };
}

test("returns verified-within-scope only after all six checks and independent sources", () => {
  const result = assessTrustRisk(assessment());
  assert.equal(result.decision, "verified_within_stated_scope");
  assert.equal(result.confidence, "high");
  assert.equal(result.action, "proceed_only_within_verified_scope");
});

test("does not treat absence of findings as proof when checks are unknown", () => {
  const result = assessTrustRisk(assessment({ checks: checks("unknown") }));
  assert.equal(result.decision, "insufficient_evidence");
  assert.equal(result.confidence, "low");
  assert.equal(result.action, "pause_and_independently_verify");
});

test("scores only independently verified indicators, not allegations", () => {
  const result = assessTrustRisk(assessment({
    findings: [
      {
        id: "f1",
        indicator: "guaranteed_returns",
        status: "alleged",
        evidenceIds: ["offer"],
        note: "Promotional message claims guaranteed returns."
      },
      {
        id: "f2",
        indicator: "credential_or_otp_request",
        status: "verified",
        evidenceIds: ["provider"],
        note: "Provider page explicitly requests a one-time code."
      }
    ]
  }));
  assert.equal(result.riskScore, 6);
  assert.equal(result.decision, "elevated_risk");
  assert.equal(result.allegations.length, 1);
  assert.equal(result.verifiedIndicators.length, 1);
});

test("rejects a verified indicator based only on party-supplied evidence", () => {
  assert.throws(() => assessTrustRisk(assessment({
    findings: [{
      id: "f1",
      indicator: "guaranteed_returns",
      status: "verified",
      evidenceIds: ["offer"],
      note: "Claim appears in promotional material."
    }]
  })), /independent evidence/u);
});

test("reserves confirmed-fraud outcome for an independent regulator determination", () => {
  const result = assessTrustRisk(assessment({
    findings: [{
      id: "f1",
      indicator: "authoritative_fraud_determination",
      status: "verified",
      determination: "final",
      evidenceIds: ["regulator"],
      note: "Regulator issued a final fraud determination."
    }]
  }));
  assert.equal(result.decision, "confirmed_fraud_by_authoritative_source");
  assert.throws(() => assessTrustRisk(assessment({
    findings: [{
      id: "f2",
      indicator: "authoritative_fraud_determination",
      status: "verified",
      determination: "final",
      evidenceIds: ["provider"],
      note: "Provider says a competitor is fraudulent."
    }]
  })), /regulator source/u);
});

test("rejects malformed, incomplete, and duplicate evidence", () => {
  assert.throws(() => assessTrustRisk(assessment({ checks: [] })), /all six/u);
  assert.throws(() => assessTrustRisk(assessment({ sources: [...sources(), sources()[0]] })), /unique/u);
  assert.throws(() => assessTrustRisk(assessment({
    sources: [{ ...sources()[0], url: "javascript:alert(1)" }]
  })), /HTTP\(S\)/u);
  assert.throws(() => assessTrustRisk(assessment({
    checks: checks("unknown").map((item, index) => index === 0
      ? { ...item, status: "verified", evidenceIds: ["offer"] } : item)
  })), /independent primary/u);
});
