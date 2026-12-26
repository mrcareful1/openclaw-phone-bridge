# Connector manifest and policy foundation

Status: initial implementation slice; not a connector runtime.

## Implemented

- Versioned manifest validation with publisher/source identity, semantic version, declared actions, closed input schemas, data classes, HTTPS network origins, cost disclosure, and lifecycle state.
- Action risk taxonomy: read, prepare, reversible write, consequential write, sensitive/irreversible.
- Fail-closed policy checks for tested/operational state, explicit connected-account identity, granted scopes, strict input validation, and owner approval for consequential or sensitive/irreversible actions.
- Policy decisions explicitly return `execution: "not_started"`; validation is not execution.

## Not implemented yet

- Connector discovery or registry persistence.
- OAuth, account authentication, token storage, or revocation.
- Process/container sandboxing, network egress enforcement, resource limits, or tool execution.
- Cryptographic signing, provenance verification, publisher trust scoring, or update verification.
- Durable approval challenges bound to exact action arguments and expiry.
- Idempotency, write execution, provider read-back, audit log, or credential redaction tests.

Never treat this policy module as an authentication boundary or runtime sandbox. The caller must authenticate the owner and account, enforce approval out-of-band, isolate connector code, and verify external effects. Do not connect production accounts or store credentials in this phase.


## Additional registry slice

The connector implementation branch now also includes an in-memory metadata registry with searchable metadata, duplicate-ID rejection, isolated return copies, transition history, and an explicit lifecycle state machine. Connection and authorisation transitions require an owner-approval flag; tested and operational transitions require evidence text.

This is a local policy primitive, not a durable audit log or authentication mechanism. The caller must authenticate the owner and verify provider consent independently. The registry stores no credentials and executes no connector code. Persistence, signed provenance, sandboxing, and real provider flows remain separate gates.
