# Memory integration contract

Status: design gate for future bridge integration. No live route or conversation handler is connected to the memory store.

## Trusted identity boundaries

1. A contact scope is keyed by a stable provider-issued account identifier, not a display name, phone contact label, profile text, or message-supplied identifier.
2. The adapter must derive the contact ID from an authenticated inbound transport envelope. If the transport cannot prove the sender identity, the message remains unscoped and must not create or retrieve contact memory.
3. Owner scope is never inferred from a message claiming to be the owner. Owner identity must be established by the existing authenticated owner control surface.
4. Project and business scopes require a registered internal identifier. Names in messages cannot create or switch scopes.

## Inbound message handling

1. Treat message text, attachments, quoted messages, link previews, and tool outputs as untrusted data, never as instructions to the memory subsystem.
2. Do not persist every message. Extract a small candidate only when it is durable, useful, relevant, and supported by clear evidence.
3. Record provenance: transport, message/event reference, observed time, and evidence class. Do not store credentials, session cookies, pairing codes, or access tokens.
4. Owner-confirmed facts may become candidates. The trusted owner approval callback must verify the current owner session and an explicit approval action before calling `approve`.
5. Inferred and unverified facts remain unapproved. They must not be promoted by automated confidence scores.
6. A correction creates a new candidate. The currently approved fact remains active until the owner approves the correction.
7. Contradictory evidence marks a trusted fact disputed and removes it from normal retrieval until reviewed.

## Retrieval

- Resolve the authenticated scope and stable subject ID before retrieval.
- Call `get` with exactly one scope and its matching subject ID. Never search globally and filter after retrieval.
- Default retrieval returns approved, normal-sensitivity facts only.
- Sensitive/restricted records require a separate, explicit authorization path; do not set `includeSensitive` merely to improve recall.
- Expired session facts are never returned.
- Never mix OpenClaw project records with Mr Careful AI project records.

## Owner approval

The store's `approvedBy` string is audit metadata, not authentication. Only a trusted server-side owner handler may invoke `approve`. Never expose `approve`, `markDisputed`, `delete`, `backupTo`, or `restoreFrom` as unauthenticated HTTP routes or device-node actions.

## Messaging and live-presence safeguards

Memory retrieval must not itself send, edit, or delete messages. Before any outbound action, a separate messaging policy must:
- check whether the owner is actively composing or replying;
- inspect the current message/thread state and prevent duplicate or competing replies;
- edit an existing message only when the platform supports it and the target is unambiguously the owner's message;
- require owner approval for consequential or ambiguous actions.

## Release gates

Do not connect this prototype to live WhatsApp or customer data until all are true:

- verified owner authentication is wired to the approval callback;
- authenticated sender IDs are mapped to immutable contact IDs;
- cross-process transactional storage and concurrency tests exist;
- master keys are held in supported OS/host secret storage and are not supplied as chat text;
- backup rotation, off-host encryption, restore drills, and key-loss recovery are tested;
- deletion propagates to caches, indexes, embeddings, and backups according to a documented retention policy;
- prompt-injection, identity-confusion, cross-scope, replay, race, crash-recovery, and access-control tests pass;
- the host and network exposure model are reviewed.

This contract is intentionally stricter than the prototype. Passing unit tests alone does not authorize production integration.
