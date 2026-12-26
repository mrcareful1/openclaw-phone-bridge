# Gateway host readiness

This project does not assume that the Android phone hosts the Gateway. The phone is a companion node; one separate machine owns the Gateway process, state, channels, and agent sessions.

## Minimum host requirements

A candidate host must satisfy every item before deployment:

- A supported macOS, Linux, or Windows host (Windows through WSL2).
- A process that can stay running when the owner is not actively using the host.
- Persistent local storage for the complete OpenClaw state and workspace.
- Enough memory and disk for the selected OpenClaw installation and its enabled skills.
- A supported way to administer the host and apply security updates.
- A secure route from the Android companion to the Gateway.
- No requirement to expose an unauthenticated Gateway port to the public internet.

A sleeping serverless function, temporary CI runner, short-lived development sandbox, or a free trial that expires is not an always-on Gateway host.

## Approved access patterns

1. Keep the Gateway on loopback and use a private authenticated tunnel such as Tailscale Serve or SSH forwarding.
2. For a trusted same-LAN setup, use the documented LAN bind only with Gateway authentication enabled and firewall access restricted to the trusted network.
3. For remote Android access, use a TLS-protected `wss://` endpoint. Do not use an unencrypted raw tailnet IP or expose port 18789 publicly.

Device pairing remains manual and owner-controlled. Never enable automatic pairing merely to simplify setup.

## State and backup requirements

The host must persist all of the following on local storage:

- OpenClaw configuration and state directory, including credentials and databases.
- Agent workspace.
- Authentication-profile secret directory where applicable.

Treat the state directory and every backup as credentials: OAuth tokens may be stored there in plaintext. Back up the complete state while the Gateway is stopped or using the documented backup procedure. Never put these files in Git.

Do not place SQLite state on NFS, SMB, CIFS, or another network filesystem. Run only one Gateway against a given state volume.

## Free-first host selection

No suitable always-on host has been approved or deployed yet. A trial credit balance is not a long-term free hosting plan, and a free web-function plan is not proof that a persistent Gateway process is supported.

Before any host is selected, verify:

- Whether signup requires a payment card or payment method.
- Whether the host remains available without a paid subscription after any trial ends.
- Whether persistent disk and a continuously running process are included.
- Whether usage limits can be enforced without accidental charges.
- Whether the host can be administered and recovered without requiring the owner to paste terminal commands from a phone.

Do not deploy to a trial, create billable resources, attach a payment method, or accept a paid upgrade without explicit owner approval.

## Current project audit

The connected Railway workspace contains an empty project named `openclaw-recovery-lab` with one empty `diagnostics` environment: no services, volumes, or buckets. Its current usage query returned USD 0.00. The workspace is on a trial plan with a displayed USD 5 credit balance, so it is not treated as a permanent free host and no service has been created.

The connected Vercel Hobby team currently links the separate `mrcareful1/mr-careful` project. That project is not this OpenClaw bridge and must not be repurposed or mixed into this deployment.

## Hosting candidate checks (2026-12-26)

The following public free tiers were checked against the requirements above. None currently qualifies for this deployment without relaxing the owner's free-first and no-payment-method rules:

| Provider | Verified constraint | Decision |
| --- | --- | --- |
| Railway | The connected workspace is a trial with USD 5 credit, not a permanent free allocation. | Do not deploy. |
| Fly.io | Its current pricing says the recurring USD 5 monthly Free allowance requires a card on file. The no-card welcome credit is only USD 1. | Reject for this project. |
| Oracle Cloud Always Free | Always Free compute exists, but Oracle requires a credit/debit card for account verification. | Reject under the no-card rule. |
| Google Cloud | Free Tier requires a billing account; the listed always-free Compute Engine e2-micro is limited to selected US regions. | Reject under the no-billing-account rule. |
| Render | Free web services spin down after 15 minutes without inbound traffic and have ephemeral filesystems; persistent disks require paid services. | Not suitable for an always-on Gateway. |
| Koyeb | Its free instance scales to zero after one hour, cannot use volumes or worker services, and account verification requires a card. | Reject. |
| alwaysdata | Free signup needs no card, but its terms prohibit generic programs running 24/7 without user interaction. | Reject for a Gateway daemon. |
| IBM Cloud | Free/Lite services exist, but new account verification requires a credit card. | Reject under the no-card rule. |
| GratisVPS | Advertises a no-card KVM VPS with 2 vCPU, 2 GB RAM, 40 GB NVMe and 5 TB/month for one year. Its terms say free servers have no uptime or support guarantee, use shared hardware/network, are deleted with all data at term end, and are not backed up. The 2 GB RAM meets OpenClaw's published recommendation, but the one-year cap and lack of SLA make it staging-only. | Best current no-card candidate for a disposable test, not approved for durable business use. Requires owner account setup and a backup plan before any deployment. |
| VPSFree.io | Its free offering is a 192 MB LXC/NAT VPS for 10 days at a time, renewed through sponsor ads; terms provide no uptime guarantee/support and permanently delete data after expiry plus a 3-day grace period. | Reject: below OpenClaw's 1 GB minimum and too short-lived. |
| Simafri Free VPS | No card and always-on Linux are advertised, but it requires an owned, DNS-verified domain and permanent homepage attribution; it also prohibits proxies, VPNs, and traffic relays. Its 0.5 vCPU / 512 MB RAM / 5 GB disk limits are not yet validated for OpenClaw. The prohibited network patterns conflict with the documented secure remote-access options, so it is not approved without a clearly compliant connection design and provider terms review. | Do not apply or deploy yet. |

These checks are provider-plan facts, not evidence that an account has been created or that a service is available in the owner's region. Recheck official terms before any future selection. No account, payment method, resource, or deployment was created during this review.

## Additional runtime gates

OpenClaw's current published minimum is 1 vCPU, 1 GB RAM and about 500 MB free disk; 2 GB RAM or more is recommended. Its model provider must also be configured before an agent can answer messages. The current OpenClaw setup intentionally skipped provider configuration, and this project must not introduce paid API usage or assume an existing subscription grants external API access. No model provider has been selected or authorized.

A zero-cost Gemini API key is not automatically suitable for real conversations. Google's current Additional Terms say that unpaid Gemini API/AI Studio inputs and outputs may be used to improve Google products and may be read or processed by human reviewers; Google explicitly says not to submit sensitive, confidential, or personal information to unpaid services. The same terms also prohibit using the API in clinical practice or to provide medical advice. Therefore, unpaid Gemini is excluded for live WhatsApp messages, customer/business records, and health-related assistance. It could only be considered for synthetic, non-confidential engineering tests after separate review. Do not attach Cloud Billing merely to change the data terms; that creates a billing relationship and is outside the approved no-cost/no-billing constraint.

For a one-year test host, the 2 GB GratisVPS offer is technically large enough for a small Gateway using the prebuilt npm installation, but it is not a durable production home. Before any deployment, require owner-approved account access, SSH-key-only administration, firewall hardening, private authenticated Gateway access, and an independent encrypted backup plan. Do not place real customer conversations or business credentials on a no-SLA trial host.

## Official references

- [Simafri Free VPS offer and conditions](https://www.simafri.com/en/free-vps/)
- [GratisVPS free plan](https://gratisvps.net/)
- [GratisVPS terms of service](https://gratisvps.net/terms.html)
- [VPSFree.io terms](https://vpsfree.io/terms)
- [OpenClaw minimum requirements and provider guidance](https://docs.openclaw.ai/help/faq-first-run/providers-and-hosting)
- [Google Gemini API Additional Terms](https://ai.google.dev/gemini-api/terms)
- [OpenClaw Android companion requirements](https://docs.openclaw.ai/platforms/android)
- [OpenClaw Linux server and VPS guidance](https://docs.openclaw.ai/vps)
- [OpenClaw Docker installation](https://docs.openclaw.ai/docker)
- [Docker storage and networking](https://docs.openclaw.ai/install/docker/networking-and-storage)
- [Remote Gateway access](https://docs.openclaw.ai/gateway/remote-gateway-readme)
