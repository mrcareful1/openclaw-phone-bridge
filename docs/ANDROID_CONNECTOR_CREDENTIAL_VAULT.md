# Android connector credential vault

Status: native Android Keystore-backed encrypted storage primitive. No provider account is connected by this change.

## Design

- Dedicated Android Keystore AES-256 key alias, separate from the phone-bridge pairing key.
- AES/GCM/NoPadding with a fresh 96-bit IV for each write and a 128-bit authentication tag.
- Connector ID and account ID are authenticated as GCM additional authenticated data, preventing ciphertext from being moved between connector/account scopes.
- Per-record storage names are SHA-256 digests of the connector/account pair; plaintext identifiers and credentials remain inside the encrypted record.
- Private SharedPreferences contain only versioned IV/ciphertext envelopes. Android backup is disabled at the application level.
- Credential payloads are bounded to 256 KiB. IDs are validated. Metadata listing decrypts records and returns identifiers/timestamps only.
- Scoped revocation removes one account record. Removing the final record deletes the dedicated vault key. Clear-all removes all records and the key.
- If the key is missing while encrypted records remain, writes fail closed rather than creating a replacement key that would silently strand existing data.

## Security boundary and limitations

This is a local encrypted storage component, not an OAuth implementation or connector runtime. It does not obtain provider credentials, authenticate account identity, refresh tokens, enforce provider scopes, or execute connector actions. The Android platform decides whether a generated Keystore key is hardware-backed; this implementation does not claim hardware backing on every device. App uninstall, device reset, or Keystore invalidation can make data unrecoverable. A missing key with remaining records requires an explicit recovery/clear decision, not automatic key replacement.

Do not place provider passwords, MFA codes, or raw secrets in normal chat, logs, analytics, or model memory. Only persist provider-issued tokens after a verified owner-consented flow and a separately validated account identity. No production credentials are included.
