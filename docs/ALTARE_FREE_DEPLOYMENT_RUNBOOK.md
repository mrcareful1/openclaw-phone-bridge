# Altare Free Deployment Runbook

This runbook is for the OpenClaw Phone Bridge Docker App. It is intentionally free-first.

## Safety gates

- Use the Always Free plan only.
- Do not add a payment method, enable usage billing, buy bolts, upgrade a plan, or accept a paid add-on.
- Do not deploy until the console shows the app can fit inside the currently available free resource pool.
- Do not expose the OpenClaw Gateway port. Only the bridge HTTP port is public; the Gateway must remain on 127.0.0.1 inside the container.
- Keep automatic image updates disabled. Deploy only an explicitly reviewed immutable image digest.
- Keep secrets out of Git, workflow logs, chat messages, and image labels.

## Current image source

The Dockerfile pins the upstream OpenClaw base image to an immutable linux/amd64 digest. The container exposes bridge port 8080 and stores durable state beneath /data.

The repository includes a manual GitHub Actions workflow at .github/workflows/publish-private-container.yml. It is deliberately manual and requires the workflow to be available on the repository's default branch before it can be dispatched. It publishes a private GHCR image tagged with the source commit and emits SBOM/provenance metadata. It does not publish on pull requests.

For a private GHCR image, Altare's Docker App configuration needs a registry username and a narrowly scoped token that can read the package. Do not place that token in this repository.

## Console preflight

Before creating the app, verify in the account console:

1. Team plan is Always Free ($0).
2. Available memory, CPU, disk and server slots are shown in the console.
3. No payment method or usage billing is required or enabled.
4. The free pool can accommodate the OpenClaw process, bridge, image unpacking headroom and persistent data.
5. Docker Apps support linux/amd64 in the selected region.
6. A persistent data folder can be set to /data.

If the free pool is too small, stop. Do not resize beyond the free pool or activate billing.

## Docker App settings

- Image: the exact private GHCR image reference produced by the manual publish workflow.
- Registry: private GHCR credentials with package read access only.
- Port: 8080 (or the assigned SERVER_PORT if the platform supplies one).
- Persistent data folder: /data.
- Automatic updates: off.
- Start command: leave the image default.
- Platform: linux/amd64.

## Required environment variables

Generate independent cryptographically random secrets for each key. Use at least 32 random bytes per key; never reuse one key for another purpose.

- BRIDGE_DEVICE_STORE_KEY
- BRIDGE_REPLAY_STORE_KEY
- BRIDGE_OWNER_TOKEN
- OPENCLAW_GATEWAY_TOKEN

Altare supplies ALTARE=1, ALTARE_URL and SERVER_PORT for the app. Do not manually override platform-reserved ALTARE variables.

## Post-deploy verification

Do not call deployment complete until all checks pass:

- App is running and has a stable HTTPS address.
- /healthz returns the expected service identity over HTTPS.
- The owner console is served with no-store headers.
- Owner-only routes reject requests without the owner bearer token.
- Invalid Host, origin and non-HTTPS forwarded requests are rejected.
- Device pairing requires explicit owner approval.
- Device requests use signed authentication and durable replay protection.
- OpenClaw Gateway listens only on loopback and is not directly reachable from the public network.
- Restart the app and confirm paired devices, replay state and workspace data persist.
- Confirm logs do not contain secrets or message contents.
- Confirm the console still shows Always Free and no billing/paid resource use.

## Known limitations

The CI smoke test verifies container startup and the bridge's expected HTTPS edge contract with simulated headers. It does not prove Altare's live proxy header behavior, actual account quotas, persistent volume behavior after a real redeploy, or a live phone pairing session. Those must be verified against the real app before use.
