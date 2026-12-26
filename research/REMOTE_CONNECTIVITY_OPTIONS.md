# Remote connectivity options for the OpenClaw phone bridge

Checked: 2026-12-26

## Purpose

A remote transport can connect the Android phone to a Gateway/bridge host, but it cannot supply the compute, memory, durable disk, or always-on process required to run the Gateway. Do not confuse a tunnel or private network with hosting.

## Option A — Tailscale Personal

Published Personal plan: $0 indefinitely for non-commercial personal use, up to 6 users, unlimited user devices. The provider states the Personal plan is for non-commercial use. Source: https://tailscale.com/pricing?plan=personal

Potential use: private phone-to-owner-host connectivity where the use is genuinely personal and within the plan terms.

Limit: do not assume this free plan is eligible for Stemcell Wellness or other commercial operations. Confirm eligibility and terms before any business deployment. Tailscale still requires a running Gateway host.

## Option B — Cloudflare Tunnel

Cloudflare Tunnel is available on all Cloudflare plans and creates outbound-only encrypted connections from a host using cloudflared; no inbound port or public origin IP is required. Source: https://developers.cloudflare.com/tunnel/

Important: Tunnel provides connectivity, not compute. The Gateway must already be running on a supported host. Routing a hostname to a bridge does not itself provide application authentication. Access controls, device identity, owner approval, rate limits, and strict origin restrictions must be separately configured and tested. Never publish an unauthenticated Gateway or owner console.

Quick Tunnels are temporary and use a changing trycloudflare.com hostname; they are not a persistent production transport. Source: https://developers.cloudflare.com/tunnel/concepts/

## Design decision

Keep the bridge transport adapter-neutral. Add a private-network adapter first where the owner has a suitable host and plan eligibility. A Cloudflare Tunnel adapter may be evaluated separately for protected ingress, but must remain disabled by default and must not bind the bridge to a public interface.

Neither option resolves the current Gateway-host blocker. No account was created, no tunnel was configured, and no traffic was exposed.
