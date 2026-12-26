# Android-hosted OpenClaw Gateway feasibility

Checked: 2026-12-26

## Decision

Do not replace Termux with the current upstream Node.js Mobile runtime as an OpenClaw Gateway host. Keep the native Android app as a companion/client until a compatible runtime is proven.

## Verified compatibility blockers

- Current OpenClaw installation requirements are Node.js 24.16.0+ on the 24.x line or 26.1.0+ (with newer security-patched releases recommended). Official docs: https://docs.openclaw.ai/install
- The latest official Node.js Mobile release found during this review is 18.20.4, which is below OpenClaw's supported Node versions. Release: https://github.com/nodejs-mobile/nodejs-mobile/releases
- Node.js Mobile documents unsupported Node APIs on mobile and states that multiple Node runtime instances are not supported: https://nodejs-mobile.github.io/docs/guide/faq/
- Its Android testing documentation says tests requiring spawning/forking processes are skipped because process spawning/forking is unsupported: https://github.com/nodejs-mobile/nodejs-mobile/blob/main/doc_mobile/TESTING.md
- OpenClaw's supported installation platforms are macOS, Linux, and Windows/WSL2; the official Android app is a companion node, not a Gateway host: https://docs.openclaw.ai/install and https://docs.openclaw.ai/android

## Implications

1. The existing Android APK build proves only that the companion app compiles; it does not prove that Android can host OpenClaw.
2. Bundling Node.js Mobile 18 would not satisfy the OpenClaw runtime contract.
3. Building and maintaining a custom Node 24/26 Android runtime would be a substantial native toolchain project, and process-spawning/API compatibility would still need to be resolved and tested. Do not claim feasibility until an actual OpenClaw smoke test passes on a physical handset.
4. Do not weaken OpenClaw platform/version checks or fake a supported Node version.
5. Do not ask the owner to reinstall Termux or run shell commands.

## Next acceptable paths

- Continue investigating genuinely free, persistent Linux compute with no mandatory payment method.
- Keep the bridge and Android companion host-independent, secure, and testable.
- If a future Android runtime fork is explored, begin with a disposable proof-of-concept branch and test Node version, SQLite/WAL safety, required native modules, child-process assumptions, foreground-service survival, Doze behavior, and reboot recovery before integrating it.

## Safety boundary

No production deployment, paid service, payment method, public unauthenticated Gateway, destructive state change, or automatic security bypass is authorized by this research.
