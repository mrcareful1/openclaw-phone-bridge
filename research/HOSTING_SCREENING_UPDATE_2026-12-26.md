# Hosting screening update — verified provider terms

Checked: 2026-12-26

This update corrects earlier marketing-page assumptions using the providers' current published terms and documentation.

## VPSFree.io — rejected

The current plan is not a 2 GB VPS. Its live free offer is an LXC container with 192 MB RAM (+24 MB swap), 1 vCPU share, 3 GB disk and 10-day lifetime. Renewal requires a sponsor/ad step; alternatively it advertises a $0.39 paid extension. Free plans have no support or uptime guarantee. Expired servers are stopped and later deleted; the provider does not back up customer data.

Sources:
- https://vpsfree.io/
- https://vpsfree.io/terms
- https://vpsfree.io/privacy

It is not suitable for OpenClaw's Gateway and must not hold secrets, WhatsApp sessions, customer data, or persistent memory.

## KmerHosting — rejected for Gateway, possible disposable lab only

Its current free LXC plan is 1 vCPU, 256 MB RAM, 3 GB disk and 3 GB monthly traffic. It is free without a card, but requires approval, has no snapshots, and becomes inactive after 30 days without use; after a further 30 days, the server and its data are deleted. This is far below OpenClaw's published 1 GB absolute minimum.

Sources:
- https://kmerhosting.com/docs/services/free-vps
- https://www.kmerhosting.com/services/free-vps

Do not deploy OpenClaw or store any sensitive state there. It could only be considered for a disposable Linux/SSH connectivity experiment, with no credentials or user data.

## OpenClaw runtime requirement

OpenClaw currently requires Node 24.16.0+ (24.x) or 26.1.0+ (26.x). Published minimum VPS sizing is 1 vCPU and 1 GB RAM; 2 GB+ is recommended. A persistent Gateway needs a machine that remains running and durable storage.

Sources:
- https://docs.openclaw.ai/install
- https://docs.openclaw.ai/help/faq-first-run/providers-and-hosting
- https://docs.openclaw.ai/quickstart

## Decision

Neither no-card provider qualifies as a persistent production Gateway host. The previous candidate list remains unchanged in its final decision: no verified, trustworthy, no-card, no-cost provider currently meets the Gateway's runtime and persistence requirements.

Do not register accounts or provision a server automatically. Registration involves owner identity/contact data and provider terms; provisioning would create an external service account. Keep the work to public research and repository-side, non-production engineering until a suitable host or owner-approved option exists.
