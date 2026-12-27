# Free persistent-host lead review

Checked: 2026-12-27

## Decision summary

No newly researched no-card offer meets the reliability, privacy, and data-protection requirements for hosting the owner's live OpenClaw Gateway and WhatsApp credentials. Do not create an account, upload data, or deploy to these candidates.

## Candidates rejected

### GratisVPS

Advertises a no-card KVM server with 2 vCPU, 2 GB RAM, 40 GB NVMe, and a one-year free term. Its own terms say the free server has no uptime guarantee or support commitment and is automatically deleted with all data at the end of the year. Its privacy policy confirms Google-served advertising on its website.

Independent user feedback is a material trust concern: Trustpilot currently shows 18 reviews, a 1.8/5 score, and 94% one-star reviews. Reviews include reports of blocked activation, pending provisioning, and redirects. These reports are anecdotal and do not prove fraud, but they are sufficient to reject the provider for credentials and sensitive messaging data.

**Outcome:** reject for production and private OpenClaw state. Do not sign up or test with real data.

Sources:
- https://gratisvps.net/terms.html
- https://gratisvps.net/privacy.html
- https://www.trustpilot.com/review/gratisvps.net
- https://www.cloudspress.com/gratisvps-reviews-is-this-free-vps-service-safe-and-legitimate-in-2026/

### VPSFree.io

The advertised no-card free option is an LXC/NAT container with 192 MB RAM, 3 GB disk, 30 Mbps bandwidth, and a 10-day term requiring a sponsor/ad step for renewal. Its terms state that free servers have no customer support or uptime guarantee, and expired instances are deleted after a three-day grace period. The provider states it does not back up customer data.

**Outcome:** reject. Insufficient memory for a useful OpenClaw Gateway and unsuitable for durable credentials, sessions, and memory.

Sources:
- https://vpsfree.io/
- https://vpsfree.io/terms
- https://vpsfree.io/privacy

### Oracle Cloud Always Free

OpenClaw's official hosting guide documents an Always Free ARM option suitable for a persistent Gateway, but account signup requires an Oracle Cloud account and identity/payment verification. Oracle capacity can be unavailable in some regions, and idle-resource reclamation is a risk.

**Outcome:** technically viable candidate, but not eligible under the current no-payment-method/no-new-billing-account constraint. Do not initiate signup or add a payment method without explicit owner approval.

Source:
- https://docs.openclaw.ai/install/oracle

## Operating rule

Do not trade the owner's WhatsApp history, OAuth tokens, provider credentials, or business records for a free server of uncertain trust. A candidate must pass all of:
- zero mandatory spend and no payment method;
- persistent supported Linux process and durable local storage;
- credible provider identity and acceptable privacy/security posture;
- secure authenticated private access;
- clear expiry, backup, and recovery behavior;
- adequate resources and no forced advertising/renewal process that risks continuity.

A short-lived or low-trust server may be used only for disposable synthetic tests, never for the live Gateway or private owner data.
