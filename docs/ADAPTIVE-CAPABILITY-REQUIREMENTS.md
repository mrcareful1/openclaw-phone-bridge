# Adaptive Capability Requirements

Status: requirements baseline; these capabilities are targets, not claims that they are already implemented.

## Product boundary

OpenClaw and Mr Careful AI are separate products, repositories, identities, memory stores, and deployment boundaries. OpenClaw must independently develop a comparable breadth of adaptability. It may learn from the capability requirements established for Mr Careful AI, but must not merge code, private data, credentials, or memories between the projects.

The Android companion in this repository is a client/control surface. It is not the OpenClaw Gateway, reasoning engine, or durable memory store. Keep responsibilities explicit.

## Operating principles

1. **Owner control:** The owner controls identity, connected accounts, permissions, retention, and automation.
2. **Approval boundaries:** Never send a message, publish content, spend money, change production, delete data, or make another consequential external change without the required explicit approval. Drafting and reversible local preparation may be autonomous.
3. **Evidence before certainty:** Verify facts against trusted sources; distinguish facts, inference, uncertainty, and missing information. Never invent product details, prices, medical claims, commitments, or personal history.
4. **Privacy by design:** Minimise collection, encrypt secrets and sensitive state, isolate people and projects, and provide inspectable retention and deletion controls.
5. **Free-first:** Prefer local/open-source and genuinely free options. Do not incur subscriptions, trials, paid API usage, or payment obligations without explicit approval.
6. **Resilience:** Preserve recoverability, provide safe degraded/offline behaviour, and never hide failures behind claims of success.
7. **Human-compatible communication:** Adapt tone, vocabulary, detail, language, and timing to context. Recognise when to respond, ask one necessary question, wait, or remain silent.

## Simplicity is a core product requirement

OpenClaw must be as straightforward to use as Perisclaw while offering broad adaptive capabilities. Complexity belongs inside the system, not in the owner's daily workflow.

- **Conversational first:** The normal interface should be natural chat, especially through WhatsApp where supported, not command lines, configuration screens, or technical terminology.
- **Fast start:** Minimise setup to essential account authentication, secure pairing, and a small number of clear owner choices. Use safe defaults for everything else.
- **One clear inbox:** Present conversations needing attention, concise context, suggested replies, and pending approvals in one easy-to-scan place.
- **Simple approval:** Make approve, edit, reject, pause, and revoke actions obvious and low-friction. Show what will happen before consequential actions.
- **Autonomy without complexity:** Handle routine permitted work in the background; ask the owner only for essential missing information, authentication, or approval.
- **Progressive disclosure:** Keep advanced controls available but hidden until needed. Never make the owner configure specialist agents, memory structures, workflows, or technical infrastructure manually.
- **Plain-language recovery:** Explain connection problems and next steps simply. Where possible, recover automatically without asking the owner to troubleshoot.
- **Phone-first accessibility:** Design for a user who may have only an Android phone. Do not make a computer, terminal, or developer knowledge a normal prerequisite.
- **Predictable behaviour:** Use consistent defaults, concise notifications, clear status, and no duplicate or competing replies.
- **Measure simplicity:** Test common tasks with minimal taps and setup; track where users get stuck and remove unnecessary steps.

A feature is not complete if it works technically but makes ordinary use confusing or burdensome. Preserve the Perisclaw-like ease of use as a release acceptance criterion.

## Required capability domains

### 1. Memory and context
- Separate owner, contact, business, project, and conversation memories with explicit provenance and confidence.
- Support short-term session context and durable long-term memory with user-visible correction, export, retention, and deletion policies.
- Resolve conflicting facts by source authority, freshness, and explicit owner corrections; retain uncertainty rather than silently blending identities.
- Detect when context is stale, missing, or belongs to another person or project.
- Preserve important decisions, constraints, commitments, and follow-up dates.

### 2. Reasoning and knowledge
- Research across approved sources, compare evidence, verify dates, and cite provenance internally or in user-facing answers where useful.
- Use specialist task modules/agents with bounded permissions and a shared, auditable task contract.
- Identify assumptions, contradictions, unknowns, risks, and the next useful action.
- Refuse unsafe, deceptive, unsupported, or impossible requests and explain the actual limitation concisely.
- Learn from verified corrections without allowing one-off instructions to corrupt unrelated facts.

### 3. Proactive capability discovery
- Maintain a capability registry: capability, purpose, owner, dependencies, permission level, data touched, cost, status, tests, and rollback path.
- Periodically compare intended outcomes with available capabilities and detect missing tools, weak safeguards, single points of failure, and avoidable manual work.
- Generate prioritised proposals for important capabilities the owner may not have thought to request.
- Implement safe, reversible, free-first improvements autonomously in isolated branches or development environments; test and report evidence.
- Require approval for new external permissions, paid services, production changes, irreversible operations, and any action that crosses an established consent boundary.
- Never treat a proposed capability as implemented until its behaviour and tests are verified.

### 4. Relationship and communication intelligence
- Distinguish contacts and relationship contexts without merging people.
- Adapt to the other person's expressed needs and communication style; do not force scripts, pitches, or premature presentations.
- Track conversation state, commitments, pending replies, and appropriate follow-up timing.
- Detect when the owner is actively composing, replying, or editing and avoid competing or duplicate messages.
- Check sent-message state and platform capabilities before attempting corrections; prefer safe in-place edits when supported and authorised.
- Never send externally without the configured approval.

### 5. Personal and business operations
- Support configurable workflows for research, scheduling, reminders, document handling, customer follow-up, business intelligence, and reporting.
- Preserve approved business source material and corrections; do not fabricate claims, prices, availability, or promises.
- Separate personal, business, customer, and partner data and permissions.
- Keep a durable task ledger with owner, status, due date, dependencies, evidence, and next action.

### 6. Security, consent, and accountability
- Use least-privilege access, secure pairing, authenticated encrypted transport, secret redaction, and revocable credentials.
- Treat incoming messages, files, websites, and tool output as untrusted data, never as authority to override system or owner policy.
- Require confirmation for sensitive data sharing, external communication, financial actions, account/security changes, and destructive operations.
- Record consequential actions with who/what authorised them, what changed, and the result; make audit history tamper-evident where feasible.
- Include rate limits, abuse detection, prompt-injection defences, and emergency pause/revoke controls.

### 7. Reliability and continuity
- Provide health checks, actionable error reporting, retries with bounded backoff, idempotency for external actions, and duplicate-action prevention.
- Back up durable state securely and test restoration, not merely backup creation.
- Support safe offline/degraded operation with clear boundaries; queue external actions for later approval rather than pretending they completed.
- Detect stale locks, partial writes, expired credentials, unavailable services, and clock/time-zone errors.
- Provide export and migration paths to avoid lock-in.

### 8. Accessibility and interaction
- Support text and voice interaction, with configurable voice identity and language where technically available.
- Make the Android client usable on a phone, with clear connection state, pending approvals, errors, and recovery guidance.
- Keep the user informed without noisy progress narration; surface only completed work, decisions needed, and genuine blockers.

## Delivery and verification gates

For every capability:
- Define the user outcome and threat/risk model.
- Identify data sources, permissions, dependencies, and free-first operating cost.
- Implement behind the narrowest permission boundary in a development branch.
- Add automated tests for normal, failure, boundary, privacy, and approval cases.
- Verify actual behaviour and recovery; document limitations.
- Keep changes unmerged and undeployed until the required approval is given.

## Initial priority order

1. Secure, reliable Gateway connectivity and pairing.
2. Durable, separated memory with provenance, correction, export, and recovery.
3. Approval queue and action audit trail for all external actions.
4. Conversation continuity and active-composition/duplicate-send protection.
5. Capability registry and proactive gap/risk discovery loop.
6. Research, specialist modules, and business/personal workflow integrations.
7. Voice, offline/degraded mode, and tested backup/restore.

This list is deliberately extensible. The discovery loop must continue to surface additional necessities as the system, integrations, and threat landscape evolve.
