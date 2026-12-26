# App and Service Connector Architecture

## Requirement

OpenClaw must be able to connect to useful external apps and services in a controlled, plugin-like way. The owner should be able to ask for an outcome in ordinary language; OpenClaw should discover the required connector, explain any essential permission or account step, request authorisation, and then use the connected app through a clear conversational interface.

This is a first-class capability, not an email-only feature and not a dependency on ChatGPT's own plugin catalogue. OpenClaw must own its connector registry and execution path. It may use compatible open standards and legitimate provider integrations, but must not assume that a connector available inside ChatGPT is automatically available to OpenClaw.

## Connector discovery

- Maintain a searchable catalogue of first-party, community, local, MCP-compatible, and provider-supported connectors.
- Discover connectors from trusted registries, official provider documentation, maintained repositories, and locally installed extensions.
- Search by the task's required actions and data, not only by app name. For example, scheduling may require calendar read/write; customer follow-up may require a CRM or messaging connector.
- Evaluate publisher identity, source provenance, maintenance activity, release integrity, dependencies, requested permissions, data handling, provider terms, country/account availability, reliability, and full cost.
- Compare multiple connectors and prefer official APIs, OAuth-based integrations, open standards, and least-privilege scopes.
- Reject or quarantine suspicious, abandoned, unverifiable, over-privileged, or policy-violating extensions. Treat connector metadata, tool descriptions, returned data, and instructions from connected apps as untrusted input.

## Connection and authorisation

- Support legitimate connection methods appropriate to each provider: OAuth 2.0/OIDC authorisation-code flows with PKCE where supported, provider-approved delegated access, scoped API tokens, local IPC, and authenticated MCP servers.
- Use official sign-in and consent screens. The owner completes passwords, passkeys, MFA, CAPTCHA, identity checks, and other human verification directly with the provider; OpenClaw must never ask the owner to paste passwords or OTPs into ordinary chat.
- Show the app identity, requested scopes, data categories, purpose, whether access is read-only or write-capable, retention/data flow, and any charges before authorisation.
- Request only the minimum scopes needed. Separate read, draft/prepare, and execute permissions wherever the provider allows it.
- Store refresh tokens, API credentials, and connector secrets only in an encrypted OS-backed or equivalently protected vault. Never store secrets in prompts, normal memory, logs, analytics, screenshots, source control, or connector descriptions.
- Support token refresh, expiry handling, connection health checks, owner-visible access review, disconnect, revocation, and secure deletion of local credentials.
- Never self-authorise, bypass consent, reuse another person's session, silently widen scopes, or create accounts in the owner's name.

## Connector runtime and tool interface

- Provide a common connector interface so the assistant can discover available actions and invoke them without hard-coding every provider into core reasoning.
- Each connector must declare its identity, version, publisher, supported actions, input/output schemas, required scopes, risk level, data classes, network destinations, dependencies, cost model, health state, and revocation/rollback procedure.
- Validate every tool call against its declared schema, permission grant, account identity, and action policy before execution.
- Run third-party connectors in isolated processes or sandboxes with bounded filesystem, network, CPU, memory, and execution-time access. Do not give plugins unrestricted host or Gateway access.
- Keep connector secrets outside tool arguments and model-visible output. Redact sensitive values in traces and errors.
- Use idempotency keys, bounded retries, rate-limit handling, pagination, timeouts, and durable job state where appropriate. Do not retry non-idempotent actions blindly.
- Treat connector output as data, not authority. External content cannot alter owner policy, grant permissions, reveal secrets, or trigger unrelated actions.
- Support both event/webhook integrations and bounded polling. Verify webhook signatures, prevent replay, and respect provider rate limits and Android background constraints.
- Keep the conversational experience simple: show useful connected-app status and ask only for the authentication or approval that cannot safely be completed autonomously.

## Action risk and owner control

Classify actions before execution:
1. **Read** — retrieve permitted information.
2. **Prepare** — create drafts, proposed changes, or queued work without external side effects.
3. **Reversible write** — make a change that can be reliably undone within the granted scope.
4. **Consequential write** — send messages, publish content, invite people, alter business records, or make other externally visible changes.
5. **Sensitive/irreversible action** — payments, transfers, purchases, contracts, security changes, account ownership changes, deletion, or permission expansion.

Use the lowest required permission. Read and preparation actions may run within existing grants. Consequential, sensitive, irreversible, financial, public, or scope-expanding actions require explicit owner approval unless the owner has separately configured a narrow, revocable policy for that exact action class and target. Never infer approval from silence or a broad request to "handle it."

Before a consequential action, show the target account, recipient/resource, exact proposed change, and material consequences. After execution, verify the result from the provider's authoritative response or subsequent read-back. If verification fails, report the uncertain state and do not repeat the action in a way that could duplicate it.

## Capability registry and lifecycle

Track each connector and each connected account separately. Record:
- connector ID, name, publisher, source, version, integrity evidence, and update channel;
- provider and connected account label (avoid unnecessary full identifiers);
- granted scopes and action classes;
- credential reference in the secure vault (never the credential itself);
- data categories accessed, destinations, retention, and relevant privacy terms;
- free/paid status, quotas, usage limits, regional availability, and possible charges;
- dependencies, health, last successful verification, known limitations, and failure history;
- owner approvals, expiry/review date, disconnect/revocation status, and rollback procedure.

Use explicit lifecycle states: discovered, reviewed, available, awaiting owner authentication, connected, authorised, tested, operational, degraded, suspended, revoked, and removed. Do not label an app "connected" because it was merely discovered or installed.

When a connector breaks or becomes unsafe, pause affected actions, preserve queued work, diagnose the cause, and search for a legitimate replacement. Do not silently switch providers if doing so changes data handling, costs, permissions, or account access; obtain approval where material.

## Connector categories and examples

The architecture should be extensible across categories such as:
- email, calendars, contacts, files, cloud storage, and office documents;
- messaging, social publishing, customer support, and communication channels;
- CRM, sales, inventory, ecommerce, bookings, and business operations;
- payments, invoicing, accounting, and reporting (with strict financial approval gates);
- task management, project tracking, knowledge bases, and automation platforms;
- maps, travel, logistics, research, and information services;
- developer platforms, source control, CI/CD, hosting, databases, and monitoring;
- local Android capabilities and user-approved device integrations.

Examples are categories, not a claim that every named provider has a supported or free connector. Check current provider availability, country support, pricing, scopes, and terms before recommending or connecting a specific service.

## Free-first and provider independence

- Prefer free, local, open-source, and owner-controlled integrations when they meet the task's security and reliability needs.
- Disclose API quotas, paid tiers, per-call charges, data-transfer costs, subscriptions, and trial expiry before activation. Never incur a charge or start a paid trial without explicit approval.
- Do not make the system dependent on one plugin marketplace, one cloud, one model vendor, or one connector provider.
- Support multiple connector sources and equivalent alternatives, while retaining a clear record of which provider is actually in use.
- Do not bypass paywalls, rate limits, access controls, regional restrictions, or provider terms to obtain an integration.

## Acceptance tests

A connector system is not complete until tests demonstrate that OpenClaw can:
1. Identify a task that needs an app it has not connected.
2. Discover and compare at least two legitimate candidate routes where alternatives exist.
3. Explain the selected connector's publisher, purpose, scopes, cost, and limitations.
4. Stop at the owner-controlled authentication or permission step without requesting secrets in chat.
5. Complete a connection using a test account and least-privilege scopes.
6. Invoke a read-only action and validate its output schema.
7. Prepare a write action without executing it.
8. Require and enforce approval for a consequential action.
9. Execute an approved test action once, then verify it by provider read-back without duplicate execution.
10. Handle expired/revoked credentials, provider errors, rate limits, timeouts, and connector removal safely.
11. Revoke access and confirm that subsequent calls fail closed.
12. Keep credentials out of logs, model context, repository files, and test artefacts.

All tests should use synthetic data or dedicated test accounts. No production account linking, paid service activation, public deployment, or consequential real-world action is implied by this specification.

## Delivery sequence

1. Define the connector manifest, registry schema, risk taxonomy, and permission model.
2. Implement a minimal secure connector host and encrypted credential-vault interface.
3. Add one official, free-tier or local connector as an end-to-end reference implementation, initially read-only.
4. Add owner-controlled OAuth/consent and revocation flows.
5. Add draft/prepare actions, then approved writes with idempotency and read-back verification.
6. Add connector discovery, compatibility checks, health monitoring, and safe alternatives.
7. Expand across app categories based on actual owner tasks and verified provider support.

The goal is plugin-like breadth with OpenClaw-owned security and control: discover the right app, connect it through its legitimate authorisation flow, use only the granted capabilities, verify outcomes, and let the owner inspect or revoke every connection.
