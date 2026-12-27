# Encrypted backup and isolated restore gate

Status: design and operator procedure only. No storage destination, credentials, passphrase, schedule, or backup job has been configured. No real OpenClaw state has been copied.

## Security objective

A backup is a second copy of the complete OpenClaw installation, including credentials, sessions, channel sign-ins, agent databases, workspace and approval/delivery state. Treat every full archive as equivalent to the live state directory. A backup is not acceptable merely because an archive exists: it must be encrypted before leaving the host, integrity-verified, restorable to a fresh isolated directory, and recoverable without the original hosting account.

## Supported archive workflow

Use OpenClaw's own backup implementation; do not copy live SQLite files or WAL/SHM sidecars.

1. Confirm the Gateway is healthy and the workspace is idle. Check free disk space and ensure the backup destination is outside every directory included in the archive.
2. Preview the backup inventory with `openclaw backup create --dry-run --json`. Review included paths, external symbolic links, skipped volatile files and database inventory. Resolve any external symlink target separately; symlink targets are not included automatically.
3. Create a verified archive using `openclaw backup create --verify --json --output <private-staging-directory>`. The output must be a new file; never overwrite an existing archive.
4. Encrypt the verified archive using the configured OpenClaw storage provider's documented client-side encryption. Do not assume a local `--output` copy is encrypted: OpenClaw documents that local copies remain plaintext even when an offsite upload is encrypted.
5. Upload only the encrypted object to a separate provider/account or independent object-storage namespace. Never put the encryption passphrase, recovery key, provider credentials, or plaintext archive in the same bucket, Git repository, image, environment variable log, or backup object.
6. Verify the remote object and its encryption metadata, then retrieve it to a clean scratch area and run the OpenClaw archive verification against the decrypted archive. Keep the encryption key outside the host and storage provider, with a second owner-controlled recovery copy.
7. Record only non-secret metadata: backup timestamp, OpenClaw version, archive digest, encrypted object identifier, verification result and key identifier (never the key itself).

Do not enable a recurring job until a complete isolated restore drill succeeds and the owner approves the destination, retention, schedule and any data processing or storage jurisdiction.

## Isolated restore drill

1. Download one encrypted backup into a private scratch directory. Verify the encrypted object's digest before decryption.
2. Decrypt into a private temporary directory with restrictive permissions. Do not expose the passphrase in command history, process arguments, logs or chat.
3. Run `openclaw backup verify <archive>`. A successful structural/database verification is necessary but does not authenticate who created the archive; only use a backup produced by this trusted installation.
4. Restore with `openclaw backup restore <archive> --target <new-empty-directory> --json`. The target must be new or empty and outside all live state and agent directories. Never restore over live state.
5. Inspect the restored manifest, expected state/config/workspace/auth-profile directories, database inventory, file permissions, and external symbolic links. Keep the restored Gateway stopped. Do not connect channels, send messages, refresh OAuth tokens, or let a second Gateway use the production identity.
6. Run read-only health/doctor checks against the isolated restored state using a separate test identity/configuration. Confirm no production state path or credential is being used.
7. Destroy the scratch plaintext archive and restored test copy securely after evidence is recorded. Retain the encrypted backup and recovery key according to the approved retention policy.

A restore rolls approvals, delivery/deduplication records and channel state back in time. Before any real activation, reconcile pending approvals and delivery state, and expect some messaging channels to require re-linking.

## Provider and key-custody constraints

- Altare Always Free manual snapshots are supplementary host-volume recovery, not independent encrypted OpenClaw archives. Automatic snapshots are not enabled because they incur usage charges.
- Altare U3 is documented as S3-compatible, supports AWS SDK/S3 clients with path-style addressing, and includes 10 GB on Always Free with free downloads/egress. This makes it a technically plausible off-volume destination, subject to account-console confirmation and a tested client.
- U3 documentation does not establish server-side encryption at rest for this workflow. Encrypt the complete archive client-side before upload; never upload a plaintext OpenClaw archive.
- U3 is still the same hosting provider, so it is not the independent-provider recovery copy. A second copy outside Altare remains a separate future resilience requirement.
- Do not assume OpenClaw's built-in `filesystem` or Cloudflare R2 storage provider can use U3 directly without a tested S3 adapter. A direct AWS SDK integration would need its own tested upload/download and key-custody implementation.
- Do not use a public Git repository. Git backups can include credentials unless explicitly excluded and are not a replacement for full archives.
- No storage account, bucket, key, passphrase, paid tier, payment method or recurring automation may be created without owner approval.
- Losing the encryption passphrase or provider access can make a backup unrecoverable. Keep a separately stored recovery copy under owner control.

## Acceptance criteria before real data

- [ ] Backup dry-run inventory reviewed; external symlinks accounted for.
- [ ] OpenClaw-native archive created and verified.
- [ ] Archive encrypted before off-host transfer.
- [ ] Encrypted object uploaded to an independent destination.
- [ ] Object digest and encryption metadata verified after retrieval.
- [ ] Decrypted archive passes `openclaw backup verify`.
- [ ] Full restore succeeds into a new isolated directory.
- [ ] Restored state inspected without starting a production-connected Gateway.
- [ ] No plaintext archive, passphrase, provider credential or recovery key appears in logs or source control.
- [ ] Owner approves destination, retention, schedule and jurisdiction before automation.
