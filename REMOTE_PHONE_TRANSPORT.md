# Remote phone transport architecture decision

Checked: 2026-12-26
Status: architecture decision for implementation; no remote endpoint or host has been created.

## Verified current limitation

The current Android client constructs its API base URL as `http://127.0.0.1:18790/`. The bridge server binds only to `127.0.0.1` and validates the matching loopback Host header. This is intentionally safe for a same-device prototype, but it means the Android app cannot reach a bridge running on a separate Altare Gateway host. A remote Altare deployment must not be described as phone-ready until this transport gap is solved and tested.

The official OpenClaw Android companion is a separate option: it connects to a running Gateway and does not require this custom bridge. It does not provide the custom bridge's offline queue and connector features.

## Recommended one-app architecture for the free-host constraint

Altare Always Free currently advertises one app/server slot. Do not assume there is room for a separate Gateway app and bridge app. If the custom bridge is required, evaluate a single container image based on the official OpenClaw prebuilt image, with three local processes:

1. OpenClaw Gateway on loopback port 18789.
2. The bridge API on loopback port 18790.
3. A small reverse proxy (for example, Caddy) bound to the single Altare ingress port.

The reverse proxy should route:
- `/bridge/*` to the loopback bridge API, stripping only the `/bridge` prefix.
- All other Gateway paths, including WebSocket upgrades, to the loopback Gateway.

The Android client would use a configurable HTTPS base URL ending in `/bridge/`. It must reject non-HTTPS remote URLs, credentials embedded in URLs, query strings, fragments, and redirects. A local development exception may allow HTTP only for explicit loopback addresses.

The bridge process itself remains loopback-only. Do not bind the bridge API directly to a public interface. Do not expose its internal port as a second public port. The reverse proxy is the only public ingress and TLS is terminated by the hosting platform; test the actual forwarded host, path, and WebSocket behavior before enabling any account.

This is a candidate architecture, not a proven Altare feature. Confirm that the platform forwards arbitrary paths and WebSocket upgrades to the app's single primary port. If path routing or WebSockets fail, do not weaken authentication or expose a second unauthenticated port.

## Security requirements

- Preserve OpenClaw Gateway token authentication and device pairing.
- Preserve bridge HMAC request signatures, durable replay protection, and owner-token approval.
- Keep the Gateway's own listener loopback-only inside the container; no direct Gateway port bypass around the reverse proxy.
- Restrict the public Host header to the exact assigned hostname. Reject unexpected hosts and ambiguous forwarded-host headers.
- Require TLS at the platform ingress; the Android app must connect only with HTTPS.
- Keep pairing claims, owner-console requests, and device requests behind HTTPS.
- Do not trust arbitrary client-supplied `X-Forwarded-*` headers. The reverse proxy/platform boundary must overwrite forwarded headers, and the app must not use them as an authentication identity.
- Rate-limit unauthenticated pairing requests and owner authentication attempts; retain short pairing expiry and explicit owner approval.
- Keep owner token and Gateway token server-side only. The Android app receives only its per-device credential after owner approval.
- Preserve request-size, response-size, timeout, idempotency, and unknown-delivery protections.
- Do not enable CORS for arbitrary origins. The native Android client does not need browser cross-origin access.
- Persist Gateway state and bridge device/replay/outbox state on durable local storage. Use separate directories and explicit backup/restore tests.
- Treat OpenClaw config, databases, OAuth sign-ins and backups as secrets. OpenClaw documents OAuth tokens in the config directory as plaintext; use encrypted off-provider backups and restrictive host access.

## Container and release requirements

- Start from the official OpenClaw image and pin the exact base-image digest after checking its architecture and runtime user.
- Add only the bridge runtime and reverse proxy; do not build OpenClaw from source on the free host.
- Use a small, deterministic process supervisor that starts all required processes, fails the container if Gateway or proxy exits unexpectedly, forwards SIGTERM, and does not silently restart a failed security-critical process forever.
- Keep automatic image updates disabled. Upgrade only after reviewing the base image and bridge changes, taking a backup, and passing synthetic recovery tests.
- Build and scan the combined image in GitHub Actions before it is considered for Altare. Publishing a public image or deploying it requires a separate owner-approved step.
- Keep the free-host limit to one app, one public ingress port, no paid bolts, no paid token plan, no usage billing and no payment method.

## Required verification before calling the phone bridge operational

1. Test reverse-proxy routing for the Gateway UI/API and WebSocket upgrade.
2. Test `/bridge/` routing and exact prefix stripping.
3. Test that direct access to ports 18789 and 18790 is impossible from outside the container.
4. Test unexpected Host headers and spoofed forwarded headers are rejected.
5. Test HTTPS-only remote Android endpoint configuration and redirect rejection.
6. Pair the owner's Android device through the remote HTTPS endpoint and verify owner approval is required.
7. Verify HMAC authentication, replay rejection, device revocation and owner-token protection.
8. Test queue recovery, ambiguous delivery, cancellation and no automatic resend after app/process restart.
9. Test persistence across container restart and redeploy, plus encrypted backup/restore.
10. Verify the Gateway and bridge remain healthy after restart, and that a failed child process causes a safe container failure rather than a partial insecure service.

Use synthetic data only until every check passes. No WhatsApp, customer conversations, email, social account or real connector is to be connected before explicit owner approval.

## Decision

For the current one-app free-host candidate, the recommended direction is a single reviewed container with Gateway + loopback bridge + one HTTPS reverse proxy. This avoids consuming a second app slot and avoids exposing the bridge or Gateway directly. The design is not yet implemented or validated. If the owner only needs chat initially, the official OpenClaw Android companion can be evaluated separately against the Gateway's HTTPS/WSS endpoint while custom bridge work continues.

## References

- OpenClaw official Docker image and image guidance: https://docs.openclaw.ai/install/docker
- OpenClaw Docker storage/networking: https://docs.openclaw.ai/install/docker/networking-and-storage
- OpenClaw Gateway security/network exposure: https://docs.openclaw.ai/gateway/security/network-exposure
- Altare Always Free limits: https://altare.gg/en/help/billing/free-package-limits
- Altare Docker Apps: https://docs.altare.gg/apps/docker
