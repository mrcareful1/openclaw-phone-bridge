# Evidence-based scam and trust assessment foundation

Status: initial deterministic triage engine; it does not browse or verify sources.

## Implemented

- Six mandatory due-diligence areas: operator identity, legal status, offer terms, revenue model, payout conditions, and regulator status.
- Evidence provenance with source type, URL, retrieval timestamp, and whether the source is independent.
- Verified, alleged, and unknown findings are kept separate. Allegations never add risk points.
- Weighted risk indicators and calibrated outputs: insufficient evidence, not verified, elevated risk, high risk, verified within stated scope, or confirmed fraud by an authoritative regulator source.
- A low score or missing warning is never treated as proof of safety.
- Every assessment carries limitations and a conservative action recommendation.

## Not implemented

- Live source discovery, URL fetching, domain intelligence, regulator-register integration, or source authenticity checks.
- Legal-entity identity resolution, sanctions screening, payment-wallet analysis, or document forensics.
- Persistent evidence vault, cryptographic source snapshots, or human review.
- Financial transactions, account access, wallet connections, or contacting any subject.

The caller must independently verify source authenticity and current status. This engine only classifies structured evidence already supplied to it; it must not be presented as an automated fraud verdict.
