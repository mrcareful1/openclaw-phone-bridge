# Model provider and zero-cost policy

Checked: 2026-12-27
Status: no model provider is configured. No API key has been created, requested, stored or used.

## Non-negotiable constraints

- No paid plan, payment card, billing profile, API credit purchase, automatic recharge or usage billing.
- No provider may be enabled unless its free tier and current quotas are verified and the owner explicitly approves sending prompts to that provider.
- Keep model keys in provider-side encrypted environment secrets; never commit them or expose them to the Android app.
- Never send Stemcell Wellness customer records, medical details, private business documents or other sensitive data to an external model provider without explicit approval and an appropriate data-handling decision.
- Monitor quota and reject paid fallback routes. A 429 or quota exhaustion must fail closed rather than silently switching to a billable model.

## Local inference is not a safe assumption on the current free host

- Altare's official pages currently conflict: the pricing and free-package help pages list 4 GiB RAM, 125% CPU, 15 GiB disk and one server slot, while another resource page lists 6 GB RAM, 150% CPU and 10 GB disk. The live account console is authoritative; do not assume the larger allocation.
- OpenClaw's current local-model guide recommends at least 8 GiB of memory for its smallest recommended model, leaving additional memory for the Gateway, runtime, context cache and tools.
- Either published Altare memory figure is below that recommendation. Do not install a local model on Altare Always Free and claim it is production-ready. A separately owned device/server with enough memory could be evaluated later, but that would be a separate always-on dependency.

## Candidate for limited, owner-approved testing: Groq Free

- OpenClaw officially supports Groq and documents `groq/openai/gpt-oss-120b` as its suggested chat default.
- Groq's current official Free Plan table lists 10 requests/minute, 100 requests/day, 8,000 tokens/minute and 200,000 tokens/day for GPT-OSS 120B and GPT-OSS 20B. Quotas are organization-wide and can change; check the actual account Limits page before use.
- Groq's Billing FAQ says moving from Free to Developer requires adding a valid payment method. Do not upgrade; no payment method is to be added.
- Groq says inference inputs/outputs are not retained by default except limited reliability/abuse logging. Its Data Controls allow all customers to enable Zero Data Retention (ZDR), which disables that retention. ZDR must be enabled and verified in the owner's console before any real personal or business data is sent.
- Groq states it does not use customer data to train its models. Its data page says retained customer data is stored in US GCP buckets; its Trust Center lists inference data centers in the US, Australia, Canada, Finland and Saudi Arabia. ZDR prevents retention of inputs/outputs for reliability and abuse monitoring, but does not prevent provider processing or establish a guaranteed processing region. No region pinning has been confirmed for the Free plan.
- This is suitable only for an initial controlled trial, not a promise of unlimited or always-available inference. The 100-request daily quota is a material constraint for an autonomous messaging assistant.

## Other free options reviewed

- OpenRouter's free plan advertises 25+ free models but caps free model variants at 50 requests/day for accounts that have not purchased credits. Free model/provider availability and data policies vary. It is not selected as the default.
- Gemini API Free Tier offers selected no-cost models, but Google's billing documentation says free-tier content may be used to improve Google products. Do not use it for private customer/business information under the current privacy preference without a separate explicit decision.
- Cerebras Free Trial requires a verified payment method and $5 in trial credits; it is excluded because it is not a permanent no-payment free tier.

## Activation gates

1. Owner confirms that a third-party model provider may process non-sensitive prompts.
2. Owner creates a Groq Free account without adding a payment method and creates an API key.
3. Owner enables Global Zero Data Retention and confirms the setting.
4. Store `GROQ_API_KEY` only as an encrypted Altare app secret; never put it in the Android app, logs or repository. The Gateway will receive the key only when both owner-attestation variables `GROQ_FREE_PLAN_CONFIRMED=1` and `GROQ_ZDR_CONFIRMED=1` are present. These flags are not provider-verifiable; they record the owner's confirmation.
5. Configure only `groq/openai/gpt-oss-120b`; do not configure paid fallbacks or billing.
6. Verify the model can complete a tool-call test and that quota exhaustion fails safely.
7. The startup code never overwrites an existing OpenClaw config. It creates the Groq default only on a fresh state directory after both attestations are present; otherwise it withholds the API key from the Gateway.
8. Until these gates pass, the Gateway may start and the Android bridge may connect, but AI replies are not considered operational.

## References

- Altare Always Free resources: https://docs.altare.gg/platform/plans
- OpenClaw local-model hardware guidance: https://docs.openclaw.ai/gateway/local-models
- OpenClaw Groq provider: https://docs.openclaw.ai/providers/groq
- Groq Free Plan limits: https://console.groq.com/docs/rate-limits
- Groq data retention and ZDR: https://console.groq.com/docs/your-data
- Groq billing requirements: https://console.groq.com/docs/billing-faqs
- Groq Trust Center: https://trust.groq.com/faq
- OpenRouter free tier: https://openrouter.ai/pricing
- Gemini API billing and Free Tier: https://ai.google.dev/gemini-api/docs/billing