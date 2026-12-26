# Connector execution boundary

Status: pre-execution contract only. No provider calls or connector code execution.

## Gate requirements

`prepareConnectorExecution` creates a bounded execution plan only when authorization is allowed and unexecuted; connector ID, exact version, action, risk and connected account match; consequential or sensitive actions have consumed exact one-time approval; and a verified host adapter descriptor is pinned to the same connector/version and explicitly lists the action.

The adapter must declare provider-side idempotency. Every write action must declare provider read-back. Timeouts are bounded to 100–30,000 ms. The plan records a stable idempotency key and forbids unsafe retries. A timeout is an unknown outcome, not proof that the provider did nothing: read provider state before deciding whether a retry is safe, and reuse the same provider idempotency key.

## Security boundary

This module is not an adapter verifier, process sandbox, credential vault, authentication mechanism, network egress firewall, or execution engine. The `verified` adapter field is a host assertion, not self-authenticating. Only a trusted host-side registry may construct it after independent source/provenance review and capability tests. Never accept adapter metadata from an untrusted connector.

The caller must authenticate owner and account, keep credentials outside manifests and logs, isolate adapter execution, enforce network-origin allowlists and resource limits, and verify provider state after writes. Do not connect production accounts until those controls and provider-specific tests exist.

## Deliberate non-capabilities

This phase does not execute the plan, load code, make network requests, retry operations, or claim provider success. It is a tested policy boundary that makes prerequisites explicit before a separate runtime is implemented.
