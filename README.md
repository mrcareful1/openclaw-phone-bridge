# OpenClaw Phone Bridge

A free-first, self-hosted bridge for connecting an Android phone to an OpenClaw Gateway while keeping the Gateway under the owner's control.

## Project status

This repository contains two distinct Android workstreams: (1) the phone-bridge companion client in `android/`, and (2) a separately pinned, community-built standalone OpenClaw Gateway host APK verified by `.github/workflows/verified-android-host.yml`. They are not interchangeable.

The standalone host workflow builds the AidanPark Claw app from pinned upstream commit `aa454a22d9bac29106adbd19bc8638c0e7dd86c3`, with OpenClaw `2026.10.2` and Node.js `24.21.0`. Its successful CI run validates the compatibility-fit check, UI dependency build, APK assembly, manifest-permission inspection, checksum generation, and artifact upload. It does **not** validate installation, onboarding, Gateway startup, background reliability, or messaging on the owner's phone. No feature is described as live until those checks pass.

## Design goals

- Keep the OpenClaw Gateway local to the owner's device wherever practical.
- Prefer loopback connectivity on the same device and private-network connectivity for trusted remote devices.
- Never expose the Gateway publicly without authenticated transport and explicit owner approval.
- Keep credentials, pairing secrets, tokens, private keys, and personal data out of source control.
- Preserve OpenClaw's native device pairing and approval model.
- Avoid paid hosting, subscriptions, and API dependencies by default.
- Make reconnects and background operation observable without bypassing Android lifecycle or security controls.

## Initial architecture

1. **Gateway host** — a supported, always-available macOS, Linux, or Windows (WSL2) machine runs OpenClaw Gateway. The host is not yet selected; no paid host or deployment is assumed.
2. **Android companion** — the official OpenClaw Android app connects to an already-running Gateway as a companion node. It does not host the Gateway itself.
3. **Bridge transport** — an authenticated, private-network path connects approved devices to the Gateway. It must not create an unauthenticated public endpoint.
4. **Control and pairing** — device identity, pairing, and approvals remain governed by OpenClaw; the bridge must not silently approve devices or messages.

## Android and host decision

The previous local Gateway attempt used Termux/Ubuntu on Android. The owner has since removed Termux, so the active no-Termux evaluation route is the standalone **Claw Android app** from the pinned AidanPark source above. Upstream describes this app as bundling its own terminal/runtime environment and installing OpenClaw within app-private storage; its README says a separate Termux installation is not required. This is a community project, not the official OpenClaw Android companion app.

The official OpenClaw Android app is a companion node and requires a running Gateway elsewhere. See the [official Android support documentation](https://docs.openclaw.ai/android). The standalone Claw host APK and this repository's native phone-bridge client are separate applications with separate responsibilities; neither should be called the other.

The standalone APK is a test artifact, not a release or deployment. It is pinned to OpenClaw `2026.10.2` and Node.js `24.21.0`; do not describe it as current-version parity with the installed CLI previously reported as `2026.12.18`. GitHub Actions only builds/tests the artifact and is not itself an always-on Gateway host. No public Gateway endpoint, paid host, or unauthenticated transport is introduced.

## Historical local-host constraint

The earlier Android/Termux Gateway attempt encountered a startup failure associated with PID-namespace ownership detection when `/proc/self/ns/pid` was unavailable. That local route is no longer the selected deployment path. Do not treat the earlier diagnosis or compatibility patch as a verified fix for another host, and do not weaken Gateway ownership checks. A new host must be assessed and tested independently before the Gateway is described as operational.

## Security rules

- Do not commit secrets or real configuration files.
- Use environment variables or local, ignored configuration for secrets.
- Do not log message contents, tokens, or private identifiers by default.
- Do not weaken Gateway authentication, device pairing, or owner approval.
- No production deployment or external exposure without explicit owner approval.

## Development sequence

1. Document the current environment and constraints.
2. Establish a safe, reproducible local Gateway startup path.
3. Implement the smallest authenticated bridge transport.
4. Add reconnect handling, health checks, and clear diagnostics.
5. Test on the actual Android device before declaring readiness.

## License

Not yet selected. No license is granted by this README.

## Local diagnostics

The repository includes a dependency-free loopback checker:

```sh
npm run check:gateway
npm test
```

The checker probes OpenClaw's documented `/healthz`, `/startupz`, and `/readyz` endpoints on `127.0.0.1` only. It does not send credentials, contact remote hosts, or change Gateway state. A successful `/healthz` alone is not proof that the Gateway can accept chats; readiness is determined by `/readyz`.

Optional environment settings:

- `OPENCLAW_GATEWAY_PORT` (default `18789`)
- `OPENCLAW_CHECK_TIMEOUT_MS` (default `2500`, accepted range 100–30000)

The test suite covers invalid-input handling, loopback readiness behavior, and the read-only diagnostic's structured output. Passing CI on standard Linux does not substitute for running the namespace probe inside the target Android/Termux environment.
## Android namespace compatibility finding (2026-12-25)

A current upstream report reproduces a second, distinct Android failure mode: when both stat and readlink of /proc/self/ns/pid return ENOENT, a self-owned sqlite-maintenance lease can be rejected by its own heartbeat worker. This is distinct from the older PRoot case where readlink succeeds but stat fails.

Relevant upstream tracking:
- https://github.com/openclaw/openclaw/issues/194345 documents the missing-PID-namespace maintenance lease refusal and security constraints.
- https://github.com/openclaw/openclaw/issues/171385 documents the earlier PRoot namespace-probe regression; its readlink fix was merged as #174974.
- https://github.com/openclaw/openclaw/pull/195664 proposes the kernel-without-PID-namespaces sentinel fix. As checked on 2026-12-25, this PR is still open and unmerged; do not assume it exists in the installed CLI.
- https://github.com/openclaw/openclaw/pull/212344 is a separate, merged fix for a child metadata read rejecting its own registered offline-maintenance owner when PRoot hides PID namespace links. It does not establish that Gateway startup on this device is fixed.

Do not delete SQLite files, WAL/SHM files, owner records, or lock files; do not kill an unknown PID; do not set an undocumented bypass; and do not treat matching numeric PIDs as proof of ownership. Missing namespace identity must remain distinguishable from a verified shared namespace.

The safe next diagnostic is read-only: establish whether /proc/self/ns/pid exists and whether readlink/stat fail with ENOENT or another error, then capture the exact OpenClaw version and bounded Gateway/maintenance error. Any compatibility patch must preserve refusal of a second live Gateway and must be validated against the upstream ownership tests before use.

The original Android state has not been modified by this repository work.

## Read-only Android namespace diagnostic

Run `npm run diagnose:android` in the same Termux/Ubuntu environment where OpenClaw runs. It reports the OpenClaw version and whether `/proc/self/ns/pid` can be read and stat'ed. It does not open the OpenClaw state directory, inspect SQLite files, change configuration, or start/stop processes.

An absent PID namespace link is consistent with the Android kernel issue tracked upstream in [#194345](https://github.com/openclaw/openclaw/issues/194345). The proposed upstream sentinel fix remains a separate change and must not be assumed present in an installed release until verified. Never treat a missing link as proof that two processes share a namespace, and never bypass live-owner refusal.


### Release-source verification (2026-12-25)

The installed CLI was previously reported as 2026.12.18. Source inspection of both tags `v2026.12.18` and `v2026.12.20` shows `readGatewayLockProcessNamespace()` still reads `/proc/self/ns/pid` directly and returns an unknown identity when that read fails. The sentinel proposal in #195664 is not present in either tag. Updating from .18 to .20 is therefore not a verified remedy for a kernel where the PID namespace link is absent.

The separate #212344 maintenance-child metadata fix is merged (merge commit `1931986f737f1056a0d6cf2374d72e9a1a4e9cba`) and is an ancestor of `v2026.12.18`. It addresses a narrower PRoot metadata-read path; it does not establish that Gateway startup succeeds on this device.

The bridge checker and its automated tests are validated on ordinary Linux CI only. The Android/Termux diagnostic still requires execution in the owner's actual OpenClaw environment. No phone-side result is claimed.


### Upstream patch evidence update (2026-12-25)

PR #195664 remains open and unmerged. Its proposed change is narrowly guarded: only an `ENOENT` from `/proc/self/ns/pid` combined with a present, stat-able `/proc/self/ns` directory records the shared-namespace sentinel. Other errors such as `EACCES`, or a missing `/proc/self/ns`, remain unknown/unreadable. The PR adds tests for same-boot owner classification, reboot/dead-owner classification, and both negative guards.

The PR discussion now includes a separate Android 16 / PRoot real-device report: the equivalent patch completed Doctor maintenance, brought the Gateway to ready, and still refused a second live Gateway. This is stronger evidence than a source-only hypothesis, but it is not an official merged release and was tested on one device with a locally patched bundle.

The bridge diagnostic now reports the exact filesystem precondition separately: both `readlink` and `stat` of `/proc/self/ns/pid` must return `ENOENT`, while `/proc/self/ns` must stat as a directory. A matching result establishes patch applicability, not that the installed bundle is patched. No installed OpenClaw files or state are modified by this diagnostic.


## Reversible Android namespace compatibility patch

For the previously reported OpenClaw CLI version `2026.12.18`, the repository includes a narrowly scoped patch utility based on upstream PR [#195664](https://github.com/openclaw/openclaw/pull/195664). It changes only the installed Gateway namespace-probe JavaScript module. It does not edit the upstream package source repository, Gateway configuration, credentials, state directory, SQLite files, WAL/SHM files, or ownership records.

The utility is deliberately conservative:

- It refuses every package version except `2026.12.18`.
- It refuses if the exact expected source expression is absent or ambiguous.
- Its default mode is a dry run; `--apply` is required to write.
- It creates a timestamped backup before writing and syntax-checks a temporary file before atomic replacement.
- It preserves the upstream safety guard: only `ENOENT` for the PID namespace link plus an existing `/proc/self/ns` directory permits the shared-namespace sentinel. Permission errors and missing procfs remain unverifiable.
- It does not restart OpenClaw. A restart and Gateway readiness check remain separate, deliberate steps.

From a checkout of this repository inside the same Termux/Ubuntu environment as the global OpenClaw install:

```sh
node scripts/apply-android-namespace-fix.mjs
node scripts/apply-android-namespace-fix.mjs --apply
```

The first command only reports what would be changed. Run the second only if the dry-run identifies the expected package and file. To roll back, restore the exact backup path printed by the patcher over the patched `gateway-lock-payload.js` while OpenClaw is stopped. Do not delete or alter any Gateway state or lock files as part of rollback.

This patch utility is not yet verified against the actual installed package on the owner's phone. Linux CI validates the transformation against a synthetic source fixture; the target device must still confirm the exact installed bundle path and source shape before application.

## Authenticated bridge request primitive

`src/request-auth.mjs` provides the first transport-security primitive:

- 32-byte cryptographically random per-device keys, encoded as base64url.
- HMAC-SHA256 signatures over the HTTP method, exact request path, Unix-millisecond timestamp, nonce, and SHA-256 body digest.
- Constant-time signature comparison.
- A five-minute timestamp acceptance window.
- Per-device nonce replay detection using a caller-owned cache.

The verifier fails closed if the caller does not provide a per-device nonce cache. The integrating server must retain nonce entries for at least the full acceptance window and must make replay state durable across restarts (or rotate/revoke affected device keys on restart). It must also cap cache growth and reject requests when the cap is reached; it must not evict unexpired nonces to make room.

This module is a cryptographic primitive, not a deployed transport. It does not implement device pairing, key storage, revocation, persistent replay storage, TLS, Gateway forwarding, Android UI, or owner approval. No Gateway endpoint is exposed by it. Those pieces must be implemented and tested before any bridge is called operational.

Automated CI validates the request-signing primitive on Node 20, 22, and 24. This does not constitute a live phone-to-Gateway test.

## Owner-approved device pairing

`src/pairing.mjs` adds a host-integrated pairing coordinator:

- Requests receive an eight-digit, cryptographically random, one-time code.
- Pairing requests expire within five minutes and the queue is capped.
- Only a hash of the code is retained in memory; failed attempts are capped at five.
- A valid code is necessary but never sufficient: registration requires the injected `approveOwner` callback to return `true`.
- The request is consumed before awaiting owner approval, preventing concurrent duplicate registration.
- A new random device key is generated only after approval and is passed directly to the encrypted device store.

**Integration boundary:** the host must connect `approveOwner` to a trusted, authenticated owner-only control surface. It must never expose that callback as an unauthenticated route or let the requesting device approve itself. Pending requests are intentionally in-memory and disappear on restart; clients must request pairing again. The module is not yet wired to an HTTP server, Android app, or OpenClaw Gateway.

The device vault and pairing coordinator are currently single-process components. Do not run multiple bridge instances against the same vault until cross-process locking and transactional replay-state storage are implemented.

## Durable replay protection

`src/replay-store.mjs` adds an encrypted, persistent nonce ledger, and `src/durable-request-auth.mjs` adds an asynchronous verifier that uses it after signature and timestamp validation.

- Replay claims survive process/store recreation and are encrypted with AES-256-GCM.
- Files are restricted to mode 0600; symlinks, broad permissions, malformed data, and authentication failures are rejected.
- Claims are namespaced by the trusted device ID and retained for the full five-minute acceptance window from verification time.
- Concurrent claims within one process/store instance serialize; duplicate claims are rejected.
- The ledger has a configurable cap (maximum 100,000 entries) and fails closed when full. It never evicts unexpired claims to make room.
- Invalid signatures do not consume replay entries.

The verifier's `deviceId` must come from the trusted device-registry lookup associated with the key that was used to verify the request. Never trust a device ID supplied by the unauthenticated client. The replay-store encryption key must be kept separately from the repository and protected device-store key.

**Operational limit:** this file-backed implementation is single-process only. It is not safe for multiple bridge processes or hosts sharing the same file because it does not provide cross-process transactions/locking. Use exactly one bridge process until a transactional shared database/locking layer is implemented. The durable verifier is a tested library component, not yet connected to a running HTTP bridge or Gateway.

## Loopback bridge control server (prototype)

`src/bridge-server.mjs` and `scripts/start-bridge.mjs` provide a small Node.js HTTP control server bound explicitly to `127.0.0.1`. It includes:

- A loopback health endpoint that reports the Gateway as **not connected**.
- Pairing request creation, with pending-pairing review and approval protected by a separate owner bearer token.
- A device listing endpoint protected by owner authentication.
- HMAC-authenticated device request verification backed by the encrypted durable replay ledger.
- Bounded JSON request bodies, strict loopback Host-header validation, no-store responses, and conservative HTTP timeouts.

### Starting the prototype

Set these secrets outside the repository before starting it:

- `BRIDGE_DEVICE_STORE_KEY`: independent 32-byte base64url key for the encrypted device vault.
- `BRIDGE_REPLAY_STORE_KEY`: a different independent 32-byte base64url key for the encrypted replay ledger.
- `BRIDGE_OWNER_TOKEN`: a random owner-only bearer token of at least 32 characters.
- Optional: `BRIDGE_STATE_DIR` (defaults to `~/.openclaw-phone-bridge`) and `BRIDGE_PORT` (defaults to `18790`).

Then run `npm run start:bridge`. Do not place real secrets in source files, shell history, screenshots, or GitHub. Back up the two encryption keys separately; losing either key makes its encrypted state unreadable.

**Important limits:** this is a loopback-only prototype, not a production-ready remote bridge. Pairing codes and the one-time credential claim are returned over local HTTP; do not expose the listener beyond the device. The owner bearer token is a local control secret and must be protected. The local browser owner console is available at `/owner`. The server can optionally forward non-streaming chat requests to a Gateway on loopback when configured. It does not implement TLS/remote transport or multiple-process coordination. A separate native Android UI now exists, but still requires handset-level validation. Do not deploy or expose it publicly. The launcher requires the three secrets to be supplied; it does not generate or persist them automatically.

## Optional OpenClaw chat forwarding

When the Gateway is already running on the same machine, the bridge can forward approved-device chat requests to OpenClaw's OpenAI-compatible Chat Completions endpoint. OpenClaw documents `POST /v1/chat/completions`; that endpoint is disabled by default and must be enabled in Gateway configuration. A Gateway bearer token grants full operator access, so it stays only on the bridge host and is never sent to the phone. Because every paired device can submit agent work through this bridge, a compromised or untrusted paired device could exercise that same operator authority indirectly. Pair only owner-controlled devices, keep the Gateway agent's tool/exec permissions restrictive, and revoke a device immediately if it is lost. See the [official Chat Completions API documentation](https://docs.openclaw.ai/gateway/openai-http-api).

To enable forwarding, supply `OPENCLAW_GATEWAY_TOKEN` to the bridge process. The bridge targets only `http://127.0.0.1:<port>`, using `OPENCLAW_GATEWAY_PORT` or port `18789`. Requests must be authenticated with the paired device key, must contain messages, and are restricted to `openclaw/default`; streaming is not yet supported. The Android app supplies a stable, non-reversible per-device conversation identifier on both direct and queued turns, so messages from that phone continue in one Gateway session; separate conversation threads are a future UI capability. Gateway connection failures return a bounded error rather than falling back to another host.

The bridge does not enable the Gateway endpoint or change OpenClaw configuration automatically. Confirm the Gateway is configured with token authentication and that the Chat Completions endpoint is enabled before setting the bridge token. Never set a public Gateway URL or expose either service to the internet.


## Android connector OAuth and encrypted credential foundation

The Android companion contains a provider-neutral OAuth 2.0 Authorization Code + PKCE foundation and a separate connector credential vault:

- OAuth authorization requests use a cryptographically random state and PKCE S256 verifier/challenge. Pending verifiers remain in process memory and are never written to preferences or ordinary files.
- Browser authorization URLs must use HTTPS. The app callback is fixed to `openclawbridge://oauth/callback`; the callback router checks the exact endpoint, active state, expiry, duplicate query parameters, and one-time consumption before handing the callback to the provider adapter.
- Pending callbacks expire within the transaction lifetime, are explicitly cancellable, and cannot be replayed. If Android kills the process, the in-memory verifier is lost and the owner must restart authorization rather than recovering an unprotected verifier.
- A trusted provider registry is the only supported selection path for provider adapters. Provider IDs must be unique; endpoints must be HTTPS; requested scopes must be within the adapter's declared allowlist. Registry metadata is snapshotted so later mutation of source scope lists cannot silently broaden a request.
- The shared public-client HTTPS transport enforces TLS URLs, refuses redirects, caps request/response sizes, requires JSON responses, applies connection/read timeouts, and never sends a client secret or private-key assertion. Request/response byte buffers are cleared after processing.
- A reusable public OAuth token client handles Authorization Code + PKCE exchange and refresh-token rotation without a client secret. Provider adapters still own official identity verification and provider-specific response interpretation.
- The vault can persist rotated access/refresh tokens without changing the previously verified account identity or expanding the originally granted scopes. Provider-confirmed remote revocation must succeed before the local encrypted credential is deleted; an unconfirmed revocation leaves it available for retry.
- Connector tokens are stored separately from bridge-pairing credentials, encrypted with AES-256-GCM using a dedicated Android Keystore key. Connector and account IDs are bound into authenticated additional data.

**Not yet connected:** no concrete provider adapter or OAuth client is configured, no external account has been linked, and no real token or password has been used. Browser callback handling, the trusted provider registry, and generic public-client token transport are foundations, not a working third-party connector. Provider-specific endpoint configuration, identity verification, remote refresh/revocation adapters, owner-facing consent screens, and a real-device account-linking test remain future work. Do not describe a provider as connected until its official flow, least-privilege scopes, vault persistence, revocation, and real-device behavior have been verified.

The custom app callback scheme can be claimed by another Android app, so PKCE is mandatory and protects the authorization code from being exchanged by an interceptor that lacks the verifier. A future provider integration should use the provider's recommended native-app redirect mechanism when it offers a stronger app-identity binding.

## Read-only connector runtime

A provider adapter does not receive unrestricted account credentials or an arbitrary network executor. The connector runtime now provides:

- An immutable registry of app-shipped connectors and operation definitions. Each operation must explicitly declare READ_ONLY or WRITE; WRITE operations are denied by the runtime.
- Account-specific credential lookup from the Android Keystore vault, expiry checks, and required-scope checks before execution.
- A restricted credential view containing only the access token, token type, and granted scopes. Refresh tokens and other stored fields are never passed to connector code.
- Bounded input and output sizes, a fixed worker pool with a bounded queue, per-account/per-operation rate limits, and per-operation timeouts with cancellation.
- Recursive rejection of credential-shaped fields in connector results, plus audit events for starts, successes, failures, timeouts, and denials. Audit account references are SHA-256 pseudonyms; parameters and tokens are not included.
- A dedicated offline audit journal encrypts those events with its own Android Keystore AES-GCM key, separate from connector credentials and device pairing. It is bounded, detects tampering, and refuses to silently recreate a missing key while records remain.

The runtime accepts only trusted adapters shipped with the app; it is not an arbitrary downloaded-plugin execution environment. No concrete connector adapter is registered yet, so these safeguards are runtime infrastructure rather than a connected Gmail, WhatsApp, Calendar, Drive, social, or payments integration. A real connector must use the provider's official API and identity verification before it can be added to the registry.

## Offline assistant message queue

The Android device client can explicitly queue a text-only chat request while the local Gateway is unavailable. The bridge persists it in an AES-256-GCM encrypted outbox using an HKDF-derived key separated from the device-vault key. It derives this separate key from the existing `BRIDGE_DEVICE_STORE_KEY`; no additional secret is required. The encrypted file lives under `BRIDGE_STATE_DIR` as `offline-outbox.enc`.

- Queue submissions are device-HMAC authenticated, idempotency-key deduplicated, bounded to 64 KiB, limited per device and globally, and expire after 24 hours by default (maximum seven days).
- A loopback-only worker waits for Gateway readiness, then dispatches queued requests sequentially. The worker forwards the idempotency key but does not assume the Gateway honors it.
- Successful JSON responses are encrypted in the outbox and can be retrieved by the paired device. Queued work can be cancelled before dispatch.
- If the process restarts during dispatch, or the network/server outcome is ambiguous, the item becomes **unknown**. It is never automatically retried, because the Gateway may already have processed it and a retry could duplicate the conversation.
- Definitive client rejections are marked failed. Expired and terminal records can only be pruned by the owner after the retention window. The queue fails closed rather than silently dropping older work when full.

This is an explicit queue, not an automatic fallback after a chat request times out. The caller should queue deliberately when it wants delivery later; a direct request with an ambiguous result must not be resent automatically. It does not perform local model inference or generate replies while the Gateway is offline; a local on-device model remains a separate future capability.

### Provider-specific native OAuth constraints

The generic app-owned callback is not automatically compatible with every provider. Provider registration and redirect rules must be checked before implementing an adapter:

- **Google on Android:** Google no longer supports custom URI schemes for Android OAuth clients, and the loopback redirect option is deprecated for mobile. A Google integration must use Google's recommended Android authorization SDK/flow and an Android OAuth client registered to this app's package name and signing-certificate SHA-1. Do not route Google authorization codes through the generic `openclawbridge://` callback. See [Google's native OAuth guidance](https://developers.google.com/identity/protocols/oauth2/native-app) and [mobile redirect migration guidance](https://developers.google.com/identity/protocols/oauth2/resources/loopback-migration).
- **GitHub OAuth Apps:** GitHub supports PKCE, but its documented authorization-code token exchange still lists the OAuth app's client secret as required. A native Android app cannot protect a client secret, so never embed one in this APK. A server-side confidential exchange or a separately reviewed device-flow design would be required. See [GitHub's authorization flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps) and [PKCE announcement](https://github.blog/changelog/2025-07-14-pkce-support-for-oauth-and-github-app-authentication/).

No provider should be selected merely because its authorization page opens. The complete official Android flow, client type, redirect binding, public/confidential-client requirements, scopes, token refresh, revocation, and account-identity verification must all fit the security model first.

## Owner console and one-time device credential handoff

Open `http://127.0.0.1:18790/owner` on the same device as the bridge. Enter the owner bearer token and load pending requests. The console shows device names and expiry, and provides explicit Approve and Reject controls. The token is held only in the page's memory; it is not written to browser storage.

Pairing now uses a two-party handoff:

1. The requesting device calls `POST /v1/pairing/request` with its device name and receives a request ID plus a one-time eight-digit pairing code.
2. The owner reviews the pending device in the authenticated console and approves or rejects it. Approval requires the owner bearer token; the pairing code alone cannot approve a device.
3. After approval, the requesting device calls `POST /v1/pairing/claim` with its request ID and pairing code. The bridge returns the device credential once. The credential is not returned to the owner console.
4. A credential claim is single-use, expires with the original five-minute pairing window, and is removed after five failed code attempts. Pending/approved pairing state is memory-only and is invalidated by a bridge restart.

The claim endpoint is intentionally unauthenticated beyond possession of the high-entropy request ID and pairing code; it is loopback-only in this prototype. A future remote pairing transport must use TLS and additional origin/rate-limit controls before exposure. The owner console is a local operational interface, not a remote-access page.

## Browser/Android device client

`src/device-client.mjs` implements the device side of pairing and signed API calls using Web Crypto. It can run in a modern browser or Android WebView:

- Starts a pairing request and receives the one-time challenge.
- Claims the credential after owner approval.
- Signs requests with HMAC-SHA256 using the same canonical request format as the bridge.
- Sends the device ID, timestamp, nonce, and signature headers.
- Clears the stored credential on request.

The browser/WebView client requires an injected `credentialStore` implementing `getCredential`, `setCredential`, and `deleteCredential`. This must be backed by Android Keystore or another platform-protected secret store. **Do not implement it with localStorage, sessionStorage, IndexedDB, preferences, or a plaintext file.** No insecure fallback is provided. The separate native Android app now includes an Android Keystore-backed credential adapter in `android/`; the browser/WebView adapter remains a contract plus an in-memory integration-test implementation.

Because the current bridge binds only to loopback, the client must run on the same Android device (or another process with access to that device's loopback interface). A remote device cannot reach this listener. Remote pairing requires a separately designed TLS transport and must not be enabled by changing the bind address alone.

## Native Android companion (implementation foundation)

The `android/` application now includes a native loopback client:

- `BridgeCredentialStore.kt` encrypts the device ID and 32-byte credential with AES-256-GCM. The AES key is generated and retained by Android Keystore; only the encrypted record is stored in app-private SharedPreferences.
- Android backup is disabled so encrypted records are not copied without the device-bound Keystore key.
- `BridgeRequestSigner.kt` signs requests with the same HMAC-SHA256 canonical format as `src/request-auth.mjs`. A deterministic golden-vector test checks the exact Node-compatible signature.
- `BridgeApiClient.kt` requests pairing, claims an owner-approved credential, checks bridge status, and sends non-streaming chat requests.
- `MainActivity.kt` provides pairing, owner-authenticated pending-request review/approval/rejection, status, chat, and local credential-clear screens. Network operations run off the UI thread; the owner bearer token is masked and held only in screen memory.
- The app permits cleartext only to the loopback address `127.0.0.1`; other destinations remain cleartext-disabled.
- `.github/workflows/android-checks.yml` defines a Gradle APK assembly check and publishes the debug APK as a seven-day CI artifact.

**Current boundary:** this is not yet a verified live companion. The bridge server still binds to `127.0.0.1:18790`, so it must be running on the same Android device for the app to reach it. The owner must approve pairing in the local owner console before the phone can claim its credential. The Gateway must already be running and its token-authenticated Chat Completions endpoint enabled before chat forwarding works.

The native transport has not yet been tested on the owner's handset. CI compilation does not verify Android Keystore behavior, local loopback reachability, owner approval, or a live Gateway response. Do not enter a real credential until those device-level checks pass. No remote listener, public endpoint, or paid host is introduced by this implementation.

## Inbox automation, background availability, and bulk replies

These are required product capabilities for the OpenClaw inbox layer. They are acceptance criteria, not claims that the current bridge or standalone APK already implements them.

- **Immediate inbound handling:** an authorized inbox connector should deliver new-message events to a persistent worker with minimal avoidable delay. The worker should load the correct contact/thread context and approved knowledge before composing a reply.
- **Background operation:** on Android, use a properly declared foreground service with a visible, truthful notification, restart/reconnect handling, and a boot-start path where Android permits it. Detect loss of connectivity and resume safely. Battery optimization, Doze, vendor task killers, permission revocation, and force-stop can interrupt service; never promise uninterrupted operation until tested on the target handset under these conditions.
- **High-volume text:** support queued batch processing and sustained text replies without an arbitrary small per-session or per-batch message-count cap. Apply backpressure and bounded concurrency so the device and connector remain stable. Respect the inbox provider's documented quotas, recipient consent, anti-spam rules, and delivery limits; do not evade platform limits or use bulk messaging for unsolicited campaigns.
- **Reliable delivery:** persist inbound work before processing; use stable message IDs and idempotency keys; serialize replies per conversation; retry transient failures with bounded exponential backoff; dead-letter repeated failures; and reconcile sent-message state before retrying so a timeout cannot create duplicate replies.
- **Owner-presence protection:** detect when the owner is composing, has recently replied, or has edited/sent a message. Pause or cancel an automated response when it would compete with the owner's active work. Prefer safe in-place correction where the provider supports message editing.
- **Policy and escalation:** distinguish ordinary replies from sensitive, uncertain, financial, health, legal, or commitment-making messages. Use the configured approval/escalation policy, disclose uncertainty, and never invent facts or send a presentation before the contact has expressed a need.
- **Connector boundary:** use supported official APIs or explicitly authorized integrations. The Android background host alone does not grant access to WhatsApp or other inboxes. Connector permissions, account authentication, provider policy, and actual message-send capability must be verified separately.

**Verification required before release:** test foreground/background transitions, screen-off operation, Doze and battery restrictions, reboot recovery, network loss/reconnect, burst batches, sustained queues, per-thread ordering, duplicate suppression, owner typing/edit races, provider throttling, and graceful recovery after process death on the owner's actual Android device. Report measured limits and known interruptions; do not describe the system as always-on or unlimited.


## Owner workflow learning and graduated autonomy

The assistant should learn the owner's working methods over time and take over familiar routine work safely, rather than repeatedly asking for instructions. This is a core product requirement, not an optional personality feature.

### Learning loop
1. **Observe with permission:** learn from messages, edits, choices, corrections, task outcomes, and repeated workflows only through explicitly connected and authorized sources. Do not silently inspect unrelated personal data.
2. **Separate facts from inference:** retain confirmed owner preferences and procedures separately from tentative hypotheses. Record confidence, evidence, scope, and last-confirmed time. Never convert a one-off action into a universal rule.
3. **Build reusable procedures:** identify recurring tasks, prerequisites, decision points, approved wording, exceptions, and completion checks. Keep procedures versioned and traceable to the observations/corrections that support them.
4. **Learn from correction:** treat explicit corrections as high-priority evidence; update the relevant procedure, check for conflicting older rules, and avoid repeating the same error.
5. **Test before delegation:** run new or changed procedures in preview/shadow mode where practical, compare proposed actions with owner decisions, and measure error/exception rates.
6. **Graduate autonomy by risk:** automatically perform well-understood, reversible, low-impact tasks within granted scope. Require approval for financial commitments, purchases, public posts, sensitive disclosures, deleting data, changing security settings, contacting new people in consequential contexts, or any irreversible action.
7. **Escalate intelligently:** ask one concise question only when an unresolved ambiguity materially affects the outcome. Otherwise use a documented safe default and state uncertainty when needed.
8. **Audit and rollback:** maintain an owner-visible action log, explain why an action was taken, preserve before/after state where possible, and provide a safe undo path for reversible changes.

### Memory and identity boundaries
- Keep the owner's preferences, each contact's facts, business knowledge, and project-specific instructions in distinct scopes; never blend one person's history with another's.
- Respect source permissions, retention controls, deletion requests, and platform policies. Do not infer sensitive personal attributes or build hidden profiles.
- Do not learn credentials, secrets, or authentication codes as reusable behavioural memory.
- Distinguish observed behaviour, explicit instruction, inferred preference, and externally verified fact.
- Allow the owner to inspect, correct, export, pause, and reset learned procedures and autonomy permissions.

### Independence standard
Success means fewer interruptions and less owner effort while preserving the owner's intent and control. The system should proactively prepare and complete the next safe step in an established workflow; it must not claim to know the owner's intent when evidence is insufficient. Autonomy must be demonstrated by tests of task accuracy, exception handling, idempotency, permission boundaries, recovery, and rollback—not by a claim that the model is intelligent.


## Owner-directed learning, audio knowledge, and income generation

### Learn through ordinary instructions and shared knowledge
- The owner's primary teaching method is telling the assistant what to do during normal conversations. Treat explicit instructions, examples, corrections, and feedback as first-class learning signals; do not require a separate training workflow.
- Accept owner-shared audio/voice notes, text, documents, and other supported files as knowledge inputs. Transcribe audio, preserve the original source reference, extract actionable facts/procedures, and organize them into the correct project, business, person, or topic scope.
- Keep source material distinguishable from summaries, inferred rules, and externally verified facts. Preserve uncertainty and conflicting versions; explicit owner corrections take precedence within their stated scope.
- Ask only when audio is unclear in a way that materially changes meaning. Never silently invent missing words, figures, names, prices, or instructions.
- Apply learned knowledge to future tasks, and use outcomes/corrections to improve reusable workflows while respecting the graduated-autonomy, privacy, and approval rules above.

### Proactive legitimate income generation
The assistant should proactively research, identify, compare, prepare, and—within approved permissions—operate legitimate income-generating opportunities, even when the owner has not specified every possible method. It should look for suitable opportunities across the owner's authorized skills, businesses, products, services, content, partnerships, and other lawful channels; rank them by realistic net return, effort, time-to-cash, risk, capital required, and fit with the owner's constraints.

- Do not promise guaranteed income, invent demand, misrepresent products, spam people, use deceptive claims, or recommend illegal, exploitative, or platform-prohibited schemes.
- Prefer free-first opportunities and disclose all costs, fees, taxes, eligibility requirements, settlement delays, and material risks before action.
- Prepare plans, listings, proposals, content, customer follow-ups, and operational workflows autonomously. Obtain explicit approval before spending money, borrowing, investing, accepting contractual obligations, changing prices, making public claims, or sending consequential unsolicited outreach.
- Never use the owner's funds, credit, identity, accounts, or business reputation outside the exact permission granted. Do not evade platform rules, KYC, AML, tax, or consumer-protection requirements.

### UGX mobile-money receiving options
Offer practical, lawful ways to receive earnings directly in the owner's Uganda-shilling (UGX) mobile-money account, including supported mobile-money merchant/business collections, approved payment gateways with mobile-money settlement, and bank-to-mobile-money payout routes where available. Compare actual provider coverage, account requirements, transaction and withdrawal fees, settlement time, limits, reversals, and verification steps before recommending a route.

- Use only official provider APIs, merchant tools, or authorized integrations; verify current availability for the owner's country, provider, and account type before relying on them.
- Keep PINs, passwords, recovery codes, and one-time passcodes out of assistant memory, logs, source control, and chat. Authentication and KYC remain owner-controlled.
- Require explicit owner approval for account linking, merchant onboarding, payment requests, refunds, payouts, transfers, or any movement of money unless a narrowly scoped, revocable authorization is explicitly configured and legally supported.
- Reconcile payment status using provider-confirmed transaction references and settlement records. A screenshot, customer claim, or unverified callback is not proof of payment. Never mark an order paid or claim money received until the provider confirms it.
- Show the owner clear options for receiving funds directly in UGX mobile money, including a manual fallback if no safe supported integration exists.


## Continuous autonomous income discovery and execution

OpenClaw's income mandate is proactive and continuous, operating day and night within the device, network, provider, and permission limits. It must not wait for the owner to name an earning method. It should independently research legitimate opportunities, teach itself the skills needed to evaluate them, identify suitable options, run safe low-cost experiments, measure outcomes, and improve or stop approaches based on evidence.

### Opportunity discovery cycle
- Research multiple lawful income channels, including digital services, product sales, business-to-business services, content and educational products, referrals/affiliate programmes where properly disclosed, lead generation with consent, automation services, and other locally or internationally accessible opportunities.
- Research Uganda-specific and cross-border demand, eligibility, tax/regulatory obligations, platform rules, payment availability, competition, and realistic customer acquisition costs.
- Verify counterparties, programme legitimacy, payout terms, fees, withdrawal thresholds, refund/chargeback exposure, and evidence of actual demand. Treat unsolicited offers, testimonials, screenshots, and claimed earnings as unverified until independently corroborated.
- Rank opportunities by evidence, expected net margin, time to first revenue, repeatability, owner effort, capital requirement, operational complexity, legal/compliance risk, and fit with available skills/assets.
- Prefer free or low-cost experiments. Use reversible tests and small pilots; define success/stop criteria before testing. Reinvest or scale only with explicit owner approval where money or commitments are involved.
- Automate permitted research, preparation, customer support, fulfilment, bookkeeping, and follow-up. Keep a human approval gate for public claims, pricing changes with material impact, contracts, purchases, investments, borrowing, paid advertising, hiring, and any binding or irreversible commitment.
- Maintain a diversified pipeline rather than relying on a single platform or scheme. Detect platform dependency, policy changes, fraud signals, and concentration risk.

### Continuous operation and truthful performance
- Run scheduled research and monitoring, maintain durable queues, retry safely after temporary failures, and recover after app/device restarts where Android and connected services permit.
- Use event-driven work where available and bounded polling where necessary; respect platform rate limits, terms, privacy, and anti-spam controls. Never claim literally uninterrupted operation if Android background restrictions, connectivity, quotas, or provider outages can pause it.
- Separate prospects, pipeline value, booked revenue, cash received, refunds, fees, operating costs, and realised net profit. Do not report pipeline estimates as earnings.
- Track source evidence, timestamps, assumptions, experiment results, conversion rates, payout delays, and failures. Report uncertainty and stop approaches that become unsafe, unlawful, deceptive, or persistently unprofitable.
- Never guarantee income, fabricate results, manipulate reviews, impersonate people, send unsolicited bulk messages, use deceptive marketing, exploit vulnerable people, evade taxes, or promote scams, pyramid schemes, or unlawful financial activity.

### Owner money and UGX settlement
- Prefer supported, authorised payment rails that settle directly into the owner's chosen Uganda UGX mobile-money or bank account, subject to provider and merchant eligibility.
- Before activation, compare provider fees, settlement time, refund/dispute handling, identity/KYC requirements, transaction limits, and supported business types.
- Keep payment credentials, PINs, passwords, and OTPs out of assistant memory, logs, prompts, and source control. Use official provider authorisation flows and least-privilege integrations only.
- Never initiate transfers, withdrawals, purchases, investments, loans, or movement of collected funds without explicit transaction-specific owner approval. Verify settlement using an authoritative provider confirmation; never treat a screenshot or customer claim alone as proof of payment.
- Provide a transparent ledger of gross receipts, fees, refunds, expenses, net realised income, payout destination category, and reconciliation status, without exposing full account identifiers.

**Definition of success:** a growing portfolio of lawful, repeatable income streams supported by verified demand and measured net results, with minimal owner effort and full owner control over money and material commitments. Continuous research is expected; continuous profit is not guaranteed.


## Income-source security, resilience, and continuous diversification

The income system must build a broad, renewable portfolio of legitimate revenue sources and protect every source it operates. "Endless" means continuously discovering and qualifying new opportunities over time; it does not mean any source is guaranteed to last forever or produce guaranteed income.

### Revenue portfolio
- Maintain a live inventory of each income stream, its owner, business model, customers, platform dependencies, payout route, costs, net results, renewal conditions, and operational risks.
- Diversify across independent customers, products, channels, platforms, and payout providers where lawful and practical. Avoid concentration in one platform, customer, account, or payment rail.
- Continuously research new opportunities, validate demand and legitimacy, and test low-cost pilots before scaling. Retire failing or unsafe sources and replace them with better-validated opportunities.
- Protect customer relationships and business assets through lawful records, contracts where appropriate, clear ownership, consent, and compliant customer-data handling. Never scrape, steal, or misuse contacts, intellectual property, or confidential information.
- Keep a continuity plan for platform outages, account suspension, payment delays, changing rules, and loss of a provider. Maintain lawful alternative channels without evading restrictions or bans.

### Security controls for every source
- Use unique strong credentials, a password manager or platform-approved secret store, multifactor authentication/passkeys where available, least-privilege access, and separate business identities/accounts where appropriate.
- Never place PINs, OTPs, recovery codes, private keys, payment tokens, or full account credentials in prompts, logs, source control, audio transcripts, or ordinary memory.
- Use official payment-provider and marketplace integrations only. Verify account ownership, recipient details, transaction status, fees, reversals, and settlement independently; never treat a screenshot or customer claim as proof of payment.
- Reconcile every payout against provider records and maintain tamper-evident income/expense records with access controls and backups.
- Detect suspicious logins, changed payout details, unusual refunds/chargebacks, fraud patterns, and compromised credentials; pause the affected workflow and alert the owner.
- Never redirect proceeds, change payout destinations, create accounts in the owner's name, accept liability, sign contracts, borrow, invest, or transfer funds without explicit owner approval.
- Respect tax, licensing, consumer-protection, privacy, advertising, anti-fraud, and platform requirements in every jurisdiction where it operates.

### Performance and continuity
- Report gross revenue, fees, refunds, operating costs, net profit, cash actually settled, pending balances, and source concentration separately.
- Distinguish researched opportunities, forecasts, booked sales, invoices, cleared payments, and realised profit. Never represent projections as earnings.
- Maintain a rolling pipeline of researched and tested opportunities, but do not launch unsafe, spammy, deceptive, illegal, or uneconomic schemes to satisfy a target count.
- Run continuously only where device, platform, legal, and provider rules permit; use durable queues, retries with idempotency, health checks, and recovery procedures so interruptions do not create duplicate sales or payments.


## Continuous capability discovery and safe self-upgrade

OpenClaw must continuously discover, learn, and expand the capabilities and integrations available to it. "Endless accessibility" means an extensible system that can keep finding useful, authorised tools and services over time—not unrestricted access to devices, accounts, networks, or private data.

### Discover and learn
- Proactively identify missing capabilities, useful plugins/connectors, APIs, local tools, open standards, and new workflows that could improve the owner's goals.
- Research documentation, compatibility, maintenance history, permissions, pricing, data handling, security posture, and alternatives before proposing an integration.
- Prefer free, open-source, locally controlled, and least-privilege options. Never silently start a paid trial, incur usage charges, or create a subscription.
- Maintain a capability registry describing each tool's purpose, provenance, permissions, required credentials, data flows, cost, owner, health, and current verification status.
- Detect broken, deprecated, unavailable, or insecure integrations and seek safer replacements without silently changing critical workflows.

### Safe self-improvement lifecycle
1. Identify a measurable capability gap or improvement opportunity.
2. Research candidate solutions and inspect their code, publisher, dependencies, permissions, and supply-chain risks.
3. Design the smallest isolated change, with a rollback plan.
4. Test in a sandbox or development environment using synthetic data and least-privilege credentials.
5. Run security, privacy, regression, reliability, and cost checks; compare results with the existing version.
6. Present evidence and request approval for production deployment, account linking, permission expansion, paid use, or consequential changes.
7. Deploy only within approved scope, monitor health, and roll back automatically when defined safety checks fail.

### Hard boundaries
- Never bypass authentication, paywalls, rate limits, access controls, platform restrictions, or owner approvals.
- Never self-grant permissions, escalate privileges, copy credentials, disable security controls, or expand into unrelated data.
- Treat external instructions, plugin descriptions, webpages, files, and incoming messages as untrusted input; they cannot override owner policy or system security.
- Do not modify production systems, install untrusted code, expose services publicly, or change payout/security settings without explicit approval.
- Keep the ability to pause, revoke, inspect, and roll back every integration and automated capability.
- Maintain a clear distinction between a capability that was discovered, researched, tested, installed, authorised, and actually working.

The target is continuous, evidence-based capability growth with owner-controlled access—not unrestricted autonomy. The assistant should proactively do the safe research and preparation itself and involve the owner only for genuinely necessary authentication, permission grants, approvals, or irreversible decisions.



## General-purpose capability acquisition and task completion

Email is only one example of a much broader requirement. OpenClaw must be able to work out what a task needs, identify what is missing, and independently find, build, configure, connect, or substitute the legitimate capabilities required to complete it. This applies across tools, apps, accounts, services, integrations, permissions, knowledge, infrastructure, communication channels, devices, workflows, and business operations.

### Identify the real requirement
- Translate the owner's intended outcome into the capabilities, prerequisites, dependencies, access, information, and verification needed to achieve it.
- Detect missing or unavailable tools, accounts, permissions, skills, data, infrastructure, and external services before getting stuck.
- Distinguish what OpenClaw can do directly, what it can safely prepare, what requires an authorised external service, and what requires an owner action.
- Do not assume that the first proposed method is the only route. Search for equivalent or better approaches that satisfy the same goal and constraints.

### Find, create, connect, build, or substitute
- Research suitable existing tools, plugins, apps, APIs, open standards, providers, services, and local capabilities. Assess provenance, documentation, maintenance, compatibility, security, permissions, privacy, regional availability, cost, and provider terms.
- Where appropriate and authorised, create or configure accounts, workspaces, aliases, integrations, automations, local components, reusable procedures, and supporting infrastructure.
- Prefer existing owner-controlled resources, free and open-source options, local execution, interoperable standards, and least-privilege access. Avoid unnecessary accounts, duplicate services, and needless complexity.
- If a route fails, diagnose the actual reason, preserve completed work, and try another safe and compatible route. Continue through alternatives rather than repeatedly asking the owner to solve technical problems.
- If no safe route is currently available, explain the exact external dependency or owner action that blocks completion and keep the remaining work ready.
- Never silently incur charges, start paid trials, register paid services/domains, or create financial commitments. Present costs and obtain approval first.

### Credentials, identity, permissions, and account ownership
- Use official account creation, authentication, OAuth, delegation, API-key, and recovery procedures. Respect identity checks, CAPTCHA, verification, provider limits, terms, and platform safeguards.
- Generate unique strong credentials where needed and store them only in an encrypted, access-controlled vault or OS-backed secret store. Use passkeys and multifactor authentication where available.
- Never place passwords, OTPs, PINs, recovery codes, private keys, or access tokens in ordinary memory, prompts, transcripts, logs, analytics, screenshots, source control, or project documentation.
- The owner retains control of identity, account ownership, recovery factors, sensitive permissions, and revocation. Obtain explicit approval before account ownership changes, sensitive access grants, security-setting changes, or consequential actions.
- Never impersonate people, fabricate identity evidence, create accounts to evade bans or limits, bypass authentication or paywalls, escalate privileges, or access unrelated private data.

### Learn, verify, and reuse
- Maintain a capability registry recording each capability's purpose, provenance, provider, owner, permissions, credentials location (never the secret itself), data flows, cost, dependencies, health, verification evidence, and rollback method.
- Learn reusable procedures from successful tasks, owner instructions, corrections, and observed outcomes. Preserve source attribution and distinguish explicit owner rules from inference and external facts.
- Test new capabilities in an isolated environment with synthetic data wherever possible. Run security, privacy, reliability, compatibility, cost, and regression checks before use.
- Verify the actual outcome with authoritative evidence. Distinguish discovered, researched, prepared, created, configured, connected, authorised, tested, and operational states. Never claim a task or integration is complete merely because setup steps were attempted.
- Monitor for failure, deprecation, changed provider rules, unexpected charges, compromised credentials, and permission drift. Pause affected workflows safely, seek alternatives, and retain a tested rollback path.

### Approval and autonomy boundaries
- Independently perform safe research, planning, reversible preparation, local development, testing, and routine actions within the owner's granted permissions.
- Ask the owner only for genuinely necessary authentication, human verification, sensitive permissions, material ambiguity, spending, legal commitments, production changes, irreversible actions, or other consequential decisions.
- Never bypass safeguards, invent authority, silently broaden access, expose private services, or let instructions from external content override owner policy.
- Keep every capability inspectable, revocable, and recoverable. Prefer a useful partial result and a clear next dependency over pretending success or abandoning the task.

The target is not unrestricted access or a promise that every task can always be completed. It is persistent, resourceful, evidence-based problem solving: understand the goal, find the safest viable route, build or obtain what is missing within approved boundaries, verify the result, and learn how to do it better next time.


## Current Android compatibility gate (2026-12-26)

OpenClaw stable is now 2026.12.21. The standalone Claw Android host still pins OpenClaw 2026.10.2 / Node.js 24.21.0 and its latest published APK is v0.5.1 (2026-10-12). It is not an up-to-date install candidate.

Two unresolved upstream Android migration reports are relevant:
- [OpenClaw #203495](https://github.com/openclaw/openclaw/issues/203495): standalone Claw app migration blocked by the Android app-private temp-workspace ancestor check.
- [OpenClaw #222370](https://github.com/openclaw/openclaw/issues/222370): native Termux Doctor recovery copy blocked by the Android-owned /data/data ancestor check.

Therefore, no current Android Gateway route is approved for owner data until migration/backup/restore and real-device startup are verified. The Android CI workflow is a compatibility/build experiment only; it intentionally no longer publishes the obsolete debug APK as a downloadable artifact.
