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


## Free-host candidate review: GratisVPS

Checked: 2026-12-26

GratisVPS advertises a $0 one-year KVM VPS with 2 vCPU, 2 GB RAM, 40 GB NVMe and no payment card. Its own terms say free instances have no uptime guarantee or support commitment, share hardware/network capacity, and are deleted with all data at the end of the term. Its privacy policy says the website is ad-funded and uses Google advertising.

Independent trust evidence is weak and concerning:
- Trustpilot currently shows an unclaimed profile, 18 reviews, a 1.8/5 score, and 94% one-star reviews. Multiple reviewers allege that account activation or VPS provisioning was blocked after registration. Reviews are user-generated and are not conclusive proof of fraud, but the pattern is a material risk signal.
- WHOIS shows the domain registrant is privacy-protected; the public record does not independently establish the legal operator.
- The provider's own terms disclaim uptime and support commitments and place all backup responsibility on the user.

References:
- Provider terms: https://gratisvps.net/terms.html
- Provider privacy policy: https://gratisvps.net/privacy.html
- Provider free-plan specifications: https://gratisvps.net/plans.html
- Trustpilot review profile: https://www.trustpilot.com/review/gratisvps.net
- WHOIS record: https://www.whois.com/whois/gratisvps.net

**Decision:** Do not use GratisVPS for owner messages, credentials, business conversations, or the primary OpenClaw Gateway. At most it could be considered for a disposable, non-sensitive staging test after the account and provisioning flow are independently verified. It is not a qualifying trusted production host.


## Upstream status recheck: 2026-12-26

The current OpenClaw stable release is now `2026.12.21` (published 2026-12-25), not `2026.12.19` as recorded in the first review.

The Android compatibility risk is broader than the standalone Claw app:
- OpenClaw core issue [#203495](https://github.com/openclaw/openclaw/issues/203495) remains open and was updated 2026-12-25. It documents the Claw App migration failure on `/data/user/0`.
- OpenClaw core issue [#222370](https://github.com/openclaw/openclaw/issues/222370) remains open and documents a separate native Termux failure on Android 16: `doctor --fix` cannot complete its pre-repair SQLite recovery copy because the ancestor check reaches Android-owned `/data/data`.
- Claw Android issue [#153](https://github.com/AidanPark/openclaw-android/issues/153) remains open with no maintainer response recorded.
- Claw Android issue [#150](https://github.com/AidanPark/openclaw-android/issues/150) remains open and flags its old `2026.10.2` pin.

This means neither the app-private Claw host nor a return to native Termux currently has a verified safe migration path for owner data. The Android-specific migration blocker is not solved merely by moving to the latest OpenClaw release.

## CI artifact handling

The workflow is retained as a source/build compatibility experiment against the exact old upstream pin. Its successful build must not be mistaken for a current or installable OpenClaw distribution. The workflow should not publish or retain an APK artifact while the pinned runtime is obsolete and the migration route is unresolved. The build output may be inspected within the CI job only.


## Maintainer review findings: migration path and safety boundaries

A maintainer-linked automated review comment on OpenClaw issue #203495 (2026-12-25) adds important detail:

- Current main and v2026.12.20 still retain the temporary-workspace ancestor check that rejects the reported Claw App filesystem layout.
- Gateway startup now has an in-place state migration path for v24 agent databases, with tests that check schema upgrade and session-row preservation on ordinary temporary directories.
- That automatic migration has **not** been verified on the affected Claw App device and its app-private filesystem layout.
- The proposed path-based workaround in upstream PR #203509 is incomplete: the next fs-safe admission check independently rejects the same Android-owned ancestor. Skipping checks based only on an Android-looking path would weaken security on ordinary Linux and is not acceptable.
- The safe next upstream test is to run v2026.12.20 or newer against a copied v24 database on the actual Claw App runtime, verify session preservation and Gateway readiness, and separately test Doctor recovery.

The maintainer review of native Termux issue #222370 also clarifies that the reported pre-repair recovery-copy refusal is a warning, and may not be the fatal maintenance error. The first fatal error, runtime platform value, exact canonical staging path, and filesystem owner/mode need to be captured on a disposable copy before proposing any fix. Do not use chmod workarounds or path-based exceptions.

The separate Linux PID-namespace sentinel PR [#195664](https://github.com/openclaw/openclaw/pull/195664) remains open and unmerged. It addresses a different process-identity issue and does not fix the Android temp-workspace or SQLite staging ancestor checks described above.

**Updated decision:** The Gateway startup auto-migration is a possible recovery route worth testing on a copied database, not a verified solution. The owner’s existing state remains untouched. No migration, chmod, patch bypass, or install is authorised by this research.


### Previously published CI artifacts

Earlier workflow runs published short-lived debug APK artifacts before the upload step was removed. Those historical artifacts may remain downloadable until their GitHub retention expiry (the checked artifacts were due to expire 2027-01-02). They are obsolete OpenClaw 2026.10.2 builds and must not be installed or treated as supported releases. The current workflow no longer publishes APK artifacts.


## Current-release compatibility probe result: OpenClaw 2026.12.21

A no-install package inspection was run with AidanPark's own `tests/verify-openclaw-fit.sh`, comparing OpenClaw 2026.12.21 against the pinned 2026.10.2 baseline and Node.js 24.21.0. The script downloads package tarballs for inspection only; it does not install or execute OpenClaw.

**Result: FAIL — not compatible with the current Android patch set.**

- Node.js engine check: PASS. OpenClaw 2026.12.21 declares `>=24.16.0 <25 || >=26.1.0`, which includes the pinned Node.js 24.21.0.
- Android hard-link fallback patch check (G1): FAIL — `todo=4 already=4 problems=12`. The patch reports multiple `NOMATCH` cases, including Gateway PID-namespace code and native-copy fallback code.
- Package completeness check (G2): PASS.
- Review flags: `@openclaw/fs-safe` changed from 0.24.2 to 0.29.1; 63 dependency changes were reported; 27 new `/proc` path shapes and broader usage were reported; hard-coded path and hard-link call counts changed.

This confirms that simply changing the OpenClaw version pin to 2026.12.21 would be unsafe. The Node version is compatible, but the Android-specific patch set is not. The fit script is intentionally conservative and its failure blocks a version bump until the patch set is reviewed and retested. No OpenClaw package was installed and no handset data was touched.


### Previously published CI artifacts

Earlier workflow runs published short-lived debug APK artifacts before the upload step was removed. Those historical artifacts may remain downloadable until their GitHub retention expiry (the checked artifacts were due to expire 2027-01-02). They are obsolete OpenClaw 2026.10.2 builds and must not be installed or treated as supported releases. The current workflow no longer publishes APK artifacts.

## No-Termux route and official Android app distinction: 2026-12-26

The official OpenClaw Android app is a **companion node**, not a Gateway host. Official documentation requires a running Gateway on macOS, Linux, or Windows/WSL2. Installing the official Android app alone will not solve this phone-hosting problem.

The community AidanPark Claw app is a separate no-Termux host option. Its current repository documentation describes:
- a bundled terminal and WebView dashboard, with setup performed inside the app;
- an independent app-private installation that does not alter an existing Termux setup;
- approximately 2 GB of free storage required;
- a shared default Gateway port (18789) between the app and Termux, so only one may run at a time;
- an OpenClaw core pin at 2026.10.2 and Node.js 24.21.0, with updates guarded by the project rather than arbitrary `openclaw update`.

The app is therefore a possible separate fresh-install environment, but it is not a safe drop-in migration for the existing Ubuntu/Termux workspace. Its app-private state is separate, and the Android migration issue remains open. Installing it alongside the existing setup would require a controlled data-export/restore and one-Gateway-at-a-time test; neither has been performed. No APK installation is authorised or claimed.

The official OpenClaw Android companion documentation is at https://docs.openclaw.ai/platforms/android. The community host source and its compatibility/version pin are documented at https://github.com/AidanPark/openclaw-android. Its no-Termux mode is still an embedded terminal/runtime; it removes the separate Termux app requirement, not the underlying terminal environment.

**Updated route assessment:** Do not switch the existing owner installation to the official companion app expecting a local Gateway. Keep the community Claw app as a potential parallel, isolated test only after a recoverable backup of current state is available and the user explicitly approves the phone-side install. The existing Gateway and owner data remain untouched.


## Source-level explanation of the 2026.12.21 fit failure

A direct source read of OpenClaw v2026.12.21 confirms that `src/infra/gateway-lock-payload.ts` now reads `/proc/self/ns/pid` with `readlinkSync`, then validates a Linux namespace requiring a PID namespace inode. On read/validation failure it caches and returns `null`. The older Android patch searches for a different `statSync(...).ino.toString()` expression, so its pattern no longer matches the built Gateway-lock bundles.

The downstream recovery classifier returns `unknown` when the current process namespace is unavailable. Therefore, simply treating the new catch-and-return-null code as an already-fixed Android case would be unsafe: it can still fail closed when examining a prior lock. Any replacement must provide a trustworthy Android process/boot identity without weakening namespace isolation on ordinary Linux or containers, and must be verified on the affected handset.

The same 2026.12.21 fit log reports native-copy fallback shape changes in `container-env-file.resource.js`, `shared-worker-host-root-impl`, and `managed-handoff-runtime`. Those are separate from the PID namespace change and must be handled individually. The 2026.12.21 package's `@openclaw/fs-safe` dependency is 0.29.1; current fs-safe documentation has since described placeholder-rename copy fallback for Android/Termux, but that later behavior must not be assumed to exist in 0.29.1 or in OpenClaw's other bundled copies.

References:
- OpenClaw v2026.12.21 source: https://github.com/openclaw/openclaw/blob/v2026.12.21/src/infra/gateway-lock-payload.ts
- OpenClaw v2026.12.21 lock classification: https://github.com/openclaw/openclaw/blob/v2026.12.21/src/infra/gateway-lock-recovery-namespace.ts
- Current fs-safe copy behavior: https://github.com/openclaw/fs-safe/blob/main/docs/writing.md

**Decision:** keep the candidate version gate failing. Do not label these patterns as harmless or bypass the checks until a replacement patch and device-level tests prove the same lock ownership and file-publication guarantees.
