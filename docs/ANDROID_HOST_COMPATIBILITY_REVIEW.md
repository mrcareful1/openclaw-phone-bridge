# Android-host compatibility review

Checked: 2026-12-26

## Decision

The standalone Claw Android host is a promising way to avoid the unsupported PRoot Gateway route, but the current pinned build is **not approved for installation or daily use yet**. Keep this work as a research/build experiment until the OpenClaw runtime version and Android migration path are supported and tested.

## Verified version gap

- The bridge PR's APK workflow pins the community-built `AidanPark/openclaw-android` source at commit `aa454a22d9bac29106adbd19bc8638c0e7dd86c3`.
- That build pins OpenClaw `2026.10.2` and Node.js `24.21.0`.
- On 2026-12-26, the latest stable upstream OpenClaw release is `2026.12.19`.
- AidanPark's latest published Claw APK release is `v0.5.1` (2026-10-12); its release notes describe Script v1.3.0 and OpenClaw `2026.10.1`.
- AidanPark issue [#150](https://github.com/AidanPark/openclaw-android/issues/150) is open and reports that the pinned `2026.10.2` version is no longer supported.
- AidanPark issue [#153](https://github.com/AidanPark/openclaw-android/issues/153) is open and documents a failed manual upgrade to `2026.11.6`: the required agent-database migration could not complete because the Android temp-workspace ancestor safety check rejected every writable candidate path.

Do not treat the community app's old pinned runtime as current OpenClaw. Do not bypass the version pin or manually run `npm install -g openclaw@latest` on an installation containing owner data.

## What CI proves—and does not prove

The successful GitHub Actions run for PR #6 proves that the pinned compatibility-fit check, WebView UI build, APK assembly, manifest-permission inspection, checksum generation, and artifact upload completed.

It does **not** prove:
- installation or onboarding on the owner's handset;
- successful Gateway startup on the handset;
- background survival under Android 16 battery/process management;
- WhatsApp or other channel connectivity;
- safe migration or backup/restore of existing OpenClaw state;
- compatibility with current stable OpenClaw.

## Safe test gates

Before considering this route:

1. Obtain an upstream-supported Claw Android release with a verified OpenClaw version at or near current stable, plus matching Node.js and Android patches.
2. Verify the exact source commit, release assets, checksums, package scripts, update path, permissions, and open migration/security issues.
3. Test first in the standalone app's separate app-private data area, without touching the existing Termux/Ubuntu OpenClaw installation.
4. Verify onboarding, Gateway readiness, restart, screen-off/background behavior, encrypted backup, restore, and a real messaging smoke test.
5. Keep only one Gateway running at a time: the standalone app and the existing Termux installation both default to port `18789`.
6. Do not connect live business accounts, approve devices, expose a public listener, or migrate owner data until the tests pass.

## Owner constraints

- Zero-cost only: no payment card, subscription, paid API, paid host, or trial-credit consumption.
- No production deployment, public Gateway exposure, or destructive data operation without explicit owner approval.
- Preserve the existing phone installation and its state.
- Keep OpenClaw separate from the Mr Careful AI project.

## Current outcome

**Hold handset installation of the PR #6 APK.** The APK is a build artifact, not a verified working OpenClaw installation. Continue with source review and upstream compatibility tracking; do not claim the Gateway is running.
