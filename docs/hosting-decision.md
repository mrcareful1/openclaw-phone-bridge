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


## Android-only host candidates checked

### mithun50/openclaw-termux (standalone Flutter APK)

- MIT-licensed and has a standalone Flutter APK; its UI offers one-tap setup, gateway start/stop and a foreground service, so the owner would not need to type Termux commands.
- The app still runs Ubuntu through PRoot and installs OpenClaw inside that environment. Its ProcessManager binds the host `/proc` into the guest. It therefore does not remove the missing `/proc/self/ns/pid` compatibility condition seen in the current Android/PRoot recovery.
- The audited source does not include the guarded PID-namespace fallback from upstream PR #195664. Its latest published app tag is `v2026.11.28`; its setup installs the OpenClaw npm package dynamically rather than pinning the Android-tested Gateway build. The current OpenClaw npm release is `2026.12.20`, and direct source inspection of `v2026.12.20` confirms it still calls `readlinkSync("/proc/self/ns/pid")` without the proposed ENOENT fallback.
- Its Gateway configuration helper defaults `gateway.nodes.pairing.autoApproveLocal` to true when unset. That silently approves local node pairing and conflicts with this project's approval-first requirement. The Android manifest also declares `MANAGE_EXTERNAL_STORAGE`; the app's privacy policy says it is opt-in and should remain off.
- Its privacy policy states that the app does not collect analytics or telemetry, but that is a developer statement, not an independent security audit.

**Decision:** do not ask the owner to install it as-is. It would reintroduce the same PRoot class of issue and its local auto-approval default must be corrected first.

References:
- https://github.com/mithun50/openclaw-termux
- https://github.com/mithun50/openclaw-termux/releases/tag/v2026.11.28
- https://github.com/mithun50/openclaw-termux/blob/main/flutter_app/lib/services/gateway_service.dart
- https://github.com/mithun50/openclaw-termux/blob/main/docs/privacy-policy.html

### Yhoanes/openclaw-android

- Claims a native ARM64 Android Gateway with no Termux or PRoot and documents Android Keystore-backed token storage.
- Its public repository currently documents OpenClaw `v2026.11.13` / app `v2026.12.1-r1`, only a small public commit history, and a minimum 4 GB RAM requirement.
- Its repository license is BY-NC (non-commercial) with mandatory attribution. Commercial use, bundling or distribution requires written permission. That excludes it for this business deployment.
- Its documentation also describes custom native shims around PID-namespace and SQLite ownership behaviour; these would need a separate security review before any use.

**Decision:** do not install or adapt it for this project. Its license is incompatible with the intended business use, and the native ownership shims are not independently validated here.

References:
- https://github.com/Yhoanes/openclaw-android
- https://yhoanes.github.io/openclaw-android/
