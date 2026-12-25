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

## Official references

- [OpenClaw Android companion requirements](https://docs.openclaw.ai/platforms/android)
- [OpenClaw Linux server and VPS guidance](https://docs.openclaw.ai/vps)
- [OpenClaw Docker installation](https://docs.openclaw.ai/docker)
- [Docker storage and networking](https://docs.openclaw.ai/install/docker/networking-and-storage)
- [Remote Gateway access](https://docs.openclaw.ai/gateway/remote-gateway-readme)
