# Altare Always Free hosting review

Checked: 2026-12-27
Status: research only. No Altare account, app, image, token, model credential, or Gateway has been created or connected.

## Executive finding

Altare is the strongest newly identified no-card, no-expiry candidate for a persistent OpenClaw Gateway host. Its App Hosting product explicitly advertises always-on Node.js apps and background workers with no idle sleep, and its Docker Apps product accepts the official OpenClaw image, provides HTTPS ingress, and supports a persistent data folder.

This is not yet an approved or verified host. The account must be created and mobile-verified by the owner, the live free resource allocation is inconsistent across Altare's own published pages, and the exact Docker App runtime/persistence/WebSocket behavior must be tested before any OpenClaw state or credentials are added.

## Verified published facts

- The current Altare Plans and Resources documentation says Always Free is $0 and includes 6 GB memory, 150% CPU, 10 GB disk and four server slots. The marketing/pricing page and a free-package help page still show a different older allocation (4 GB, 125% CPU, 15 GB and one server). Treat the console's live allocation as authoritative and do not assume the larger documented pool is available until verified.
- App Hosting says apps stay online around the clock with no idle sleep, on every plan. It supports Node.js 24/26, background workers, HTTPS addresses, environment variables and up to eight processes per app.
- Docker Apps can run public images from GitHub Container Registry, use an HTTPS address, set environment variables and preserve a configured data folder when a new image is deployed. Images must support linux/amd64. Automatic image updates are off by default.
- Altare's connection documentation says HTTPS domain ports support WebSockets.
- The free account does not require a payment card, but free users must complete verification in Altare's mobile app. Discord linking is described as needed for bolts, rewards, the store and referrals, not as a prerequisite for the basic free resource package.
- Altare's privacy policy says it does not sell personal information or share it for targeted advertising and does not use analytics or advertising trackers on its website/console. It does collect account details, IP/browser/session/security activity and, for mobile verification, a derived device identifier and public key. Service providers including Cloudflare and infrastructure hosts may process information.
- Altare's terms say the free service has no guaranteed uptime/SLA and its limits may change. Altare can suspend/terminate service under its terms; backups are a convenience and the owner must keep independent copies.

## Critical discrepancy: free resource limits

Altare's own pages currently conflict:

- Pricing and the free-package help page: 4 GiB RAM, 125% CPU, 15 GiB disk, one server slot.
- The separate documentation pages for Plans and Resources: 6 GB RAM, 150% CPU, 10 GB disk, four server slots.

Do not assume either set. The live account console must show the actual allowance for the owner's first team. Stop if the displayed resource pool is insufficient or any part requires payment, a payment method, bolts, paid membership or usage billing.

## OpenClaw fit and unresolved items

- Use only the official OpenClaw image \`ghcr.io/openclaw/openclaw\` or official Docker Hub mirror. Avoid unofficial images.
- Confirm the exact current stable tag, linux/amd64 manifest, image digest, image size, exposed port and runtime user in Altare's image checker. Pin the immutable digest; keep automatic updates disabled.
- The Gateway needs persistent local state. Docker Apps document a persistent data folder retained across image redeploys. The full OpenClaw config/state directory, workspace and auth-profile secret directory must be persisted and tested separately; do not store SQLite/WAL data on object storage or a network filesystem.
- App Hosting runs the configured start command continuously and documents a long-running start process. Docker Apps run a supplied image, but the Docker page does not explicitly promise no idle sleep. Verify Docker App lifecycle and restart behavior with synthetic uptime checks before relying on it.
- HTTPS WebSocket support is documented for HTTPS domain ports. Test a real authenticated WSS handshake and reject unauthenticated access.
- Each app starts with one public port. Additional ports on Always Free require bolts and are prohibited by the no-spend rule. However, Altare Private Networking is included on every plan: apps receive private addresses and `.internal` DNS names, can reach each other without public ports, and access controls can restrict which app reaches which port. A registered owner device can reach the private network only through Altare Mesh; the reviewed Mesh documentation describes CLI installation and administrator privileges, not a supported Android mobile client. Do not assume the owner's Android phone can join Mesh without a supported, verified client.
- The official OpenClaw Android app is a companion client, not a Gateway host. It can be considered only after the Gateway host passes all readiness, persistence, WSS and backup/restore tests.
- The standalone community Claw Android APK remains rejected for now: the reviewed source pins OpenClaw 2026.10.2, substantially behind current stable, and has unresolved migration/version support. Do not install it over the existing phone state.
- Altare's AI Platform is paid (Token Plans/API credit). It is not an approved model provider for this project. Do not connect it or enable paid inference. Model authentication must be evaluated separately through a verified existing subscription/OAuth route, with no API billing or payment method.

## Private networking and phone-access implications

- Private Networking is included on every plan. App-to-app traffic can use private `.internal` names without public ports; services must listen on `0.0.0.0` inside the private app network.
- The team network is isolated from other teams by default. Access controls can narrow allowed app-to-app traffic by destination and port.
- Altare Mesh connects a laptop/server/CI runner using WireGuard and is included for up to five devices on Always Free. The official instructions require the `altr` CLI and administrator privileges to create a network interface. No supported Android mobile client was confirmed in the reviewed docs; this remains a blocker for private-only access from the user's phone.
- Therefore, a one-app public HTTPS ingress with strict app-level authentication may be necessary for the Android companion unless an officially supported mobile Mesh client is verified. Do not expose the raw OpenClaw Gateway without native authentication and a reviewed TLS/WSS reverse proxy.

## Privacy and account constraints

- One account per person; do not create duplicate accounts.
- Mobile verification is required for free users and must be completed by the owner. ChatGPT must not attempt to impersonate the owner or bypass verification.
- Basic free hosting does not require Discord linking; Discord is associated with rewards/store/referrals. Do not link Discord unless the owner separately chooses to.
- Altare states it does not sell personal information or share it for targeted advertising, but it does process account/device/security metadata and may share data with infrastructure/service providers as described in its privacy policy.
- Do not transfer OpenClaw configuration, OAuth tokens, message history, customer data, WhatsApp sessions or any other personal data during initial evaluation.
- Do not enable paid plans, bolts, paid AI tokens, API credit, auto top-up, usage billing or a payment method.

## Safe deployment design candidate

Preferred candidate: one Docker App using the official OpenClaw image as the base, with a reviewed supervisor and a single HTTPS reverse proxy as the only public ingress. Keep the Gateway bound to container loopback; let the proxy route authenticated WSS traffic to the Gateway and HTTPS bridge API traffic to the bridge. The bridge may need to listen on the container interface for proxy access, but must not be reachable through an unprotected route. If two separate apps are used instead, keep the bridge and Gateway on Altare Private Networking and expose only a deliberately designed public edge. Do not buy extra ports. Preserve native Gateway token authentication and device pairing. TLS termination alone is not authentication.

Persist the complete OpenClaw state directory and the bridge's device/replay/outbox state in separate subdirectories of the durable data folder. Keep one Gateway process/replica per state volume. Export encrypted backups off-provider and test restoration to an isolated synthetic environment.

If a single Docker App cannot provide durable storage, always-on operation and authenticated WebSocket ingress within the live free resource pool, do not deploy. Do not fall back to a paid plan, a public unauthenticated port or a sleeping/serverless service.

## Mandatory gates before deployment

1. Owner completes Altare account signup and mobile verification.
2. Console confirms Always Free, exact resource allocation, enough server slots for the selected topology, and no payment method or billing profile.
3. Console confirms the intended Docker App is included in Always Free without bolts or paid resources.
4. Official OpenClaw image is checked for linux/amd64 and pinned by immutable digest.
5. Container startup, Gateway authentication, \`/startupz\`, WSS pairing, and rejection of unauthenticated connections are verified with synthetic data.
6. State and workspace persist across restart and redeploy; encrypted off-provider backup and isolated restore both pass.
7. No tokens, OAuth profiles, real channels or personal data are entered until all gates pass and the owner approves the next stage.

## Official references

- Free package: https://altare.gg/en/help/getting-started/free-package
- Pricing: https://altare.gg/en/pricing
- Account creation and mobile verification: https://altare.gg/en/help/getting-started/create-an-account
- App Hosting: https://altare.gg/en/products/app-hosting
- App Hosting docs: https://docs.altare.gg/apps
- Docker Apps: https://docs.altare.gg/apps/docker
- HTTPS/WebSocket networking: https://docs.altare.gg/platform/connecting
- Private Networking: https://docs.altare.gg/networking
- Altare Mesh: https://docs.altare.gg/networking/mesh
- Plans: https://docs.altare.gg/platform/plans
- Resources and limits: https://docs.altare.gg/platform/resources
- Privacy policy: https://altare.gg/en/privacy
- Terms: https://altare.gg/en/terms
- OpenClaw official Docker image: https://docs.openclaw.ai/install/docker
- OpenClaw Docker persistence/networking: https://docs.openclaw.ai/install/docker/networking-and-storage
- OpenClaw network exposure: https://docs.openclaw.ai/gateway/security/network-exposure

This document is a research record only. It does not authorize account creation, image deployment, credential entry, production use or spending.
