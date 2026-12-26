# Model authentication and zero-unapproved-cost policy

Status: research only. No model account has been connected and no credential has been entered.

## Non-negotiable cost boundary

- Do not create, enable, or use a pay-as-you-go API key, paid inference route, trial credit, paid add-on, or provider billing account.
- Do not add a payment method or enable automatic top-ups.
- Do not assume that a ChatGPT subscription, ChatGPT Free access, or any other consumer plan automatically includes unlimited third-party agent usage.
- Before the first model call, show the exact provider, authentication method, applicable quota/cost boundary, and any uncertainty. The owner must complete interactive authentication.
- If a route requires a paid API key or billing to continue, stop that route and seek a genuinely no-cost alternative. Never silently fall back to a billable provider.

## OpenAI subscription routes worth checking first

Current OpenClaw documentation describes two distinct account-based routes:

1. **Codex OAuth** (`openai` provider, OAuth method): uses the models and allowance available to the owner's Codex account. OpenClaw supports a device-code sign-in suitable for a remote/headless Gateway. This is not the same as an OpenAI Platform API key. Quota and access depend on the account; do not infer eligibility or allowance from the fact that the owner can use ChatGPT.
2. **Sign in with ChatGPT (SIWC)**: an eligible ChatGPT plan can authorize eligible Responses API requests through token sharing. It has plan usage limits and workspace policy constraints. It is distinct from Codex OAuth and is not a universal substitute for every model or tool.

These are separate allowance paths: SIWC uses eligible ChatGPT plan usage and exposes an OpenClaw app-specific limit in ChatGPT Settings → Usage; Codex login uses the allowance and models available to the owner's Codex account, with its own quota reporting. A successful ChatGPT website login does not prove that either route is enabled for OpenClaw or has remaining quota. Verify the selected route's own authorization, quota and usage surface before selecting a default model.

**Do not use an OpenAI Platform API key** for this zero-unapproved-cost deployment. Platform API requests are usage-billed.

## Other provider subscriptions and free tiers

OpenClaw documents other subscription/coding-plan integrations and many hosted providers. Their existence does not establish that the owner's account is eligible, that the route is free, or that third-party agent usage is permitted. Evaluate each candidate against all of these checks before use:

- Explicitly included in an existing plan the owner already has.
- Third-party OpenClaw usage permitted by the provider's current terms.
- No API billing, credit purchase, trial-credit dependency, or payment-card requirement.
- Published limits, expiry, throttling, data handling, and geographic availability are understood.
- OAuth or key is stored only in the Gateway's private persistent state, never in this public repository or app logs.
- A successful low-risk test confirms model access and quota status.

Do not use a free-tier API as a hidden fallback. A fallback may be configured only after its cost boundary and authorization are independently verified.

## Local inference on the proposed free host

The proposed Altare Always Free Docker host is being evaluated for the Gateway process, not as a local LLM inference server. The currently advertised free resource pool is modest and conflicting figures exist across Altare documentation. Do not plan to download or run a large local model there. Local inference would require separate hardware and a measured model/context/security assessment.

## Credential and state handling

- Treat the entire OpenClaw state volume and every backup as sensitive: OAuth refresh tokens, account data, agent databases, configuration, and session history may be present.
- Keep state outside the public Git repository. Never put credentials in issue comments, CI logs, app settings screenshots, or support messages.
- Use the platform's persistent data directory and restrictive file permissions; test persistence and restore with synthetic data before real authentication.
- Keep Gateway token authentication enabled independently of model-provider OAuth. Model login does not authenticate phone devices.
- Do not connect WhatsApp, customer data, or other real messaging channels until Gateway access controls, device pairing, backup/restore, and owner approval have passed.

## First eligible route verification checklist

1. Owner signs in interactively through the OpenClaw-supported device-code or browser flow.
2. Confirm the provider and account/workspace identity shown on the authorization page.
3. For SIWC, confirm token sharing is approved and inspect ChatGPT Settings → Usage for OpenClaw's app limit; for Codex OAuth, verify the Codex account's model access and quota reporting. Do not treat one route's quota display as evidence for the other.
4. Confirm no Platform API key, billing project, card, trial credit, or paid fallback is configured.
5. Run one minimal test prompt; inspect OpenClaw model status and provider quota.
6. Confirm credentials persist through a Gateway restart without appearing in logs or repository files.
7. If any condition is unclear, do not enable autonomous messaging or background tasks.

## Official references checked

- OpenClaw OpenAI authentication: https://docs.openclaw.ai/providers/openai/authentication
- OpenClaw OpenAI setup: https://docs.openclaw.ai/providers/openai/setup
- OpenClaw OAuth: https://docs.openclaw.ai/concepts/oauth
- OpenClaw provider authentication: https://docs.openclaw.ai/gateway/authentication
- OpenClaw provider FAQ: https://docs.openclaw.ai/help/faq-first-run/providers-and-hosting

This document records candidate routes and safeguards only. It does not authorize a provider connection, API spend, hosting purchase, or production deployment.