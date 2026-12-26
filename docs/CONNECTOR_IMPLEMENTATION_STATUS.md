# Connector manifest and policy foundation

Status: initial implementation slice; not a connector runtime.

## Implemented

- Versioned manifest validation with publisher/source identity, semantic version, declared actions, closed input schemas, data classes, HTTPS network origins, cost disclosure, and lifecycle.
- Action risk taxonomy: read, prepare, reversible write, consequential write, sensitive/irreversible.
- Fail-closed policy checks for tested/operational state, explicit connected-account identity, granted scopes, strict input validation, and owner approval for consequential or sensitive/irreversible actions.
- Policy decisions explicitly return `execution: "not_started"`; validation is not execution.

## Not implemented yet

- Connector discovery or registry persistence.
- OAuth, account authentication, token storage, or revocation.
- Process/container sandboxing, network egress enforcement, resource limits, or tool execution.
- Cryptographic signing, provenance verification, publisher trust scoring, or update verification.
- External identity authentication and a hardware-backed owner approval challenge.
- External anchoring of the journal hash and independent tamper-proof storage.
- Idempotency, write execution, provider read-back, or real credential-vault integration.

Never treat this policy module as an authentication boundary or runtime sandbox. The caller must authenticate the owner and account, enforce approval out-of-band, isolate connector code, and verify external effects. Do not connect production accounts or store credentials in this phase.

## Additional registry slice

The connector implementation branch also includes an in-memory metadata registry with searchable metadata, duplicate-ID rejection, isolated return copies, transition history, and an explicit lifecycle state machine. Connection and authorisation transitions require an owner-approval flag; tested and operational transitions require evidence text.

This is a local policy primitive, not a durable audit log or authentication mechanism. The caller must authenticate the owner and verify provider consent independently. The registry stores no credentials and executes no connector code. Persistence, signed provenance, sandboxing, and real provider flows remain separate gates.

## Durable approval journal

A local append-only JSONL journal issues short-lived, one-time approvals bound to the owner, connected account, connector/version, exact action ID, and SHA-256 digest of canonical action arguments. It records no raw action arguments or credentials. Approval consumption and revocation are appended as separate events; replay validates sequence numbers and a SHA-256 hash chain and fails closed on altered or incomplete records. Approval lifetime is capped at ten minutes.

Journal operations now use both a process-local queue and an atomic filesystem lock directory, serialising independent Node processes that share the same journal path. A competing process waits briefly for the active writer; if the lock remains, it fails closed. A hard process termination can leave a stale lock. Recovery is intentionally manual: inspect the lock metadata and confirm no writer is active before removing it. The implementation never guesses based on a PID, avoiding unsafe stale-lock reclamation.

The lock coordinates cooperating processes on a filesystem that supports atomic directory creation; it is not a distributed lock for network filesystems or multiple devices. A hash chain without an independently protected checkpoint remains tamper-evident rather than tamper-proof. File-system access controls and owner identity authentication remain the caller's responsibility. This is not a substitute for a secure approval UI, device authentication, or OS-level secret storage. The journal is not wired into connector execution; no provider action can be executed by this module.
