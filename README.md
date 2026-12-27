# OpenClaw Phone Bridge

A free-first, owner-controlled Android companion and secure bridge for an OpenClaw Gateway.

## Project rules

- OpenClaw and Mr Careful AI are separate projects.
- Prefer free, persistent, owner-controlled infrastructure. No paid hosting, API credits, subscriptions, payment methods or bolt purchases without explicit approval.
- Do not ask the owner to run terminal commands, copy/paste scripts or perform routine technical troubleshooting. Use directly operable integrations and repository automation wherever possible.
- Never claim a feature is deployed, working or tested without evidence from the target environment.
- Preserve existing phone data and credentials. No destructive recovery, reinstall, database reset or migration without a verified backup and explicit approval.
- Keep Gateway authentication, device pairing, owner approval, replay protection and credential secrecy intact.

## Architecture

1. **Gateway host** — runs the persistent OpenClaw Gateway and owns its state, sessions, channel credentials and workspace.
2. **Android companion** — connects to an already-running Gateway; the official Android app is a client, not a Gateway host.
3. **Phone bridge** — provides a separate authenticated device API and owner-controlled pairing workflow. It must never bypass native Gateway authentication or silently approve a device.
4. **Private service network** — app-to-app communication stays on a provider's private network wherever possible. Any public HTTPS/WSS ingress must be deliberately designed, authenticated and tested.

## Current implementation

The repository contains:
- A Node.js bridge server with bounded request parsing and owner-token-protected pairing/device-management routes.
- Per-device HMAC-SHA256 request authentication, timestamp validation and replay protection.
- Encrypted device and replay stores with restrictive file permissions.
- One-time device pairing codes with expiry, attempt limits and owner approval.
- A native Android companion foundation with Android Keystore-backed credential storage and signed requests.
- A supervised Docker image based on the official OpenClaw image, with Gateway loopback binding and a single HTTPS bridge ingress.
- Persistent state paths for OpenClaw config, workspace, auth-profile secrets and encrypted bridge state.
- Read-only Gateway health/readiness diagnostics.
- Automated Node and Android CI checks.

These components are implementation foundations, not proof of a live phone-to-Gateway deployment. The Docker image and Android app are still subject to CI and device verification. Remote transport, persistent cloud deployment and live Gateway connection have not been tested in Altare.

## Hosting decision

Altare Always Free is the current hosting candidate under review. Official documentation describes persistent app processes, Docker Apps, durable data folders, HTTPS/WebSockets and private networking. The published free resource figures differ between current documentation and marketing/help pages; the live account console must be checked before any app is created. Altare Docker Apps require the app to listen on `SERVER_PORT`, and expose the app URL through `ALTARE_URL`.

A draft review is tracked in [PR #24](https://github.com/mrcareful1/openclaw-phone-bridge/pull/24). No Altare account, app, image, credentials or production service has been created. No existing phone data has been moved.

## Model provider

No model provider is configured. Local inference is not assumed on Altare Always Free: its current pricing/help pages list 4 GiB while another official resource page lists 6 GB, and both are below OpenClaw's current 8 GiB minimum recommendation for local models. A Groq Free trial is documented as a possible limited option only after owner approval and Global Zero Data Retention is enabled; its current 100-request/day quota is not unlimited service. See [the model-provider decision](docs/MODEL_PROVIDER_DECISION.md).

## Deployment gates

Before any deployment:
1. Verify the owner's account and live Always Free allocation; no card, billing profile, paid upgrade or paid resource may be required.
2. Verify the official OpenClaw image, architecture, digest, runtime user, startup command and disk requirements.
3. Prove durable state/workspace persistence across restart and redeploy.
4. Prove authenticated HTTPS, strict forwarded-header handling, native Gateway token auth, device pairing, bridge authentication, rate limits and unauthenticated-request rejection.
5. Follow [the encrypted backup and restore gate](docs/ENCRYPTED_BACKUP_AND_RESTORE.md): prove encrypted off-provider backup and isolated restore using synthetic data before real state is moved.
6. Obtain explicit owner approval before connecting real channels, tokens, message history or personal data.

## Development and verification

- `npm test` runs the Node test suite.
- `npm run check:gateway` performs a read-only local Gateway readiness check.
- Android build checks run through GitHub Actions.

Passing CI validates only the tested code paths. It does not prove cloud deployment, Android handset behavior, live Gateway readiness or real messaging.

## Security

Never commit secrets, OAuth tokens, pairing credentials, private keys, real OpenClaw state or customer data. Treat OpenClaw state and backups as credentials. Keep SQLite databases on local persistent storage, not network filesystems. Run only one Gateway against a given state volume.

## License

Not yet selected. No license is granted by this README.