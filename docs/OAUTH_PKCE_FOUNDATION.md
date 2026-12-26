# OAuth 2.0 PKCE authorization foundation

Status: provider-neutral authorization transaction primitive. No real provider is contacted and no account is connected.

## Implemented

- Authorization Code flow with mandatory PKCE S256.
- Cryptographically random, one-use state and verifier values.
- Short-lived in-memory transactions; default ten-minute lifetime, maximum fifteen minutes.
- HTTPS-only authorization and redirect endpoints, exact redirect origin/path matching, duplicate-parameter rejection, and callback state validation.
- Explicit allowlist for requested scopes; provider-returned scopes cannot exceed the request.
- Token exchange is injected by a trusted host adapter; the module performs no network requests.
- Basic bearer-token response validation; OpenID Connect ID tokens are explicitly rejected rather than treated as verified identity.
- A callback is consumed before exchange; retry requires a new authorization transaction.

## Not implemented

- Provider-specific discovery, token endpoint selection, client authentication, TLS/network policy, or token exchange implementation.
- OIDC issuer/audience/nonce/signature validation.
- Android App Links / native redirect receiver, browser handoff, or account identity verification.
- Credential-vault integration, refresh-token rotation, provider revocation, or account lifecycle.
- OAuth provider terms, region availability, and actual granted scopes must be checked per connector.

## Security requirements for integration

Use official provider authorization endpoints and documentation. Pin the exact redirect URI. The host exchange adapter must enforce HTTPS, provider token endpoint allowlists, response size/time limits, TLS validation, client authentication rules, and safe error handling. Store token responses immediately through the separately reviewed OS-backed credential vault; never put them in model context, normal memory, logs, or analytics. Do not use the resulting token until the account identity and scopes have been verified. All tests use synthetic providers and credentials.
