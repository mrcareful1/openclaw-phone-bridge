# Gateway deployment preflight — Altare candidate

Checked: 2026-12-26
Status: preparation only; no account, app, image, credential, or Gateway has been created.

This checklist is deliberately a gate, not an unattended deployment script. Do not proceed past a failed or unclear gate.

## 1. Account and cost gate

- [ ] Owner has completed Altare signup and the required mobile verification.
- [ ] Console explicitly shows the Always Free package and its current resource allocation.
- [ ] No payment method, billing profile, paid plan, bolt purchase, auto-top-up, or trial-credit dependency is enabled.
- [ ] Console confirms one app/server slot is available and the intended Docker App is included in Always Free.
- [ ] If any screen requests a card, payment method, paid upgrade, or unclear billable resource, stop without submitting it.

The public Altare documentation has conflicting free-resource figures. Use the live console allocation as the source of truth; do not assume the larger published figure.

## 2. Image provenance and architecture gate

- [ ] Use only the official OpenClaw image from `ghcr.io/openclaw/openclaw` (or its official Docker Hub mirror `openclaw/openclaw`).
- [ ] Prefer the official `latest` tag, which follows stable releases, then record and deploy the immutable digest shown by Altare. `main` also follows stable releases; do not use prerelease tags or unofficial mirrors.
- [ ] Do not use the `-browser` image unless a verified requirement needs Chromium; it adds unnecessary image size for the initial Gateway.
- [ ] Confirm the selected image manifest includes `linux/amd64`, because Altare Docker Apps document amd64-only support.
- [ ] Record and deploy the immutable image digest shown by the platform, not a mutable tag alone.
- [ ] Review image size, exposed ports, and runtime user before creating the app.
- [ ] Keep automatic image updates disabled. Set `OPENCLAW_NO_AUTO_UPDATE=1` and `CLAWHUB_DISABLE_TELEMETRY=1` to opt out of update telemetry and ClawHub reporting. Any later upgrade requires owner review, a state backup, a stop-first upgrade, and post-upgrade checks.

Do not build OpenClaw from source on this free host. The official prebuilt image avoids the documented 6 GiB source-build requirement.

## 3. Network and authentication gate

- [ ] Only the Gateway's required application port is exposed through the platform HTTPS ingress.
- [ ] Confirm the HTTPS endpoint supports WebSocket upgrade and validate a real WSS handshake from the Android phone before pairing.
- [ ] Keep OpenClaw native Gateway token authentication enabled.
- [ ] Keep native device pairing and approval enabled; never auto-approve unknown devices.
- [ ] Do not enable trusted-proxy authentication unless a genuine identity-aware proxy is configured and its trusted-proxy source restrictions are proven.
- [ ] Do not assume TLS termination itself authenticates a user.
- [ ] Verify there is no second listener, debug port, metrics endpoint, or alternate path that bypasses Gateway authentication.
- [ ] Do not expose a direct unauthenticated container port or use a public URL as a substitute for access control.

A non-loopback container bind may be needed for platform ingress. If configured, it must remain protected by native Gateway authentication and the platform's actual ingress/network controls.

## 4. Persistent state and secret gate

OpenClaw's current hosting guidance identifies three host directories: `OPENCLAW_CONFIG_DIR` (default `~/.openclaw`), `OPENCLAW_WORKSPACE_DIR` (default `~/.openclaw/workspace`), and `OPENCLAW_AUTH_PROFILE_SECRET_DIR` (default `~/.openclaw-auth-profile-secrets`). OAuth tokens are stored as plaintext in the config directory, including current SQLite state. The separate auth-profile secret directory does not encrypt current SQLite rows. Protect all three directories and every backup as credentials.

- [ ] Map the platform's persistent data folder to the full config directory (`OPENCLAW_CONFIG_DIR`), not just an individual SQLite file.
- [ ] Persist the workspace directory (`OPENCLAW_WORKSPACE_DIR`) separately if it is outside the config directory.
- [ ] Persist the auth-profile secret directory (`OPENCLAW_AUTH_PROFILE_SECRET_DIR`) when used; do not mistake it for encryption of config/state.
- [ ] Confirm the container runtime user can write to the mounted directories without broadening permissions unnecessarily.
- [ ] Keep SQLite databases and their parent directories on the provider's persistent local filesystem; do not put SQLite WAL state on NFS/SMB/CIFS or another network filesystem.
- [ ] Keep one Gateway process/replica per state volume.
- [ ] Confirm state survives a controlled restart and app redeploy using synthetic data only.
- [ ] Create an encrypted off-provider backup and prove restore to a separate test volume before adding any account.
- [ ] Never place state, backups, tokens, OAuth credentials, QR codes, or personal data in this public repository, image layers, logs, or screenshots.

Do not assume that mounting only a database file is sufficient. SQLite needs writable parent directories and sidecar files. The whole state directory must remain private and durable.

## 5. Startup and health gate

Use the official health endpoints with their distinct meanings:

- `/healthz`: liveness only.
- `/startupz`: startup completion and traffic admission; use for platform startup/readiness checks.
- `/readyz`: deeper channel-aware readiness; it may fail while no channel is configured.

- [ ] Container starts from a clean restart without manual shell intervention.
- [ ] `/healthz` succeeds.
- [ ] `/startupz` succeeds before traffic is admitted.
- [ ] Record the expected `/readyz` behavior before channel setup; do not misclassify an unconfigured channel as a dead Gateway.
- [ ] Authenticated Gateway health/doctor check succeeds.
- [ ] Logs contain no tokens, OAuth material, message contents, or personal identifiers.

## 6. Synthetic pairing and recovery gate

Before any real messaging account is connected:

- [ ] Pair only the owner's Android device.
- [ ] Confirm an unknown device cannot connect without explicit approval.
- [ ] Confirm an unauthenticated WebSocket request is rejected.
- [ ] Confirm a valid authenticated session works over WSS.
- [ ] Restart the app and verify pairing/device state persists.
- [ ] Re-deploy the same pinned image and verify state persists.
- [ ] Restore the encrypted backup into an isolated test instance and verify the Gateway can recover.
- [ ] Rotate the Gateway token and verify the old token no longer authenticates.
- [ ] Confirm the app does not silently add a second Gateway process or replica.

Use synthetic test data only. Do not connect WhatsApp, customer conversations, Gmail, social accounts, or other real channels until all gates pass and the owner explicitly approves that next stage.

## 7. Model and channel gate

- [ ] Do not configure an OpenAI Platform API key or any usage-billed API route.
- [ ] Evaluate subscription/OAuth routes separately and confirm the exact account eligibility, usage allowance, and quota surface before the first model call.
- [ ] Do not silently fall back to a billable provider when a free route is unavailable or exhausted.
- [ ] Model authentication does not replace Gateway token authentication or Android device pairing.
- [ ] Add messaging channels only after the Gateway, WSS, persistence, backup, restore, and approval tests pass.

## 8. Final owner approval gate

Deployment remains unapproved until the owner has seen and accepted:
- the exact free resource allocation shown in the console;
- the exact official image tag and immutable digest;
- the exact public HTTPS/WSS hostname and exposed port;
- the persistence and backup design;
- the Gateway authentication and device approval behavior;
- the selected model authentication route and its quota/cost limits.

No production deployment, real account login, channel connection, paid resource, or external data transfer is authorized by this checklist.

## Official technical references

- OpenClaw Docker image tags and deployment: https://docs.openclaw.ai/install/docker
- OpenClaw Docker environment variables and telemetry controls: https://docs.openclaw.ai/install/docker/environment-variables
- OpenClaw VM state directories and OAuth storage warning: https://docs.openclaw.ai/install/docker-vm-runtime
- OpenClaw Docker storage and networking: https://docs.openclaw.ai/install/docker/networking-and-storage
- OpenClaw Gateway network exposure: https://docs.openclaw.ai/gateway/security/network-exposure
- Altare Docker Apps: https://docs.altare.gg/apps/docker
- Altare free package: https://altare.gg/en/help/getting-started/free-package
- Altare plans (resource discrepancy): https://docs.altare.gg/platform/plans


## 9. Updated Altare billing and OpenClaw secret-storage checks (2026-12-26)

The current Altare pricing/help pages confirm the first Always Free team has 4 GiB RAM, 125% shared CPU, 15 GiB disk, and one app/server slot, with no trial expiry or payment details required. The free allowance is a shared team pool, not a per-app entitlement. The public pages differ on port-allocation counts; this deployment must use only the single required Gateway port and must not request an extra allocation.

- [ ] Confirm the console shows the free team and the expected resource pool before app creation.
- [ ] Do not buy bolts, add resource packs, add port allocations, enable paid memberships, or enable automatic daily snapshots.
- [ ] Do not enable U3/KV usage beyond the included allowance or connect them to the Gateway; usage beyond plan limits can be billed.
- [ ] Do not assume Altare Always Free includes model inference. Its hosting plan includes no AI Token Plan; separate AI Token Plans are paid. No model service or API credit is included in this host decision.
- [ ] Do not add a payment method or enable usage billing to resolve a quota or capacity warning.

OpenClaw's current Docker storage documentation states that the config directory contains configuration, .env secrets, databases, sign-ins and plugins; OAuth tokens are stored there as plaintext. Treat the complete config directory, workspace, auth-profile secret directory and every backup as credential material. Do not assume the provider's persistent volume is encrypted at rest. Use a separate encrypted off-provider backup and restrictive access to the host.

Current official references:
- Altare Always Free package and no-expiry/no-payment-details statement: https://altare.gg/en/help/getting-started/free-package
- Altare resource limits and free port/store constraints: https://altare.gg/en/help/billing/free-package-limits
- Altare pricing and paid AI Token Plan distinction: https://altare.gg/en/pricing
- OpenClaw Docker storage variables and plaintext OAuth-token warning: https://docs.openclaw.ai/install/docker/networking-and-storage
- OpenClaw secret storage and host trust: https://docs.openclaw.ai/gateway/security/secrets-and-storage

This addendum updates published documentation only. It does not verify an Altare account, authorize billing, or constitute a deployment.
