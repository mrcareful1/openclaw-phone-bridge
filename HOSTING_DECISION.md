# OpenClaw hosting decision record

Checked: 2026-12-26

## Non-negotiable requirements

- No paid subscription, payment method, or unapproved spend.
- Gateway process must remain available for inbound messaging and WebSocket sessions.
- Persistent state and credentials must survive restarts.
- Remote access must use authenticated TLS or a trusted private network.
- No public unauthenticated Gateway listener.
- The Android companion is a client, not a Gateway host.

## Current account evidence

The connected Railway workspace currently reports:

- Plan: `trial`
- Remaining trial credit: USD 5
- Current resource usage and bill: USD 0
- Existing `openclaw-recovery-lab` project: diagnostics environment only, with zero services and zero volumes.

This is not evidence of a permanent free always-on allowance. Do not create or start Railway services using trial credit without explicit approval.

The connected Vercel team reports the Hobby plan and currently links only the separate `mrcareful1/mr-careful` repository. Vercel Functions are not a substitute for the persistent OpenClaw Gateway process.

## Hosting options assessed

| Option | Free condition | Why it does not currently qualify as the Gateway host |
|---|---|---|
| Render free web service | 750 instance hours per workspace/month; no card required | Sleeps after 15 minutes idle; free services may restart; no persistent disk or background worker on free compute. |
| Google Cloud Run | Monthly request allowance; scales to zero | Scale-to-zero is not an always-running Gateway. New-customer credits are temporary and require a billing account; not accepted as a no-payment-method solution. |
| DigitalOcean App Platform | Free tier for static sites | Container compute is paid. |
| Vercel Hobby | Free frontend/serverless plan | Serverless functions are not a durable, continuously running Node Gateway host. |
| Cloudflare Containers | Container compute included with the USD 5/month Workers Paid plan | Not zero-cost; instances can sleep, and the included compute allowance is limited. |
| Koyeb free instance | Free instance | Automatically scales to zero after one hour idle; its WebSocket wake connection is limited to a few minutes. |
| Railway current workspace | USD 5 trial credit | Trial credit is finite, not a permanent free tier. No service is currently deployed. |
| GitHub Actions | Repository CI allowance | Jobs are bounded CI tasks, not a persistent Gateway daemon. |

Official references:
- Render free Docker services and limits: https://render.com/hosting/docker
- Google Cloud Run scale-to-zero and request allowance: https://cloud.google.com/run
- DigitalOcean App Platform free-tier scope: https://www.digitalocean.com/pricing/app-platform
- Cloudflare Containers pricing and paid-plan requirement: https://developers.cloudflare.com/containers/platform/pricing/
- Koyeb free-instance scale-to-zero behavior: https://www.koyeb.com/docs/run-and-scale/scale-to-zero
- OpenClaw Android companion requirements: https://docs.openclaw.ai/platforms/android

## Decision

**No qualifying always-on free Gateway host has been verified.** Do not deploy to a sleeping service and describe it as always-on. Do not consume trial credits, add a payment method, or expose the Gateway publicly as a workaround.

The official Android app is a companion node and requires a Gateway on macOS, Linux, or Windows/WSL2. It cannot replace that host. The custom Android bridge in this repository is also a client; its current loopback transport does not make the Gateway run on Android.

## Work that can continue safely without hosting

1. Keep the bridge host-independent and loopback-only until a real host is selected.
2. Maintain reproducible Linux CI for the Node and Android code.
3. Keep the Android client clearly labelled as unverified until it is tested against a running local bridge and Gateway.
4. Re-evaluate a host only when it demonstrably provides persistent process execution, durable storage, authenticated TLS/private networking, and zero mandatory spend.

A user-owned always-on computer or a genuinely free persistent host would satisfy the architecture better than a serverless endpoint. No such machine or qualifying host is currently confirmed.
