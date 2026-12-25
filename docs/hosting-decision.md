# OpenClaw Gateway hosting decision

**Audit date:** 2026-12-26  
**Decision status:** no deployment authorized; no qualifying always-on free host verified.

## Required properties

A host must:
- Run the OpenClaw Gateway continuously, not as a short-lived request handler.
- Accept the Gateway's WebSocket connection from the Android companion through a secure `wss://` endpoint.
- Preserve Gateway state, credentials and pairing data across restarts.
- Support a secure operator-controlled pairing and approval process.
- Have a verified no-cost allowance sufficient for continuous operation, with no surprise billing, trial-credit dependency or required paid upgrade.
- Be operable without requiring the owner to use Termux/Ubuntu commands.

## Account inspection

### Railway
The connected Railway workspace is on a trial with $5 credit. The existing `openclaw-recovery-lab` project contains an empty `diagnostics` environment and no services. No deployment was created. A deployment would consume trial credit, so this is not accepted as a permanent free host.

### Vercel
The connected Vercel team is on Hobby and has a linked project for `mrcareful1/mr-careful`. That is the separate Mr Careful AI project and is not to be changed or repurposed for OpenClaw.

Vercel Daemons are an interesting experimental option: they can run persistent pull-based processes on Hobby, but the team allowance is 5 active CPU-hours and 420 GB-hours of provisioned memory per month. A 1 GiB daemon consumes the memory allowance in about 17.5 days. Daemons cannot accept inbound HTTP/TCP and do not have persistent local storage. They therefore cannot serve as the sole native OpenClaw Gateway endpoint without additional proxy and persistence infrastructure, and their free quota is not enough for month-long continuous operation.

Vercel Functions are also unsuitable as the Gateway process: Hobby invocation duration is capped at 300 seconds.

### Google Cloud Free Tier
Google documents one always-free e2-micro VM in selected US regions, but the Free Tier requires an active Cloud Billing account; usage beyond the free allowance is billable, and trial resources are stopped when the free trial closes unless the account is upgraded. This does not meet the current no-payment/no-paid-account constraint without inspecting an existing billing account, and no Google Cloud account or billing resource was created.

### GitHub Actions
Suitable for CI, tests and bounded jobs only. It is not an always-on Gateway host.

### Oracle Always Free
Could provide a conventional Linux VM, but Oracle's official signup instructions require a credit/debit card for identity verification and may place a temporary authorization hold. This conflicts with the owner's no-payment-method requirement. No account, card, VM or resource was created. Do not pursue this route unless the owner changes that constraint.

## Decision

There is currently no verified, no-cost, always-on Gateway host in the connected accounts. Continue repository-level engineering and safe diagnostics. Do not deploy to Railway, consume trial credits, create a paid account, add a payment method, modify the separate Mr Careful AI Vercel project, or expose a Gateway publicly.

The next viable route must meet all required properties above before deployment is considered. If none exists without payment or owner-side device commands, report that as the actual hosting blocker rather than disguising a time-limited trial as free hosting.

## Official references

- OpenClaw Android companion: https://docs.openclaw.ai/platforms/android
- Vercel Daemons: https://vercel.com/kb/guide/vercel-daemons
- Vercel Hobby limits: https://vercel.com/docs/plans/hobby
- Vercel Function limits: https://vercel.com/docs/functions/limitations
- Oracle Free Tier signup: https://docs.oracle.com/en-us/iaas/Content/GSG/Tasks/signingup_topic-Sign_Up_for_Free_Oracle_Cloud_Promotion.htm

- Google Cloud Free Tier: https://docs.cloud.google.com/free/docs/free-cloud-features
- Oracle payment verification requirement: https://docs.oracle.com/en-us/iaas/Content/GSG/Tasks/signingup_topic-Sign_Up_for_Free_Oracle_Cloud_Promotion.htm


## Android-only host candidates checked

### mithun50/openclaw-termux (standalone Flutter APK)

- MIT-licensed and has a standalone Flutter APK; its UI offers one-tap setup, gateway start/stop and a foreground service, so the owner would not need to type Termux commands.
- The app still runs Ubuntu through PRoot and installs OpenClaw inside that environment. Its ProcessManager binds the host `/proc` into the guest. It therefore does not remove the missing `/proc/self/ns/pid` compatibility condition seen in the current Android/PRoot recovery.
- The audited source does not include the guarded PID-namespace fallback from upstream PR #195664. Its latest published app tag is `v2026.11.28`; its setup installs the OpenClaw npm package dynamically rather than pinning the Android-tested Gateway build. The current OpenClaw npm release is `2026.12.20`, and direct source inspection of `v2026.12.20` confirms it still calls `readlinkSync("/proc/self/ns/pid")` without the proposed ENOENT fallback.
- Its Gateway configuration helper defaults `gateway.nodes.pairing.autoApproveLocal` to true when unset. That silently approves local node pairing and conflicts with this project's approval-first requirement. The Android manifest also declares `MANAGE_EXTERNAL_STORAGE`; the app's privacy policy says it is opt-in and should remain off.
- Its privacy policy states that the app does not collect analytics or telemetry, but that is a developer statement, not an independent security audit.

**Decision:** do not ask the owner to install it as-is. It would reintroduce the same PRoot class of issue and its local auto-approval default must be corrected first.

References:
- https://github.com/mithun50/openclaw-termux
- https://github.com/mithun50/openclaw-termux/releases/tag/v2026.11.28
- https://github.com/mithun50/openclaw-termux/blob/main/flutter_app/lib/services/gateway_service.dart
- https://github.com/mithun50/openclaw-termux/blob/main/docs/privacy-policy.html

### Yhoanes/openclaw-android

- Claims a native ARM64 Android Gateway with no Termux or PRoot and documents Android Keystore-backed token storage.
- Its public repository currently documents OpenClaw `v2026.11.13` / app `v2026.12.1-r1`, only a small public commit history, and a minimum 4 GB RAM requirement.
- Its repository license is BY-NC (non-commercial) with mandatory attribution. Commercial use, bundling or distribution requires written permission. That excludes it for this business deployment.
- Its documentation also describes custom native shims around PID-namespace and SQLite ownership behaviour; these would need a separate security review before any use.

**Decision:** do not install or adapt it for this project. Its license is incompatible with the intended business use, and the native ownership shims are not independently validated here.

References:
- https://github.com/Yhoanes/openclaw-android
- https://yhoanes.github.io/openclaw-android/


## Additional no-card VPS and private-network checks

### GratisVPS (staging candidate only)

Its published free plan offers 2 vCPU, 2 GB RAM, 40 GB NVMe and 5 TB monthly traffic for one year, with email-only signup and no card. The terms explicitly say there is no uptime guarantee or support commitment, hardware/network are shared, and the VM plus all data are deleted automatically at the end of the year. The provider places the offer in a learning/testing category and points production users toward paid plans.

This is materially better for a temporary staging host than the $5 Railway trial, but it is not a dependable production host for a business WhatsApp Gateway. Do not put live customer conversations, WhatsApp session credentials or business secrets on it until the owner explicitly approves the provider and accepts the no-SLA/one-year deletion risk.

Official references:
- https://gratisvps.net/
- https://gratisvps.net/terms.html
- https://gratisvps.net/privacy.html
- https://gratisvps.net/free-vps-server.html

### Simafri Free VPS

The advertised no-card plan is only 0.5 vCPU, 512 MB RAM plus 1 GB swap and 5 GB storage. It also requires a domain and a visible attribution link on the website homepage. The owner previously rejected buying a domain, and this resource size is too constrained for a dependable OpenClaw Gateway.

Reference: https://www.simafri.com/en/free-vps/

### Tailscale Personal

Tailscale Serve would provide a private HTTPS/WSS endpoint with a MagicDNS hostname and TLS, without opening the Gateway publicly. However, Tailscale explicitly limits its free Personal plan to non-commercial use. It must not be used for this business workload. A paid business plan is outside the current no-paid-services constraint.

References:
- https://tailscale.com/pricing
- https://tailscale.com/docs/features/tailscale-serve
- https://tailscale.com/docs/how-to/set-up-https-certificates

## Hosting decision after expanded search

- **Business production:** no qualifying no-cost, no-card, no-domain, business-permitted host with an uptime commitment has been verified.
- **Temporary staging:** GratisVPS is a possible one-year test host, but only after the owner approves the provider and its no-SLA/data-deletion terms.
- **Phone-only local hosting:** the available standalone APK options either retain the same PRoot namespace failure and unsafe local auto-approval default, or have a non-commercial license and stale/custom native runtime. None is safe to install as-is.
- **No action taken:** no account created, no provider accepted, no credentials collected, no deployment made, and no live WhatsApp data moved.


## Preferred free network architecture: NetBird Cloud peer mesh

NetBird Cloud's Free plan is listed at €0 for up to 5 users and 100 machines. It includes WireGuard-based peer-to-peer encryption, access controls, private DNS and NetBird SSH. The current pricing page also lists Reverse Proxy in Free, but the hosted proxy has additional terms and best-effort limits.

For the privacy-first production design, use NetBird as a private mesh only (not its hosted reverse proxy):

1. The Linux Gateway host and Android phone each join the owner's NetBird network.
2. OpenClaw Gateway remains bound to loopback with token authentication.
3. Caddy listens only on the host's NetBird interface and forwards WSS to the loopback Gateway.
4. A free DuckDNS hostname plus DNS-01 ACME certificate gives the Android companion a publicly trusted TLS name. The DNS name resolves to the private NetBird address for the owner's peers.
5. The Android companion connects to \`wss://<approved-hostname>\` through the NetBird tunnel. No public Gateway port is opened and no third-party HTTP proxy terminates the application TLS.

DuckDNS offers free subdomains and an HTTPS update API; its FAQ says it stores the email, IP, token, domains and target IPs and states that this information is not sold. Its token must be kept secret and never committed to Git. DNS-01 certificate issuance can be automated with the DuckDNS API.

Official references:
- NetBird Free plan and features: https://netbird.io/pricing
- NetBird account setup with Google/GitHub SSO: https://docs.netbird.io/get-started
- NetBird Android client: https://docs.netbird.io/get-started/install
- DuckDNS FAQ and privacy statement: https://www.duckdns.org/faqs.jsp
- DuckDNS API specification: https://www.duckdns.org/spec.jsp
- ACME DNS-01 DuckDNS integration: https://github.com/acmesh-official/acme.sh/wiki/dnsapi

### Hosted NetBird Reverse Proxy — staging fallback only

NetBird Cloud's hosted Reverse Proxy is now available in beta on the Free plan and provides a free \`*.netbird.services\` domain. HTTP mode supports WebSockets but terminates TLS at NetBird's edge; do not use HTTP mode for the OpenClaw Gateway because that would place the Gateway session and token inside the proxy's TLS trust boundary.

The L4 TLS mode is more private: the NetBird proxy routes by SNI and passes the encrypted TLS connection through to the backend without terminating it. The backend must own the certificate and terminate TLS itself. The NetBird proxy source's \`setupTLSMapping\` implements a raw TCP/SNI route and marks the mapping active; a live ACME TLS-ALPN-01 test is still required before relying on this arrangement.

Important limits and legal caveat:
- The hosted reverse proxy is beta, shared and best-effort. NetBird may rate-limit or limit bandwidth, connections and session duration, rotate endpoints, or suspend service; it provides no uptime guarantee.
- NetBird's Terms §3.1 prohibit reselling, sublicensing or commercially exploiting Hosted Proxy Services without written authorization. Internal use for the owner's own business is not clearly defined in that clause. Do not use this hosted proxy for live business traffic until the terms are clarified; it is only a test option with synthetic data.
- NetBird states it does not monitor or control proxied traffic, but HTTP mode still terminates TLS at the edge. L4 TLS passthrough is the only mode considered for end-to-end application encryption.

References:
- https://docs.netbird.io/manage/reverse-proxy
- https://github.com/netbirdio/netbird/blob/main/proxy/server.go
- https://netbird.io/terms


### Vertex Nodes (higher-capacity staging candidate)

Vertex Nodes advertises a no-card Proxmox KVM VPS with 4 GB RAM, 2 vCores, 50 GB NVMe and native IPv6. It requires Discord OAuth and allocates machines subject to regional stock. Public IPv4 is paid; the NetBird peer-mesh design does not require a public IPv4 address.

Its published terms are dated July 2025 and state that services may be modified, suspended or discontinued, and that users are responsible for backups. The current free VPS page does not provide a clear free-tier retention guarantee. Its privacy policy states that personal information is not sold, but the provider's operational history and free-tier durability have not been independently verified.

**Decision:** a possible higher-capacity staging host only. Do not store live WhatsApp sessions or business data there. Do not top up BOLTs or buy IPv4.

References:
- https://vertexnodes.top/vps
- https://vertexnodes.top/terms-of-services
- https://vertexnodes.top/privacy-policy

### Host comparison

| Provider | Free baseline | Account requirement | Durability / trust caveat | Decision |
|---|---|---|---|---|
| GratisVPS | 2 vCPU, 2 GB RAM, 40 GB NVMe, 5 TB traffic, one year | Email; no card | Shared infrastructure, no uptime/support commitment, VM and data deleted at term end | Preferred for a clearly time-bounded, low-risk staging test |
| Vertex Nodes | 2 vCPU, 4 GB RAM, 50 GB NVMe, IPv6 | Discord OAuth; no card | New/niche provider, regional stock limits, no clear free-tier retention guarantee; IPv4 costs extra | Higher-capacity staging alternative only |

Neither provider is approved for live customer conversations or business credentials. The host account and its terms must be approved before provisioning.


## NetBird management connection created

A private ChatGPT plugin named \`netbird-network\` (v0.1.0) has been created and its stored package files were read back and verified. It points to NetBird's official Cloud MCP endpoint \`https://api.netbird.io/api/mcp\` and uses OAuth, with instructions to authorize read-only access first.

Plugin link: https://chatgpt.com/plugins/plugins_6b2ee5fe32688191ba5ad6e42bc893fb

**Important:** creating the plugin does not connect a NetBird account. The owner must open the plugin and complete the NetBird OAuth consent screen. Select read-only access and leave **Make changes** unticked. Until that sign-in is completed, no NetBird peers, networks, groups, routes, DNS settings or policies have been inspected.

NetBird's official MCP docs confirm:
- OAuth sessions last 30 days and can be read-only.
- The server exposes account, peer, group, policy, network, DNS and audit operations according to the signed-in user's role.
- Reverse Proxy services, domains and clusters are not exposed through this MCP server.
- Device-local \`netbird up\` flags cannot be changed through MCP.
- Every tool result, including peer IPs and user details, is sent to the connected model provider; use a dedicated read-only role and review the returned data accordingly.

Official reference: https://docs.netbird.io/manage/mcp-server
