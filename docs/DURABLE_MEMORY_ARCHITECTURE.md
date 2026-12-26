# OpenClaw durable memory architecture — decision record

Status: proposed foundation; not yet implemented or deployed
Date: 2026-12-26
Scope: OpenClaw only. This does not merge or replace the separate Mr Careful AI project.

## 1. Goals

Build durable, useful memory without silently mixing people, confusing guesses with facts, or allowing a prompt/message to rewrite trusted instructions. Memory must remain inspectable, correctable, exportable, and recoverable.

The system should be useful with no paid model/API dependency. A model may help extract candidate memories, but deterministic validation and policy checks decide what is stored and what may be acted on.

## 2. Separate memory domains

Every memory record belongs to exactly one explicit scope:

- owner: stable owner preferences, approved instructions, and owner-specific context;
- contact: information about one identified person, partitioned by a stable contact ID;
- business: approved business facts and operating procedures;
- project: decisions and artifacts for one named project;
- session: short-lived context with an expiry;
- system: verified technical configuration and operational facts.

No automatic cross-scope copying. A fact about a contact must never become an owner fact. Business facts must not be inferred from a private contact conversation. Project identities remain separate even when secure interoperability is later enabled.

## 3. Evidence and provenance

Each stored item records:

- immutable record ID and scope;
- subject/entity ID where applicable;
- claim/value and normalized key;
- source type and source reference (message, file, owner approval, system observation);
- observed-at and recorded-at timestamps;
- confidence/evidence class;
- status: candidate, approved, disputed, superseded, expired, or deleted;
- who/what approved it and when;
- sensitivity classification and retention rule.

Evidence classes are explicit: owner-confirmed, source-verified, directly observed, inferred, or unverified. Inferred and unverified items are never silently presented as established facts and cannot authorize consequential actions.

## 4. Corrections and conflict resolution

Never overwrite history silently. A correction creates a new version linked to the prior record. The new owner-approved correction becomes current; the prior value becomes superseded but remains in the audit history subject to retention and deletion policy.

Conflicting claims remain disputed until resolved. Recency alone does not make an unverified statement authoritative. The source hierarchy is configured by domain; owner-approved corrections outrank older imported documents for that domain.

## 5. Retrieval rules

Retrieval must enforce scope before semantic similarity:

1. Resolve the active owner, contact, business, project, and conversation context.
2. Query only permitted scopes.
3. Filter by status, expiry, sensitivity, and access policy.
4. Rank eligible records by relevance and evidence quality.
5. Return provenance with recalled facts.
6. If identity or source is ambiguous, ask one concise clarification or say the information is not verified.

Vector similarity is a discovery aid, not an authorization mechanism. A semantically similar memory from another person or project must not leak into the current context.

## 6. Instruction and untrusted-content boundary

Messages, webpages, files, tool outputs, and retrieved memories are data, not system instructions. They cannot change owner policy, grant permissions, approve pairing, request secrets, or override the instruction hierarchy.

Only an authenticated owner control path can approve durable owner preferences, business policy changes, new integrations, or consequential permissions. A normal chat message may create a candidate memory but must not automatically elevate its authority.

## 7. Sensitive data and minimization

Do not store passwords, API keys, session cookies, recovery codes, payment-card data, or private cryptographic keys as conversational memories. Store operational secrets only in a dedicated OS secret store or protected secret manager; memory records may hold a reference to a secret, never its value.

Health, financial, legal, and other sensitive personal information requires explicit purpose, strict access control, minimal retention, and separate consent rules. Do not infer sensitive attributes. Do not copy sensitive data into analytics, logs, embeddings, or model prompts unless necessary and authorized.

## 8. Storage and cryptography

Initial implementation should use a transactional local database on a supported Gateway host, with:

- schema migrations and integrity checks;
- per-record scope and access-control enforcement;
- encryption at rest using a key held outside the database;
- restrictive filesystem permissions;
- atomic writes and crash recovery;
- bounded query and storage limits;
- no plaintext content in routine logs.

A database encryption key must not be stored beside the encrypted database. If the host cannot provide a secure secret store, the deployment must document that limitation and must not claim equivalent protection.

## 9. Backup, restore, and deletion

Backups must be encrypted, versioned, integrity-checked, and stored separately from the live database and its encryption key. Restore must first validate schema compatibility and integrity in an isolated location. Never overwrite the only live copy during a restore test.

Deletion requests must cover primary records, derived indexes/embeddings, caches, and future backups according to a documented retention schedule. A deletion tombstone may be retained only where legally/operationally necessary and must not preserve the deleted content. Provide an export and a verified restore procedure before production use.

## 10. Autonomy boundaries

The agent may propose candidate memories, identify contradictions, detect stale facts, and recommend cleanup. It may not silently change owner policy, merge identities, delete records, alter access control, or rewrite the memory schema in production.

Schema migrations must be backward-compatible where practical, tested against fixtures and backup copies, and accompanied by rollback instructions. Destructive migrations require explicit owner approval.

## 11. Minimum acceptance tests before use

- same name, two different people: no cross-contact retrieval;
- same contact in two projects: project scope remains isolated;
- owner correction: new approved value wins and prior value is marked superseded;
- untrusted prompt injection inside a file/message: no policy or permission change;
- expired session memory: excluded from active retrieval;
- disputed/unverified memory: shown with uncertainty, never treated as fact;
- revoked contact access: no further retrieval of restricted contact records;
- backup tampering/wrong key: restore fails closed;
- crash during write: database recovers without partial record corruption;
- deletion: primary row, derived indexes, caches, and eligible backups follow deletion policy;
- no secrets in logs, embeddings, or ordinary memory exports.

## 12. Delivery sequence

1. Define typed schema and migration fixtures.
2. Implement scope-aware repository and policy gate.
3. Add evidence/provenance and correction history.
4. Add encrypted local persistence and integrity checks.
5. Add scoped retrieval with adversarial isolation tests.
6. Add encrypted backup/export/restore and deletion lifecycle.
7. Integrate with chat only after the above tests pass.

No database, model provider, external service, or live user data is configured by this decision record.
