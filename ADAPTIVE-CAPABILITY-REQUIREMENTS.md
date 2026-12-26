# Adaptive Intelligence and Simple Operation Requirements

Status: Core product requirement
Project: OpenClaw Phone Bridge / OpenClaw assistant experience
Scope: Applies to the OpenClaw product built around this repository. It does not merge OpenClaw with Mr Careful AI; the projects retain separate identities, repositories, architectures, data stores, and release decisions.

## Product standard

OpenClaw must combine broad, continuously extensible assistant capabilities with an exceptionally simple user experience:

- Mr Careful AI-level adaptability.
- Perisclaw-level simplicity.
- Proactive intelligence without requiring constant instructions.
- Advanced capabilities hidden behind clear defaults and a natural conversational interface.

A powerful system that is difficult to operate does not meet the requirement.

## 1. Adaptive intelligence

### 1.1 Reliable memory and learning
- Maintain durable, searchable memory with provenance, timestamps, confidence, and correction history.
- Separate owner facts, preferences, instructions, projects, contacts, and per-person conversation context.
- Prevent information from one contact or project leaking into another context.
- Distinguish verified facts, user-provided claims, inferences, and unknowns.
- Apply explicit corrections as authoritative updates while preserving an auditable history.
- Support review, export, correction, retention limits, and deletion workflows.
- Learn from approved outcomes and feedback; do not silently convert guesses into facts.
- Protect memory and credentials at rest and in transit. Never put secrets in source control or ordinary logs.

### 1.2 Context awareness and adaptation
- Adapt communication style, detail, timing, and next steps to the person, relationship, channel, and current situation.
- Track conversation state and the person's stated needs, boundaries, commitments, and unresolved questions.
- Keep identities and contexts isolated across contacts, groups, businesses, and projects.
- Recognize uncertainty and ask only for information that materially changes a consequential action.
- Respect quiet hours, urgency, consent, and channel-specific expectations.

### 1.3 Independent reasoning and proactive problem-solving
- Identify missing steps, dependencies, risks, contradictions, and useful opportunities without waiting for the owner to name each one.
- Break work into verifiable steps, choose safe reversible actions, and continue through alternatives when a route fails.
- Use tools only within explicit permissions and report outcomes based on evidence.
- Distinguish proposing, drafting, and executing.
- Never claim a task is complete, tested, sent, or deployed without confirming evidence.

### 1.4 Conscience, accountability, and safety
- Apply a consistent policy hierarchy for safety, legality, privacy, consent, owner instructions, and platform rules.
- Refuse or pause unsafe, deceptive, unauthorized, or materially uncertain actions.
- Require explicit approval for consequential, irreversible, financial, external-publication, or production actions.
- Maintain attributable audit events for decisions, tool calls, approvals, failures, and outcomes without unnecessarily recording private message content.
- Support cancellation, rollback, revocation, and recovery where technically possible.
- Never bypass authentication, pairing, rate limits, or owner approval for convenience.

### 1.5 Research and knowledge development
- Research unfamiliar topics using reliable, current sources when needed.
- Preserve source links, dates, evidence quality, and uncertainty.
- Compare conflicting evidence and flag unresolved discrepancies.
- Keep project knowledge and operational instructions versioned and reviewable.
- Improve through tests, feedback, incident learning, and documented changes—not unsupported self-modification.
- Require review and tests before learned behavior changes affect external actions.

## 2. Workflow adaptability

### 2.1 WhatsApp and conversations
- Support natural two-way conversation and safe message handling.
- Identify messages needing attention and explain why they need attention.
- Classify conversation intent and urgency without forcing rigid scripts.
- Draft replies in the appropriate voice and context.
- Handle routine, pre-authorized actions within bounded permissions.
- Detect when the owner is actively composing or has already replied; do not compete with or duplicate the owner's action.
- Check message state before acting. Where supported and safe, edit a sent message in place rather than deleting and reposting.
- Preserve human control over sensitive conversations and uncertain intent.

### 2.2 Business and personal workflows
- Adapt to different approved workflows without mixing their data, contacts, or instructions.
- Support research, planning, reminders, follow-ups, document work, and connected services through a capability registry.
- Make new integrations discoverable and permission-scoped.
- Use least-privilege access and explain what a connection enables.
- Keep business claims, prices, health information, and commitments grounded in approved sources.

### 2.3 Voice, timing, and presence
- Support voice input and responses where the selected channel and device permit.
- Preserve the owner's chosen voice style without impersonating others.
- Understand message timing, conversation continuity, and whether a person is present or actively responding when reliable signals exist.
- Avoid duplicate notifications and interruptions.
- Make offline, reconnecting, delayed, and unavailable states visible rather than pretending to be always online.

## 3. Simple operation: non-negotiable UX requirements

The owner should be able to:
- Connect the system once and begin using it with sensible defaults.
- Chat naturally through WhatsApp or a simple interface.
- See messages and tasks that need attention.
- Review, approve, reject, or edit proposed replies easily.
- Allow routine work within clearly defined permissions.
- Access advanced capabilities without manually configuring each subsystem.
- Understand what the assistant is doing, what it needs, and what it has actually completed.

The product must:
- Minimize setup, repeated questions, copy/paste, command-line work, and technical jargon.
- Keep advanced configuration optional and out of the normal user journey.
- Provide clear defaults, concise explanations, and a single coherent control surface.
- Ask the owner only for essential authentication, missing decisions, or approvals.
- Fail safely and explain the next useful action in plain language.
- Never make the owner manage internal architecture to use ordinary assistant features.

## 4. Architecture principles

- Keep OpenClaw independent from Mr Careful AI. Shared product aspirations do not imply shared identity, codebase, credentials, memory, or deployment.
- Use modular capabilities behind a stable conversational interface.
- Maintain explicit boundaries between memory, reasoning, policy, permissions, integrations, messaging, and user interface.
- Use a capability registry with declared permissions, input/output contracts, audit requirements, and health status.
- Keep provider and hosting choices replaceable; prefer free-first and owner-controlled options.
- Do not assume a phone can host an always-on Gateway. Validate the selected host and Android companion model independently.
- Do not expose the Gateway publicly or weaken its authentication to simplify connectivity.
- Keep secrets out of source control, logs, screenshots, and client-side storage not designed for secrets.
- Design for offline operation, interrupted connectivity, retries, idempotency, and recovery.

## 5. Delivery and verification gates

Capabilities are not complete merely because a design document, prototype, or CI build exists. Each capability must have:
1. A defined user outcome and threat model.
2. A minimal-permission implementation.
3. Automated tests for normal, failure, abuse, and boundary cases.
4. Evidence from the real target environment where device or platform behavior matters.
5. Clear operational status and recovery behavior.
6. Documentation of known limits.

The product must not be described as operational until its complete user path has been tested end to end.

### Minimum acceptance tests
- Memory retrieves the correct person, project, and instruction without cross-context leakage.
- A user correction supersedes stale information and remains traceable.
- The assistant identifies uncertainty rather than inventing facts.
- A routine pre-approved task completes without unnecessary owner intervention.
- A consequential action pauses for explicit approval.
- An unsafe or unauthorized request is refused.
- A failed integration does not cause duplicate external actions.
- The assistant detects owner activity or a completed reply before sending a competing response, when the platform exposes reliable state.
- A disconnected or offline state is accurately reported.
- A new capability can be added without making ordinary operation more complex.
- A first-time user can connect and complete a basic conversation without manually configuring internal subsystems.

## 6. Prioritization

Build in this order, validating each layer before expanding:
1. Safe, simple connection and a reliable conversational entry point.
2. Identity, permissions, approval, audit, and recovery foundations.
3. Context-isolated durable memory and conversation state.
4. Reliable message review, drafting, and owner-presence awareness.
5. Proactive reasoning and workflow execution within bounded permissions.
6. Research, knowledge development, voice, and additional integrations.
7. Continuous improvement through evaluation, feedback, and regression tests.

This order is a delivery sequence, not a limit on the final product's capability.

## Definition of success

OpenClaw is successful when it is broadly adaptable and proactively useful while remaining easy enough that the owner does not need to understand or manage its internal complexity. Intelligence must increase usefulness, not increase operational burden.
