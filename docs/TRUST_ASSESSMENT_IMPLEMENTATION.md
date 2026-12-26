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


## Additional finance calculation slice

A pure unit-economics calculator is now included. It uses integer minor units to avoid floating-point money arithmetic, reports revenue, refunds, cost of sales, contribution profit, operating profit, net profit, cash received, cash costs paid, pending settlements, and receivables separately. Pending amounts are never counted as settled cash or profit.

It supports UGX (zero decimal places) and other explicitly supplied three-letter currency codes. It does not fetch bank/mobile-money data, infer tax obligations, reconcile source documents, or move funds. All results remain dependent on accurate inputs and accounting review.


## Additional ledger reconciliation slice

A deterministic reconciliation helper now compares owner-entered ledger rows with a supplied statement using exact external references, amount, currency, and direction. It separates matched rows, amount/direction/currency mismatches, duplicates, unmatched rows, and pending/void entries. Pending and void entries are excluded from settlement matching.

This is not an accounting database, does not authenticate provider statements, and does not fetch MTN MoMo, Airtel Money, or bank data. It never moves funds or changes ledger rows. Production reconciliation requires verified source documents, persistent audit records, duplicate controls, and provider-specific statement tests.
