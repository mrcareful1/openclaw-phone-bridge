# Encrypted credential vault foundation

Status: encrypted local storage primitive only. No provider account is connected.

## Implemented

- AES-256-GCM authenticated encryption for the complete credential store.
- 12-byte random nonce per write and authenticated ciphertext integrity.
- Host-supplied 32-byte key provider; key generation, persistence and retrieval are deliberately outside this module.
- Connector/account-scoped records, isolated retrieval, metadata-only listing and scoped revocation.
- Atomic temporary-file replacement, file and directory sync, owner-only file mode, regular-file and symlink checks, bounded payload size.
- No credentials in metadata, logs, manifests, test fixtures beyond synthetic values, or repository configuration.

## Required before any real account connection

1. Implement a platform key provider backed by Android Keystore (hardware-backed where available) or a separately verified OS secret store. Never use a hard-coded, environment-file, source-controlled, or same-file key.
2. Bind the vault to authenticated owner/device identity and an explicit connected-account record.
3. Implement OAuth authorization-code flow with PKCE, exact redirect URI validation, state/nonce checks, least-privilege scopes, token audience/issuer validation, refresh-token rotation and provider revocation.
4. Add host-enforced connector isolation, network egress allowlists, rate limits, audit events without secrets, and credential-access policy.
5. Add provider-specific sandbox tests, account disconnect tests, key rotation/recovery tests, and backup/restore threat review.

## Explicit non-capabilities

This module does not authenticate the owner, acquire or refresh OAuth tokens, establish provider consent, verify provider identity, execute connector code, or make network requests. The key provider is a trusted host boundary and must not be supplied by an untrusted connector. Do not connect production accounts using this primitive alone.
