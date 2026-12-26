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


## 1.6 Instant recall across the full knowledge history (critical requirement)

The assistant must be able to retrieve and use relevant information from the entire authorized knowledge history, regardless of its size, age, or how long ago a discussion occurred. Recall must feel immediate in an active conversation; the owner must not need to repeat information merely because it was discussed many messages, sessions, or months earlier.

This is a retrieval and context-assembly requirement, not a promise that a model can hold an unlimited transcript in its working context or that every fact can be recalled with zero latency.

### Required behavior
- Search the complete authorized memory corpus, not only the latest chat, a short rolling summary, or a fixed recent-message window.
- Retrieve relevant facts, decisions, corrections, commitments, preferences, documents, and conversation episodes from old and new discussions.
- Use retrieved knowledge in the active chat before composing an answer or taking an action, whenever it is relevant.
- Connect related information across conversations and projects while preserving person, project, date, source, and permission boundaries.
- Resolve conflicts using explicit correction history, source authority, and recency; surface unresolved conflicts instead of silently choosing.
- Retrieve the original supporting passage or source when precision matters; summaries must never replace access to the underlying evidence.
- Preserve exact details such as names, figures, dates, dosage instructions, prices, and approved wording without lossy summarization.
- Support natural references such as "what did we decide?", "use the version from last month", and "continue where we stopped" without requiring the owner to identify a file or repeat the discussion.
- Proactively bring relevant remembered context into the current task, but do not inject unrelated personal information.
- If no reliable match exists, say that the information was not found or is not verified; never fabricate recall.

### Required technical design
- Maintain durable, indexed memory with hybrid retrieval: exact keyword/phrase search, structured metadata filters, semantic/vector retrieval, and relationship/entity links.
- Index messages, files, decisions, and approved external knowledge with stable source identifiers, timestamps, authorship, access controls, and provenance.
- Store atomic facts and decisions separately from episode-level conversation records and generated summaries.
- Keep summaries as navigation aids only; retain source records and support drill-down to exact evidence.
- Use incremental indexing and update indexes after new messages, corrections, file changes, and approved learning events.
- Use query expansion and multi-stage retrieval/reranking to find paraphrases, older references, and related context without relying on one embedding match.
- Assemble a compact, relevance-ranked memory packet for each active turn, with source references, confidence, dates, and conflict indicators.
- Retrieve again during a multi-step task when new entities or facts become relevant; do not treat the first retrieval as exhaustive.
- Cache frequently used owner preferences and active-project context while respecting updates, expiry, permissions, and invalidation.
- Keep retrieval fast through appropriate database indexes, bounded queries, background indexing, and measurable latency budgets. Never trade away correctness or access control for speed.
- Support backups, restore, index rebuilds, migrations, and integrity checks so large memory stores remain usable over time.
- Enforce tenant, contact, project, and permission filters before results reach the model. Retrieval must not leak another person's private context into an active chat.

### Acceptance and performance tests
- A fact discussed far back in a long conversation can be retrieved by exact wording and by a natural paraphrase.
- A relevant decision from an old, separate session is available during a new active chat without the owner restating it.
- New corrections immediately supersede stale cached answers and are reflected in subsequent retrieval.
- Exact figures and critical instructions can be traced to their original source passage.
- Retrieval remains useful as the corpus grows to large message and document volumes; benchmark at increasing corpus sizes rather than testing only a small demo.
- Measure end-to-end recall latency, retrieval precision/recall, source-grounding accuracy, and cross-context leakage. Set and publish explicit service-level targets before claiming "instant" performance.
- A cold start, cache miss, index rebuild, or temporary search failure must be reported honestly and must not cause invented answers.
- Active-chat tests verify that relevant recalled knowledge is actually used in the response or workflow, not merely returned by a search subsystem.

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


## 7. Reuse the proven Mr Careful foundation without merging projects

OpenClaw should take advantage of reusable work already developed in the separate Mr Careful AI repository. The purpose is to shorten OpenClaw's development path, not to wait for Mr Careful to reach its final product state.

### Reuse rules
- Inspect the actual source, tests, dependencies, security assumptions, and current implementation status before adopting any component.
- Copy or adapt eligible components into OpenClaw's own repository, with their own tests, version history, configuration, and release approval. Do not create a runtime dependency on Mr Careful or import its private data.
- Keep separate owner identities, credentials, encryption keys, databases, memory records, contact histories, policies, deployments, and release decisions.
- Reuse a design or implementation only when its assumptions fit OpenClaw's runtime. Rewrite adapters where browser, server, Android, or database environments differ.
- Preserve upstream attribution and applicable repository licensing. The Mr Careful repository currently has no selected license; do not copy source files into a distributable package until reuse rights are explicitly established. Design patterns and independently implemented equivalents may be documented meanwhile.
- Never treat a design document, helper module, synthetic test, or CI build as proof of a complete deployed capability.

### Reuse candidates verified in the Mr Careful repository
The following are source-inspection findings, not claims that these capabilities are already operational in either product:

1. **Owner security and session controls:** Mr Careful has an owner-device-security Edge Function, device registration/revocation logic, RLS session gates, and isolated server-session cryptography/PKCE/cookie helpers. These are useful patterns for OpenClaw's owner identity, device trust, and revocation. The full server-managed authentication lifecycle remains incomplete and must not be copied as if production-ready.
2. **Encrypted record design:** Mr Careful has an encrypted memory-record envelope v2 specification and additive AES-GCM helper source. The document explicitly says v2 is not wired into the source archive or correction ledger, and its tests/browser validation are incomplete. Treat it as a design reference until its rollout gates are met; do not enable v2 writes or claim encrypted live memory based on this work.
3. **Backup and restore:** Mr Careful has password-protected AES-256-GCM portable backup code and validation-before-write restore handling. This can inform OpenClaw's export, recovery, and integrity workflow after source and test review. It protects backup files, not the live Mr Careful workspace.
4. **Bounded task/resource governance:** Mr Careful has resource-governor and transactional reservation/settlement modules with tests for idempotency, concurrency caps, one-time approval receipts, and spend ceilings. OpenClaw can adapt these controls to prevent unapproved resource use and duplicate task execution. The persistence adapter and live worker integration still require separate verification.
5. **Recovery and audit evidence:** Mr Careful has recovery-attestation and authority-verification code intended to prevent unsafe worker takeover and require reconciliation of external effects. This is a candidate for OpenClaw's restart/recovery safety only after its full dependency chain and tests are inspected.

### What must be built specifically for OpenClaw
- An OpenClaw-native memory ingestion and retrieval pipeline that indexes authorized chats, files, and approved knowledge; supports exact, metadata, semantic, and relationship retrieval; and injects relevant evidence into each active turn.
- A memory adapter that works with OpenClaw's selected persistent store and enforces person/project/permission filters before model context assembly.
- OpenClaw-native WhatsApp message-state and owner-presence integration. Mr Careful's general requirements do not prove that a platform integration can detect composing state or safely edit messages.
- An OpenClaw capability registry and conversational control surface that hide internal complexity while exposing approvals and operational health.
- A tested runtime/hosting path. Reusing security or memory components does not solve the separate always-on Gateway host requirement.

### Adoption sequence
1. Create a source-to-feature reuse inventory with exact upstream file paths, commit SHAs, dependencies, tests, known limitations, and licensing status.
2. Select the smallest independently reusable security and resource-governance components; adapt them in OpenClaw's repository with isolated tests.
3. Build OpenClaw's own memory ingestion, durable storage, hybrid retrieval, provenance, correction handling, and active-turn context injection.
4. Integrate the approved components behind one simple owner-facing interface.
5. Verify end-to-end behavior, failure recovery, context isolation, and real-device paths before marking any feature complete.

The two products may learn from each other's engineering progress, but neither may silently change the other's code, data, credentials, or release state.
