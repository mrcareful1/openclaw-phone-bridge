# OpenClaw Phone Bridge

A free-first, self-hosted bridge for connecting an Android phone to an OpenClaw Gateway while keeping the Gateway under the owner's control.

## Project status

This repository is the source workspace for a secure Android companion connection. Implementation must be validated against the actual Gateway host and Android client before any feature is described as working.

## Design goals

- Keep the Gateway owner-controlled; prefer a supported host that can remain available without requiring the owner to operate a terminal.
- Prefer loopback connectivity on the same device and private-network connectivity for trusted remote devices.
- Never expose the Gateway publicly without authenticated transport and explicit owner approval.
- Keep credentials, pairing secrets, tokens, private keys, and personal data out of source control.
- Preserve OpenClaw's native device pairing and approval model.
- Avoid paid hosting, subscriptions, and API dependencies by default.
- Make reconnects and background operation observable without bypassing Android lifecycle or security controls.

## Initial architecture

1. **Gateway host** — OpenClaw Gateway runs on a supported, continuously available Linux, macOS, or Windows/WSL2 host. It listens on loopback by default.
2. **Android companion** — the official OpenClaw Android app connects to the Gateway as a paired node; it does not host the Gateway itself.
3. **Private transport** — use a secure, authenticated route such as Tailscale Serve (`wss://`) for remote access. Never expose an unauthenticated public endpoint.
4. **Control and pairing** — device identity, pairing, and approvals remain governed by OpenClaw; the bridge must not silently approve devices or messages.

**Important platform boundary:** OpenClaw's official Android documentation describes Android as a companion node and requires the Gateway to run on macOS, Linux, or Windows/WSL2. The previous Termux/Ubuntu-on-Android hosting assumption is therefore not the supported architecture. The Termux namespace workaround remains an experimental recovery path only; it is not the default plan.

## Current known constraint

The previously attempted Termux/PRoot Gateway startup encountered PID-namespace ownership detection failures. Do not delete OpenClaw state, bypass ownership checks, or claim the Gateway is operational until startup is verified. Because Android is officially a companion-node platform, prioritise a supported external Gateway host rather than asking the owner to keep repairing the phone-side runtime.

## Security rules

- Do not commit secrets or real configuration files.
- Use environment variables or local, ignored configuration for secrets.
- Do not log message contents, tokens, or private identifiers by default.
- Do not weaken Gateway authentication, device pairing, or owner approval.
- No production deployment or external exposure without explicit owner approval.

## Development sequence

1. Select a Gateway host that meets the owner's zero-cost and availability requirements.
2. Establish the Gateway with authentication and persistent state on that supported host.
3. Pair the Android companion using OpenClaw's native pairing and approval flow.
4. Add reconnect handling, health checks, and clear diagnostics.
5. Test chat readiness and device-node connectivity before declaring readiness.

## License

Not yet selected. No license is granted by this README.

## Local diagnostics

The repository includes a dependency-free loopback checker:

```sh
npm run check:gateway
npm test
```

The checker probes OpenClaw's documented `/healthz`, `/startupz`, and `/readyz` endpoints on `127.0.0.1` only. It does not send credentials, contact remote hosts, or change Gateway state. A successful `/healthz` alone is not proof that the Gateway can accept chats; readiness is determined by `/readyz`.

Optional environment settings:

- `OPENCLAW_GATEWAY_PORT` (default `18789`)
- `OPENCLAW_CHECK_TIMEOUT_MS` (default `2500`, accepted range 100–30000)

The test suite covers invalid-input handling, loopback readiness behavior, and the read-only diagnostic's structured output. Passing CI on standard Linux does not substitute for running the namespace probe inside the target Android/Termux environment.
## Android namespace compatibility finding (2026-12-25)

A current upstream report reproduces a second, distinct Android failure mode: when both stat and readlink of /proc/self/ns/pid return ENOENT, a self-owned sqlite-maintenance lease can be rejected by its own heartbeat worker. This is distinct from the older PRoot case where readlink succeeds but stat fails.

Relevant upstream tracking:
- https://github.com/openclaw/openclaw/issues/194345 documents the missing-PID-namespace maintenance lease refusal and security constraints.
- https://github.com/openclaw/openclaw/issues/171385 documents the earlier PRoot namespace-probe regression; its readlink fix was merged as #174974.
- https://github.com/openclaw/openclaw/pull/195664 proposes the kernel-without-PID-namespaces sentinel fix. As checked on 2026-12-25, this PR is still open and unmerged; do not assume it exists in the installed CLI.
- https://github.com/openclaw/openclaw/pull/212344 is a separate, merged fix for a child metadata read rejecting its own registered offline-maintenance owner when PRoot hides PID namespace links. It does not establish that Gateway startup on this device is fixed.

Do not delete SQLite files, WAL/SHM files, owner records, or lock files; do not kill an unknown PID; do not set an undocumented bypass; and do not treat matching numeric PIDs as proof of ownership. Missing namespace identity must remain distinguishable from a verified shared namespace.

The safe next diagnostic is read-only: establish whether /proc/self/ns/pid exists and whether readlink/stat fail with ENOENT or another error, then capture the exact OpenClaw version and bounded Gateway/maintenance error. Any compatibility patch must preserve refusal of a second live Gateway and must be validated against the upstream ownership tests before use.

The original Android state has not been modified by this repository work.

## Read-only Android namespace diagnostic

Run `npm run diagnose:android` in the same Termux/Ubuntu environment where OpenClaw runs. It reports the OpenClaw version and whether `/proc/self/ns/pid` can be read and stat'ed. It does not open the OpenClaw state directory, inspect SQLite files, change configuration, or start/stop processes.

An absent PID namespace link is consistent with the Android kernel issue tracked upstream in [#194345](https://github.com/openclaw/openclaw/issues/194345). The proposed upstream sentinel fix remains a separate change and must not be assumed present in an installed release until verified. Never treat a missing link as proof that two processes share a namespace, and never bypass live-owner refusal.


### Release-source verification (2026-12-25)

The installed CLI was previously reported as 2026.12.18. Source inspection of both tags `v2026.12.18` and `v2026.12.20` shows `readGatewayLockProcessNamespace()` still reads `/proc/self/ns/pid` directly and returns an unknown identity when that read fails. The sentinel proposal in #195664 is not present in either tag. Updating from .18 to .20 is therefore not a verified remedy for a kernel where the PID namespace link is absent.

The separate #212344 maintenance-child metadata fix is merged (merge commit `1931986f737f1056a0d6cf2374d72e9a1a4e9cba`) and is an ancestor of `v2026.12.18`. It addresses a narrower PRoot metadata-read path; it does not establish that Gateway startup succeeds on this device.

The bridge checker and its automated tests are validated on ordinary Linux CI only. The Android/Termux diagnostic still requires execution in the owner's actual OpenClaw environment. No phone-side result is claimed.


### Upstream patch evidence update (2026-12-25)

PR #195664 remains open and unmerged. Its proposed change is narrowly guarded: only an `ENOENT` from `/proc/self/ns/pid` combined with a present, stat-able `/proc/self/ns` directory records the shared-namespace sentinel. Other errors such as `EACCES`, or a missing `/proc/self/ns`, remain unknown/unreadable. The PR adds tests for same-boot owner classification, reboot/dead-owner classification, and both negative guards.

The PR discussion now includes a separate Android 16 / PRoot real-device report: the equivalent patch completed Doctor maintenance, brought the Gateway to ready, and still refused a second live Gateway. This is stronger evidence than a source-only hypothesis, but it is not an official merged release and was tested on one device with a locally patched bundle.

The bridge diagnostic now reports the exact filesystem precondition separately: both `readlink` and `stat` of `/proc/self/ns/pid` must return `ENOENT`, while `/proc/self/ns` must stat as a directory. A matching result establishes patch applicability, not that the installed bundle is patched. No installed OpenClaw files or state are modified by this diagnostic.


## Reversible Android namespace compatibility patch

For the previously reported OpenClaw CLI version `2026.12.18`, the repository includes a narrowly scoped patch utility based on upstream PR [#195664](https://github.com/openclaw/openclaw/pull/195664). It changes only the installed Gateway namespace-probe JavaScript module. It does not edit the upstream package source repository, Gateway configuration, credentials, state directory, SQLite files, WAL/SHM files, or ownership records.

The utility is deliberately conservative:

- It accepts only the source-audited package versions `2026.12.18` and `2026.12.20`; all other versions are refused.
- It refuses if the exact expected source expression is absent or ambiguous.
- Its default mode is a dry run; `--apply` is required to write.
- It creates a timestamped backup before writing and syntax-checks a temporary file before atomic replacement.
- It preserves the upstream safety guard: only `ENOENT` for the PID namespace link plus an existing `/proc/self/ns` directory permits the shared-namespace sentinel. Permission errors and missing procfs remain unverifiable.
- It does not restart OpenClaw. A restart and Gateway readiness check remain separate, deliberate steps.

From a checkout of this repository inside the same Termux/Ubuntu environment as the global OpenClaw install:

```sh
node scripts/apply-android-namespace-fix.mjs
node scripts/apply-android-namespace-fix.mjs --apply
```

The first command only reports what would be changed. Run the second only if the dry-run identifies the expected package and file. To roll back, restore the exact backup path printed by the patcher over the patched `gateway-lock-payload.js` while OpenClaw is stopped. Do not delete or alter any Gateway state or lock files as part of rollback.

This patch utility is not yet verified against the actual installed package on the owner's phone. Linux CI validates the transformation against a synthetic source fixture; the target device must still confirm the exact installed bundle path and source shape before application.


## Supported Gateway hosting decision

The owner has explicitly ruled out paid hosting and does not want to operate Termux/Ubuntu commands. These constraints rule out treating a temporary development container as an always-on production Gateway.

- GitHub Codespaces includes a limited monthly free compute allowance (120 hours for personal Free accounts), so it is not a dependable 24/7 host.
- Render's free web services spin down after inactivity and may restart; persistent disks and workers require paid compute, so this is not a suitable always-on Gateway host.
- Any alternative must be checked for actual always-on behaviour, persistent storage, account/payment requirements, resource limits, and secure WebSocket support before deployment.
- No host has been selected or deployed. No payment method, subscription, production deployment, or public Gateway exposure is authorised.

Official platform references:
- Android companion role and supported Gateway hosts: https://docs.openclaw.ai/platforms/android
- Gateway remote access and secure WebSocket requirements: https://docs.openclaw.ai/platforms/android#connection-runbook
- GitHub Codespaces free quota and billing boundary: https://docs.github.com/en/billing/concepts/product-billing/github-codespaces
- Render free service sleep and persistent-disk limits: https://render.com/docs/free


### Free-hosting feasibility audit (2026-12-26)

The connected accounts and current product limits were inspected read-only. No deployment or billing change was made.

| Candidate | Verified constraint | Decision |
|---|---|---|
| Railway recovery project | The connected workspace is on a trial with $5 credit, not a confirmed permanent free allowance. The existing `openclaw-recovery-lab` project has one empty diagnostics environment and no services. | Do not deploy: it would consume trial credit and is not a durable free-hosting commitment. |
| Vercel Hobby Daemons | Public beta is available on Hobby, but the whole team receives 5 active CPU-hours and 420 GB-hours of provisioned memory per month. A continuously running 1 GiB instance consumes 420 GB-hours in about 17.5 days. Daemons cannot accept inbound HTTP/TCP and have no persistent local storage. | Not suitable as the sole OpenClaw Gateway host. |
| Vercel Functions | Hobby functions have a 300-second maximum invocation duration. They are request-scoped and are not a persistent Gateway process. | Not a Gateway host. |
| GitHub Actions | CI runners are finite jobs, not an always-on host or persistent WebSocket endpoint. | Use for tests/builds only. |
| GratisVPS | Advertises a no-card 2 vCPU / 2 GB / 40 GB VM for one year, but has no uptime guarantee or support commitment and deletes the VM/data at term end. | Possible staging only after owner approval; not accepted for live business data. |
| Tailscale Personal | Free Serve/MagicDNS provides private HTTPS/WSS, but the Personal plan is restricted to non-commercial use. | Not permitted for this business workload. |
| NetBird Cloud Free | €0 plan supports 5 users / 100 machines, WireGuard peer mesh, Private DNS and reverse proxy. The hosted proxy is beta and its terms restrict resale/commercial exploitation; HTTP mode terminates TLS. | Preferred private-mesh transport; use peer-to-peer mode with end-to-end TLS. Hosted proxy only for synthetic-data tests until legal terms are clarified. |
| Oracle Always Free | Potentially suitable compute, but Oracle's official signup requires a credit/debit card for identity verification and may place a temporary authorization hold. This conflicts with the owner's no-payment-method requirement. No account, card or VM was created. | Not approved or assumed available. |

The connected Vercel Hobby team currently has a Git-linked project for the separate `mrcareful1/mr-careful` repository. That project is explicitly out of scope for this OpenClaw bridge and must not be repurposed or modified.

**Current decision:** NetBird Cloud Free plus DuckDNS provides a promising no-cost private-network/TLS path. No verified, no-cost, always-on compute host is available in the inspected connected accounts. Keep the bridge repository and diagnostics work moving, but do not create a service, deploy, consume trial credits, add a payment method, or expose a Gateway publicly merely to make the project appear live.

Official references:
- https://vercel.com/kb/guide/vercel-daemons
- https://vercel.com/docs/plans/hobby
- https://vercel.com/docs/functions/limitations
- https://docs.openclaw.ai/platforms/android
- https://docs.oracle.com/en-us/iaas/Content/GSG/Tasks/signingup_topic-Sign_Up_for_Free_Oracle_Cloud_Promotion.htm
