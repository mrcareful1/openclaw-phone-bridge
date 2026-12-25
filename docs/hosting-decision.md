# OpenClaw Gateway hosting decision

**Audit date:** 2026-12-26  
**Decision status:** no deployment authorized; no qualifying always-on free host verified.

## Required properties

A host must:
- Run the OpenClaw Gateway continuously, not as a short-lived request handler.
- Accept the Gateway's WebSocket connection from the Android companion through a secure `wss://` endpoint.
- Preserve Gateway state, credentials and pairing data across restarts.
- Support a secure operator-controlled pairing and approval process.
- Have a verified no-cost allowance sufficient for continuous operation, with no surprise billing, trial-credit dependency or required paid upgrade.
- Be operable without requiring the owner to use Termux/Ubuntu commands.

## Account inspection

### Railway
The connected Railway workspace is on a trial with $5 credit. The existing `openclaw-recovery-lab` project contains an empty `diagnostics` environment and no services. No deployment was created. A deployment would consume trial credit, so this is not accepted as a permanent free host.

### Vercel
The connected Vercel team is on Hobby and has a linked project for `mrcareful1/mr-careful`. That is the separate Mr Careful AI project and is not to be changed or repurposed for OpenClaw.

Vercel Daemons are an interesting experimental option: they can run persistent pull-based processes on Hobby, but the team allowance is 5 active CPU-hours and 420 GB-hours of provisioned memory per month. A 1 GiB daemon consumes the memory allowance in about 17.5 days. Daemons cannot accept inbound HTTP/TCP and do not have persistent local storage. They therefore cannot serve as the sole native OpenClaw Gateway endpoint without additional proxy and persistence infrastructure, and their free quota is not enough for month-long continuous operation.

Vercel Functions are also unsuitable as the Gateway process: Hobby invocation duration is capped at 300 seconds.

### Google Cloud Free Tier
Google documents one always-free e2-micro VM in selected US regions, but the Free Tier requires an active Cloud Billing account; usage beyond the free allowance is billable, and trial resources are stopped when the free trial closes unless the account is upgraded. This does not meet the current no-payment/no-paid-account constraint without inspecting an existing billing account, and no Google Cloud account or billing resource was created.

### GitHub Actions
Suitable for CI, tests and bounded jobs only. It is not an always-on Gateway host.

### Oracle Always Free
Could provide a conventional Linux VM, but Oracle's official signup instructions require a credit/debit card for identity verification and may place a temporary authorization hold. This conflicts with the owner's no-payment-method requirement. No account, card, VM or resource was created. Do not pursue this route unless the owner changes that constraint.

## Decision

There is currently no verified, no-cost, always-on Gateway host in the connected accounts. Continue repository-level engineering and safe diagnostics. Do not deploy to Railway, consume trial credits, create a paid account, add a payment method, modify the separate Mr Careful AI Vercel project, or expose a Gateway publicly.

The next viable route must meet all required properties above before deployment is considered. If none exists without payment or owner-side device commands, report that as the actual hosting blocker rather than disguising a time-limited trial as free hosting.

## Official references

- OpenClaw Android companion: https://docs.openclaw.ai/platforms/android
- Vercel Daemons: https://vercel.com/kb/guide/vercel-daemons
- Vercel Hobby limits: https://vercel.com/docs/plans/hobby
- Vercel Function limits: https://vercel.com/docs/functions/limitations
- Oracle Free Tier signup: https://docs.oracle.com/en-us/iaas/Content/GSG/Tasks/signingup_topic-Sign_Up_for_Free_Oracle_Cloud_Promotion.htm

- Google Cloud Free Tier: https://docs.cloud.google.com/free/docs/free-cloud-features
- Oracle payment verification requirement: https://docs.oracle.com/en-us/iaas/Content/GSG/Tasks/signingup_topic-Sign_Up_for_Free_Oracle_Cloud_Promotion.htm
