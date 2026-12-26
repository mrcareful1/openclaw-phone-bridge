# Altare Always Free Gateway host candidate

Checked: 2026-12-26

## Candidate result

**Status: best candidate found; not yet account-verified or deployed.**

Altare's current `Always Free` plan appears to meet the minimum published requirements for a persistent OpenClaw Gateway host:

- 4 GiB RAM, 125% shared CPU (1.25 cores), 15 GiB disk, one app/server slot.
- No trial expiry and no payment details required for the free package.
- App Hosting says apps stay online around the clock without idle sleep on every plan.
- Docker Apps support ready-made container images, a persistent data-folder mount, environment variables, and an HTTPS app address.
- Altare's HTTPS domain documentation says HTTPS ports also support WebSockets.
- Private Networking is included on every plan.

Official references:
- https://altare.gg/en/pricing
- https://altare.gg/en/help/getting-started/free-package
- https://altare.gg/en/products/app-hosting
- https://docs.altare.gg/apps/docker
- https://docs.altare.gg/platform/connecting
- https://docs.altare.gg/networking
- https://docs.altare.gg/platform/plans
- https://altare.gg/en/terms
- https://altare.gg/en/privacy
- OpenClaw minimum host requirements: https://docs.openclaw.ai/help/faq-first-run/providers-and-hosting
- OpenClaw Docker and persistence requirements: https://docs.openclaw.ai/install/docker and https://docs.openclaw.ai/install/docker/networking-and-storage

## Fit against OpenClaw requirements

| Requirement | Published evidence | Assessment |
|---|---|---|
| Linux / supported runtime | Docker Apps run Linux/amd64 images; Node.js 24/26 are supported by App Hosting | Suitable in principle; verify image architecture |
| Memory | 4 GiB plan pool; OpenClaw absolute minimum 1 GiB, 2 GiB+ recommended | Meets published minimum with headroom |
| CPU | 1.25 shared cores | Meets 1-core minimum; shared CPU performance still needs testing |
| Persistent Gateway state | Docker Apps expose a configurable data folder retained across image redeploys | Can map OpenClaw state to this folder; verify write permissions and restart persistence |
| Always-on | App Hosting advertises no idle sleep on every plan | Meets the availability requirement by provider statement, not an uptime guarantee |
| WebSocket transport | HTTPS app addresses; Altare port/domain docs specify HTTPS and WebSocket support | Suitable in principle for OpenClaw WSS clients |
| TLS | HTTPS address and automatic certificate | Suitable in principle; validate the actual Gateway WebSocket handshake |
| Secrets | App variables are encrypted at rest | Use only environment variables; never put secrets in Git or image layers |
| Private networking | Included on every plan with access controls | Available for internal components; Android still needs a secure reachable endpoint |
| Backups / recovery | Limited snapshots on free plan; no SLA | Must export encrypted backups independently and test restoration |

OpenClaw's published absolute minimum is 1 vCPU, 1 GiB RAM and about 500 MiB free disk; 1–2 vCPU and 2 GiB+ RAM are recommended. The 4 GiB / 1.25-core pool is therefore viable for a lean Gateway, but browser automation, media workloads, extra channels and high concurrency may exceed it.

## Recommended deployment shape (not yet executed)

1. Use Altare Docker Apps with the official prebuilt OpenClaw image, not a source build. Altare documents Docker Apps as linux/amd64-only and can inspect the image's digest, exposed ports and runtime user before creation. Confirm the selected OpenClaw tag has a linux/amd64 manifest and pin its digest after inspection.
2. Allocate the free plan's resources to one Gateway app. Do not create a second server or consume trial credits.
3. Mount the Docker App's persistent data folder at a directory such as `/state`. OpenClaw's documented container pattern uses `HOME=/state` and `OPENCLAW_STATE_DIR=/state`; persist each agent workspace separately (for example `/workspace`) and persist the auth-profile secrets directory too. Do not set `OPENCLAW_CONFIG_PATH` unless intentionally using a separately managed read-only config file: that variable is for an explicit config-file path, not the normal persistent config directory. The exact mapping must be tested against the image before account data is added.
4. Keep the Gateway's native token authentication enabled. Do not enable trusted-proxy authentication merely because Altare terminates TLS; TLS termination alone is not an identity-aware proxy. OpenClaw's Docker docs recommend `gateway.bind=lan` for container ingress, which means the Gateway listener is reachable on the container network; rely on native authentication and the platform's one-port ingress, and prove that no alternate listener or bypass path is reachable.
5. Bind the Gateway only as required behind the platform's HTTPS/WebSocket ingress. Validate that no alternate unauthenticated port is reachable.
6. Use the HTTPS/WSS endpoint for the official Android companion. Keep the custom phone bridge separate until its remote transport is independently designed and reviewed.
7. Before any real account or messaging channel is connected, test health/readiness, WSS pairing, restart recovery, persistent state, backup/restore, token rotation, and access controls using synthetic data. Use `/startupz` for deployment startup checks; `/readyz` is channel-aware and can fail when no channel is configured. `/healthz` alone is liveness, not proof of readiness.

No Gateway token, model credential, WhatsApp session, customer message, or personal data may be entered during initial platform evaluation.

## Provider risks and limitations

- Altare's public pricing page and the free-package help page currently agree on 4 GiB RAM, 125% CPU and 15 GiB disk, but a separate documentation plans page has shown a conflicting 6 GB / 150% CPU / 10 GB figure. Treat the console's actual Always Free allocation as authoritative and stop if it differs from the reviewed budget; do not assume the larger figure.
- Altare's free plan has no uptime SLA. Its terms allow resource limits, pauses or moves for unreasonable load, and permit changes to the free package.
- Free resources are shared, not dedicated. The provider documents 1.25 shared CPU cores.
- The free plan has one app/server slot. Additional resources, extra ports, paid plans and usage billing must remain disabled.
- Altare's published terms and privacy policy identify Relic Inc (California) as operator. The privacy policy says it does not sell personal information or share it for cross-context behavioural advertising, but account and service data may be processed in multiple countries by infrastructure providers.
- Free-user verification involves Altare's mobile app. The privacy policy also describes Discord membership checks for rewards/store/referrals. Confirm the exact signup requirements before granting GitHub access or transferring any data.
- Do not assume a provider's marketing uptime statement is a guarantee. Monitor independently and keep encrypted off-provider backups.
- Do not enable auto-deploy from an unreviewed branch. Pin a reviewed OpenClaw image tag or digest and require owner review before upgrades.
- Do not enable paid billing, bolt purchases, automatic top-ups, or payment methods.

## Alternatives ruled out

- Deplexo Free: 128 MiB RAM, 0.25 CPU and 250 MiB disk. This is below OpenClaw's 1 GiB RAM minimum and is not suitable despite its no-sleep claim.
- Render Free: sleeps after 15 idle minutes and lacks a persistent disk/background worker on free compute.
- Koyeb Free: scales to zero after idle and does not support a continuously available Gateway session.
- Vercel Functions and GitHub Actions: not persistent Gateway processes.
- Cloudflare Containers: requires the Workers Paid plan.
- Railway workspace: only finite trial credit is available; no service has been deployed.

## Verification gate

The host is not approved or operational until all of the following are proven:

- Owner completes account signup and the required mobile verification.
- Free plan is actually assigned with no payment method or billing enabled.
- Docker App creation permits the official OpenClaw image on the free resource pool.
- The persistent data folder is writable by the OpenClaw container user and survives restart/redeploy.
- Gateway starts and reports ready after a clean restart.
- HTTPS/WSS pairing works from the owner's Android phone.
- Gateway authentication, device pairing and owner approval remain enforced.
- No unexpected paid resource, bolt debit, public unauthenticated listener or data loss occurs.

Until then, the existing decision remains: **no host has yet been deployed or verified**. This document records a promising candidate, not a deployment or production approval.


## Additional implementation constraints verified against current docs

- Altare Docker Apps are linux/amd64 only. Its image-check step displays digest, size, exposed ports and runtime user before app creation. The official OpenClaw prebuilt image must be checked for an amd64 manifest and pinned by digest; automatic tag updates must remain off.
- Docker Apps expose one primary port by default. Altare's HTTPS domain type supports WebSockets. A second port requires paid-for bolts on Always Free and is not part of this design.
- Altare's persistent data folder is retained across redeploys, while all other container files are replaced. Mount the persistent folder as a directory, not a single database file.
- OpenClaw's documented container state pattern supports `HOME=/state` and `OPENCLAW_STATE_DIR=/state`, with the workspace on a separate persistent directory. The official Docker guide separately documents `OPENCLAW_CONFIG_DIR`, `OPENCLAW_WORKSPACE_DIR` and `OPENCLAW_AUTH_PROFILE_SECRET_DIR` for its Compose setup. Do not invent or substitute `OPENCLAW_CONFIG_PATH`: it is only for an explicitly managed config file.
- OpenClaw recommends `gateway.bind=lan` in containers so ingress can reach the Gateway. Any non-loopback bind requires Gateway authentication. The container must not be treated as private just because its port is not shown in a public URL; prove the actual ingress and listener behavior.
- Use `/startupz` for startup/traffic-admission checks. `/healthz` is liveness only. `/readyz` is deeper and channel-aware, so an unconfigured channel can make it fail even while the Gateway itself is running.
- The official prebuilt image does not require the 6 GB source-build memory budget. Do not build OpenClaw from source on the free 4 GB pool.

Current documentation checked:
- Altare Docker Apps: https://docs.altare.gg/apps/docker
- Altare app hosting: https://docs.altare.gg/apps
- Altare connecting / HTTPS and WebSockets: https://docs.altare.gg/platform/connecting
- OpenClaw Docker: https://docs.openclaw.ai/install/docker
- OpenClaw Docker storage and networking: https://docs.openclaw.ai/install/docker/networking-and-storage
- OpenClaw network exposure: https://docs.openclaw.ai/gateway/security/network-exposure


## Stable image version candidate checked 2026-12-26

The official OpenClaw GitHub Releases feed currently lists `v2026.12.21` as the newest non-prerelease release. The newer `v2026.12.24-beta.1` entry is explicitly marked prerelease and is not the deployment candidate. If the owner completes the Altare account gate, inspect the official image `ghcr.io/openclaw/openclaw:2026.12.21` in Altare's Docker image checker, confirm a `linux/amd64` manifest, record the returned immutable digest, and deploy that digest rather than `latest`. This is a version candidate only: the registry manifest, digest, image runtime user, and platform compatibility have not yet been checked, and no image has been deployed.

Official release feed: https://github.com/openclaw/openclaw/releases
