# OpenClaw Phone Bridge

A free-first, owner-controlled connection foundation for using an Android phone as an OpenClaw companion node.

## Current architecture

- **Gateway host:** a supported Linux, macOS, or Windows (WSL2) machine runs OpenClaw Gateway and owns its state.
- **Android phone:** the official OpenClaw Android app connects to that Gateway as a companion node. Android is not the Gateway host in this architecture.
- **Connection:** use loopback on the same machine, a trusted private LAN, or an authenticated TLS connection such as Tailscale Serve. Never expose an unauthenticated Gateway port.
- **Trust:** OpenClaw device pairing and owner approval remain in force. The bridge must not silently approve devices, messages, or permissions.

See the [official Android support documentation](https://docs.openclaw.ai/platforms/android) and [Linux server guide](https://docs.openclaw.ai/vps.md).

## Project status and constraints

This repository is a development foundation, not a deployed service. No Gateway host has been selected or provisioned. No account, payment method, production deployment, phone state, or Gateway database has been changed by this repository work.

The active implementation must remain host-independent until a suitable host is verified. The hosting requirement is a persistent, always-on runtime with durable local storage, secure outbound/inbound connectivity, and no mandatory payment method or paid subscription. A free web service that sleeps, has ephemeral storage, or prohibits background daemons is not a Gateway host.

The connected Railway workspace is a trial with limited credit, not a permanent free host. The connected Vercel Hobby project belongs to the separate `mrcareful1/mr-careful` project and must not be repurposed or mixed into this OpenClaw project.

## Security rules

- Keep credentials, pairing secrets, tokens, private keys, and personal data out of source control.
- Do not log message contents, tokens, or private identifiers by default.
- Preserve Gateway authentication, device pairing, and owner approval.
- Use private networking or authenticated TLS for remote access.
- Treat the Gateway state directory and backups as credentials.
- Do not use network filesystems such as NFS/SMB/CIFS for the Gateway SQLite state.
- No production deployment, paid resource, or public exposure without explicit owner approval.

## Verified code in this repository

The dependency-free Gateway diagnostic probes `/healthz`, `/startupz`, and `/readyz` on loopback only. It does not contact remote hosts, record response bodies, or change Gateway state. Readiness is determined by `/readyz`, not by a successful health check alone.

The automated tests validate the diagnostic's input handling, loopback behavior, and structured output on standard Linux CI. Passing CI does not prove that a Gateway is running or that an Android device is paired.

## Legacy Android/Termux investigation — archived

The earlier attempt to run Gateway directly inside Termux/Ubuntu on Android encountered OpenClaw startup failures associated with PID-namespace ownership detection and SQLite maintenance leases. This investigation is retained only as historical engineering evidence. It is **not** the active deployment path, and no phone-side fix is claimed.

The repository still contains the following legacy utilities for reproducibility and historical testing:

- `scripts/diagnose-android-namespace.mjs` — read-only namespace diagnostic.
- `scripts/apply-android-namespace-fix.mjs` — narrowly scoped patch utility based on an unmerged upstream proposal.

These utilities are not part of the current companion-node setup. Do not run the patch utility as part of this project’s active workflow, and do not modify or delete OpenClaw state, SQLite, WAL/SHM, lock, or owner files to work around the old issue.

Historical upstream references:
- [OpenClaw issue #194345](https://github.com/openclaw/openclaw/issues/194345) — missing PID-namespace link and maintenance lease refusal.
- [OpenClaw issue #171385](https://github.com/openclaw/openclaw/issues/171385) — earlier PRoot namespace-probe regression.
- [OpenClaw PR #195664](https://github.com/openclaw/openclaw/pull/195664) — proposed sentinel fix; do not assume it is part of a release unless verified.
- [OpenClaw PR #212344](https://github.com/openclaw/openclaw/pull/212344) — separate maintenance-child metadata fix; not proof that the phone's Gateway startup issue is resolved.

## Development sequence

1. Keep the bridge transport and diagnostics host-independent.
2. Select a compliant Gateway host only after verifying its current terms, persistence, availability, and security model.
3. Implement authenticated connectivity without weakening OpenClaw pairing or approval.
4. Add reconnect handling, health checks, and clear diagnostics.
5. Verify the complete connection with a real Gateway and the actual Android companion before claiming readiness.

## Local development checks

For contributors running the repository's Node.js test suite:

```sh
npm test
npm run check:gateway
```

Optional diagnostic settings:

- `OPENCLAW_GATEWAY_PORT` (default `18789`)
- `OPENCLAW_CHECK_TIMEOUT_MS` (default `2500`, accepted range 100–30000)

## License

Not yet selected. No license is granted by this README.
