# Free hosting candidate screening

Checked: 2026-12-26

## Required baseline

A candidate must provide all of the following before it can host the OpenClaw Gateway:

- No mandatory payment method, paid subscription, or recurring charge.
- Enough memory for the OpenClaw Gateway (official FAQ indicates at least 1 GB RAM and one CPU core; 2 GB is a safer practical target): https://docs.openclaw.ai/help/faq-first-run/quick-start
- A continuously running process with WebSocket support; no idle sleep, human timer renewal, or short trial expiry.
- Durable storage for OpenClaw state, sessions, credentials, and SQLite data.
- Authenticated SSH/private access and a defensible security/privacy posture.
- Verifiable provisioning and support/recovery.

## Candidates screened

| Provider | Advertised free offer | Finding | Decision |
|---|---|---|---|
| Render | No-card free Docker web service, 750 workspace hours | Sleeps after 15 idle minutes; free services can restart; persistent disks and background workers require paid compute. https://render.com/hosting/docker | Not a Gateway host |
| HOKAS | No-card, 256 MB RAM, 0.3 vCPU, 512 MB disk | Below OpenClaw's memory baseline; free uptime requires periodic human verification; no availability commitment. https://hokas.net/free-bot-hosting and https://hokas.net/terms-of-services?lang=en | Not suitable |
| VPSFree.io | No-card free LXC VPS | Current free plan is 192 MB RAM and 3 GB disk for 10 days, renewed by sponsor steps; terms say no uptime guarantee or support. https://vpsfree.io/ and https://vpsfree.io/terms | Not suitable; do not store sensitive state |
| Simafri | No-card VPS, 0.5 vCPU, 512 MB RAM + 1 GB swap | Below OpenClaw's memory baseline and requires a website attribution; free capacity is subject to a waiting list. https://www.simafri.com/en/free-vps/ | Not suitable |
| GratisVPS | Claims 2 vCPU, 2 GB RAM, 40 GB NVMe for one year, no card | High-risk/unverified: Trustpilot currently shows 1.8/5 from 18 reviews with repeated reports of failed activation, blocks, redirects and unanswered support. Independent review reports conflicting terms and no reliable provisioning evidence. https://www.trustpilot.com/review/gratisvps.net and https://www.cloudspress.com/gratisvps-reviews-is-this-free-vps-service-safe-and-legitimate-in-2026/ | Reject for credentials, customer data, and production use |
| SnapDeploy | No-card free container allowance | Free containers sleep after inactivity and have no persistent volume; always-on requires a paid plan. https://snapdeploy.dev/free-container-hosting | Not a Gateway host |
| Railway current workspace | USD 5 trial credit | Trial credit is finite; do not consume it without explicit approval. | Not authorized |
| Cloudflare Containers | Container runtime | Requires Workers Paid plan (USD 5/month); not zero-cost. https://developers.cloudflare.com/containers/platform/pricing/ | Not authorized |
| Koyeb free instance | Free container | Scales to zero after idle time; not continuously available. https://www.koyeb.com/docs/run-and-scale/scale-to-zero | Not a Gateway host |

## Decision

No newly screened provider qualifies as a trustworthy, persistent, no-card, no-cost production Gateway host.

Do not register, submit owner data, upload code, or place secrets with GratisVPS or VPSFree.io as a shortcut. Their advertised resources do not outweigh the provisioning, renewal, retention, and trust concerns.

Continue host-independent development and re-screen providers when their terms or infrastructure materially change. A user-owned always-on computer or a verifiable provider with adequate free persistent compute remains the preferred route.
