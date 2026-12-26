# Message presence and correction policy

Status: pure decision-policy foundation; no messaging transport is connected.

## Implemented

- Holds outbound actions while fresh owner-presence telemetry says the owner is composing or sending.
- Treats stale presence as no longer authoritative; rejects malformed or future-dated presence observations.
- Suppresses matching pending/sent outbound duplicates within the configured deduplication window and exact account/conversation scope.
- Produces a stable SHA-256 idempotency key from channel, account, conversation, and exact message content.
- For corrections, requires a specific existing message, verifies account/conversation scope and outbound authorship, and prefers editing that message when the provider explicitly supports editing.
- Holds if the existing message is not confirmed sent.
- Never deletes and reposts. Sending a replacement correction is only proposed when the caller explicitly sets `allowSendAsCorrection: true`.
- Every decision returns `execution: "not_started"`.

## Not implemented

No live typing/presence subscription, message-history lookup, provider capability discovery, transport, message send/edit API, durable idempotency store, cross-process deduplication, or provider read-back. A transport adapter must refresh presence and history immediately before acting, use provider-native idempotency where available, verify the message after send/edit, and never overwrite a newer owner-authored message.

The policy's timestamps and provider metadata are inputs supplied by a caller; they are not authenticated by this module. It is a fail-safe planning primitive, not a messaging execution engine.
