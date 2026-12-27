# Altare deployment design — candidate, not approved

Checked: 2026-12-27
Status: design only. No cloud account, app, container, credential or personal data has been created or deployed.

## Objective

Host one persistent OpenClaw Gateway and its private bridge on a free-first service, while giving the owner's Android phone a secure HTTPS route to the bridge without exposing the Gateway's operator token or raw WebSocket port.

## Findings that shape the design

- Altare Always Free includes private networking between apps on the same team. Apps receive private `.internal` names; access controls can restrict source app, destination app and port.
- Each app starts with one public port. Additional public ports cost bolts on Always Free and are out of scope.
- Altare Mesh is documented for a laptop, server or CI runner and requires the `altr` CLI plus administrator privileges to create a WireGuard interface. The reviewed official documentation does not establish an Android mobile client. Do not rely on Mesh for the owner's phone.
- Docker Apps can run a public image, accept environment variables, and preserve a configured data folder across image redeploys. Only `linux/amd64` images are supported. The console image check reports digest, size, exposed ports and runtime user. Altare documents `SERVER_PORT` as the app's assigned listening port and `ALTARE_URL` as the app's HTTPS address.
- The current stable OpenClaw release is `2026.12.21`. The official GHCR `linux/amd64` image has a published architecture-specific digest candidate `sha256:ee0992ff501448418bb35d640ce0028d98591f25acf23c30618189e81538fd38` (tag `2026.12.21-amd64`). Altare's image checker must confirm the digest, size, runtime user and ports at deployment time; if it reports a mismatch, stop and investigate.
- The official OpenClaw image uses the non-root `node` user, starts through `tini` and `docker-entrypoint.mjs`, and defaults to `node openclaw.mjs gateway`. Its state, workspace and auth-profile secret directories must be persisted separately.
- OpenClaw's Gateway supports a loopback listener and token/password auth. The OpenAI-compatible chat-completions endpoint is disabled by default and is full operator access; it must remain private and the Gateway token must never reach the phone.

## Preferred topology to prototype

One Docker App, one public HTTPS port:

`Android companion -> Altare HTTPS edge -> authenticated Bridge API -> loopback OpenClaw Gateway`

The current repository prototype adds a Dockerfile based on the official OpenClaw image and a supervisor that starts the Gateway first, waits for `/healthz`, then starts the bridge. The image uses `/data` for all persistent state and exposes one application port. This is code under CI verification, not a deployed image.

Within the container:

- OpenClaw Gateway listens only on `127.0.0.1:18789`, with a random Gateway token held only by the server process.
- Bridge API listens on the app's assigned `PORT` and is the only service receiving public traffic.
- The bridge validates per-device HMAC-SHA256 signatures, timestamps and durable one-time nonces before it accepts a request.
- The bridge forwards only the deliberately supported chat operation to the Gateway over loopback. It never returns the Gateway token or exposes arbitrary Gateway RPC.
- Owner pairing and device management require a separate high-entropy owner token. Device pairing is explicit, short-lived, rate-limited and owner-approved.
- The Gateway's native WebSocket port, Control UI, raw `/v1/*` API and admin RPC are not publicly routed.
- The Docker image sets `OPENCLAW_STATE_DIR=/data/openclaw`, `OPENCLAW_WORKSPACE_DIR=/data/workspace`, `OPENCLAW_AUTH_PROFILE_SECRET_DIR=/data/auth-profile-secrets`, and `BRIDGE_STATE_DIR=/data/bridge`. The app's durable data folder contains distinct local-disk subdirectories for OpenClaw config/state, workspace, auth-profile secret material, and encrypted bridge device/replay state. Keep a single Gateway process per state volume.

This topology avoids buying another public port and avoids relying on an Android Mesh client. It uses the existing custom Android app's signed HTTP API rather than claiming that the official OpenClaw Android companion can connect through this bridge.

## Required code changes before a deployment image can be built

1. Replace the bridge's hard-coded loopback bind with a configuration that defaults to loopback and permits a non-loopback bind only when an explicit production mode and trusted HTTPS edge configuration are present.
2. Replace its loopback-only Host-header check with a strict configured public-host allowlist. Reject unexpected Host, Origin, forwarded-protocol and forwarded-host values.
3. Verify Altare's actual edge headers and HTTPS enforcement in a synthetic deployment. The official connecting and Docker Apps docs establish HTTPS at the app address but do not specify the forwarded-header contract; the current bridge requires `Host` and `X-Forwarded-Proto: https`, so verify the provider injects these headers and prevents direct untrusted access. Never trust arbitrary client-supplied `X-Forwarded-*` values.
4. Add per-IP and per-device rate limits to unauthenticated pairing requests, pairing claims, owner login attempts and chat requests. Bound pending requests, body sizes, response sizes, request durations and concurrent work.
5. Require same-origin protections for the owner console and use a CSRF-resistant owner authentication flow. Keep tokens in memory only; add short idle expiry and explicit logout.
6. Keep device and replay state durable, encrypted and single-process. Pairing requests/approvals may remain short-lived in memory, but do not create an active device record until the approved device successfully claims its one-time credential. A restart must invalidate pending approvals without leaving an orphaned active device. Use atomic writes and restrictive file permissions for durable state.
7. Ensure chat forwarding accepts only the intended schema and never arbitrary upstream URLs, arbitrary Gateway paths, arbitrary headers, model overrides or streaming until separately reviewed.
8. Add a minimal supervisor that starts Gateway and bridge, propagates signals, restarts neither in a loop, reports readiness only when both are ready, and exits safely if either critical service fails.
9. Build from the exact official OpenClaw image digest checked by Altare, pin it immutably, and keep automatic updates disabled. No `latest` tag in production.
10. Run static tests, container tests, synthetic HTTPS/Android API tests, restart/redeploy persistence tests, backup/restore tests and security scans before any real credential is entered.

## Security notes

- The chat-completions API is a full-operator surface. Its Gateway token is a server-side secret. The bridge is a narrow policy enforcement layer, not a substitute for native Gateway authentication.
- Do not enable OpenClaw trusted-proxy auth for this design. The bridge uses the Gateway's normal token auth locally; no external client should authenticate directly to the Gateway.
- HTTPS at the provider edge is necessary but not sufficient. The bridge must authenticate each phone request, validate its origin/transport, rate-limit abuse and never log secrets or message bodies.
- Use a random per-deployment Gateway token, owner token, device-store key and replay-store key. Keep them in encrypted provider environment variables and never commit them.
- Treat all OpenClaw state, auth profiles, bridge keys and backups as credentials.
- Do not store SQLite/WAL data in object storage, network filesystems or a remote database mount.
- Keep the app in the lowest-risk region that is actually included on Always Free; do not assume region availability or latency from the marketing page.

## Backup and recovery design

- Altare's free-package help page currently lists three snapshot slots per server. A manual snapshot before an image upgrade or migration is a supplementary rollback layer, subject to the live account's available slots and limits.
- Do not enable automatic daily snapshots: the reviewed Altare resource documentation lists a recurring bolt cost. No bolts or paid add-ons are authorized.
- Always Free includes 10 GB of U3 S3-compatible object storage with no egress fees. It can hold an application-encrypted archive off the app volume, but it remains within Altare's provider boundary and is not an independent-provider copy. No bucket, access key, upload routine or restore drill has been created or tested.
- Before real data is connected, implement encrypted full-archive backup with `openclaw backup create --verify`, export it off the app volume, and complete an isolated restore drill. OpenClaw archives contain credentials and must be treated as secrets. Never copy live SQLite/WAL files directly.
- A provider snapshot is not a substitute for an independently encrypted backup that can be restored outside Altare.

## Explicitly not in scope

- No direct public Gateway port or unauthenticated WebSocket.
- No public Control UI.
- No API token purchase, paid model plan, payment card, bolts, paid upgrade or usage billing.
- No WhatsApp, Gmail, social, customer or business data migration in the first deployment.
- No automatic device approval, broad admin tool access or arbitrary bridge-to-Gateway passthrough.
- No production deployment until the owner approves after all technical gates pass.

## Owner-only prerequisite

Free-account mobile verification must be completed by the owner in Altare's official mobile app. This cannot be impersonated or bypassed by ChatGPT. No terminal or copy/paste task is required from the owner. The only owner step should be account signup and the provider's own verification/approval flow; all repository, build, configuration and test work remains on the engineering side.

## Runtime environment

- The container uses the official `ghcr.io/openclaw/openclaw:2026.12.21` image as its base, runs as the upstream non-root `node` user, and overrides only the container command with a small process supervisor.
- Altare's assigned app port is read from `SERVER_PORT`; the provider HTTPS URL is read from `ALTARE_URL`. The bridge rejects startup if the required provider environment is missing.
- The Dockerfile exposes port `8080` as the primary port for console detection. Confirm the live app port mapping and the value of `SERVER_PORT` before deployment.
- The Gateway is started with `--bind loopback`, `--auth token`, and `--allow-unconfigured`; it is never the public app listener. The Gateway token remains server-side.

## References

- Altare plans: https://docs.altare.gg/platform/plans
- Altare resources: https://docs.altare.gg/platform/resources
- OpenClaw backups: https://docs.openclaw.ai/install/backups
- Altare Docker Apps: https://docs.altare.gg/apps/docker
- Altare Private Networking: https://docs.altare.gg/networking
- Altare Mesh: https://docs.altare.gg/networking/mesh
- Altare HTTPS and WebSockets: https://docs.altare.gg/platform/connecting
- Altare Docker Apps and runtime variables: https://docs.altare.gg/apps/docker
- OpenClaw Docker: https://docs.openclaw.ai/docker
- OpenClaw Docker storage: https://docs.openclaw.ai/install/docker/networking-and-storage
- OpenClaw Gateway security: https://docs.openclaw.ai/gateway/security/network-exposure
- OpenClaw Chat Completions: https://docs.openclaw.ai/gateway/openai-http-api