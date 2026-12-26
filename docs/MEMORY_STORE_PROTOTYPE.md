# Memory foundation prototype — implementation notes

Status: research-branch prototype; not production-ready.

Implemented in `src/memory-store.mjs`:

- AES-256-GCM authenticated encrypted snapshot persistence.
- Strict scope partitioning for owner, contact, business, project, session, and system records.
- Mandatory stable subject IDs for contact/business/project memories.
- Explicit evidence classes and candidate-only creation; approval is a separate operation and must be called only after a trusted owner-authentication layer confirms approval.
- Versioned corrections with scoped audit history.
- Authenticated encrypted backup and restore to a separate vault path, with integrity verification before restore and atomic file replacement.
- Session expiry, sensitivity filtering, dispute marking, and content erasure.
- Serialized writes within one process, exclusive temporary files, atomic rename, and restrictive file mode.
- Wrong-key and tamper detection that fails closed.

Tests in `test/memory-store.test.mjs` cover persistence, plaintext absence, contact isolation, identity requirements, evidence approval, corrections, expiry, sensitivity filtering, deletion, tampering, and concurrent calls.

## Known limitations

This is an encrypted single-process snapshot prototype, not SQLite or a multi-process transactional database. It rewrites the complete encrypted snapshot on each mutation. It does not yet implement:
- OS-backed key storage or hardware-backed secrets;
- scheduled/off-host backup rotation, restore drill automation, or export lifecycle;
- cross-process locking;
- database migrations or search indexes;
- authenticated chat/WhatsApp identity integration;
- deletion propagation into external embeddings/caches;
- production threat-model review.

Do not put real customer, health, financial, or other sensitive user data into this prototype. Do not wire it to the live bridge until the host, key-management, backup, and adversarial test requirements are met.

The Node test workflow is configured to run on research branches so changes can be validated before any merge. This branch remains unmerged.
