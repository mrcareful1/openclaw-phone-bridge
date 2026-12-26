import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const DEFAULT_TTL_MS = 10 * 60 * 1000;
const MAX_TOKEN_LENGTH = 16_384;

function requireText(value, label, max = 2048) {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new TypeError(`${label} must be a non-empty string of at most ${max} characters.`);
  }
}
function requireHttpsUrl(value, label) {
  requireText(value, label);
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw new TypeError(`${label} must be an HTTPS URL without user information or a fragment.`);
  }
  return url;
}
function validScope(scope) {
  return typeof scope === "string" && /^[\x21\x23-\x5B\x5D-\x7E]+$/u.test(scope);
}
function equalSecret(left, right) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
function parseSingle(params, key, required = false) {
  const values = params.getAll(key);
  if (values.length > 1 || (required && (values.length !== 1 || !values[0]))) {
    throw new Error(`OAuth callback has a missing or duplicated ${key} parameter.`);
  }
  return values[0] ?? null;
}

/**
 * Creates a short-lived, one-use OAuth 2.0 Authorization Code + PKCE (S256)
 * transaction. Provider token exchange is injected by the trusted host;
 * this module never performs network requests or stores tokens.
 */
export function createOAuthPkceFlow({ clock = () => Date.now(), ttlMs = DEFAULT_TTL_MS } = {}) {
  if (typeof clock !== "function" || !Number.isSafeInteger(ttlMs) || ttlMs < 30_000 || ttlMs > 15 * 60_000) {
    throw new TypeError("OAuth clock and a transaction lifetime between 30 seconds and 15 minutes are required.");
  }
  const pending = new Map();

  return Object.freeze({
    begin({ authorizationEndpoint, redirectUri, clientId, requestedScopes, allowedScopes }) {
      const endpoint = requireHttpsUrl(authorizationEndpoint, "authorizationEndpoint");
      const redirect = requireHttpsUrl(redirectUri, "redirectUri");
      if (redirect.search) throw new TypeError("redirectUri must not contain a query string.");
      requireText(clientId, "clientId", 512);
      if (/\s/u.test(clientId)) throw new TypeError("clientId must not contain whitespace.");
      if (!Array.isArray(requestedScopes) || !Array.isArray(allowedScopes) ||
          requestedScopes.length < 1 || requestedScopes.length > 100 ||
          allowedScopes.length > 100 ||
          requestedScopes.some(scope => !validScope(scope)) ||
          allowedScopes.some(scope => !validScope(scope)) ||
          new Set(requestedScopes).size !== requestedScopes.length ||
          new Set(allowedScopes).size !== allowedScopes.length ||
          requestedScopes.some(scope => !allowedScopes.includes(scope))) {
        throw new TypeError("Requested OAuth scopes must be unique, valid, and within the approved allowlist.");
      }
      for (const reserved of ["response_type", "client_id", "redirect_uri", "scope", "state",
        "code_challenge", "code_challenge_method", "code_verifier", "grant_type"]) {
        if (endpoint.searchParams.has(reserved)) {
          throw new Error(`Authorization endpoint must not predefine ${reserved}.`);
        }
      }
      const state = randomBytes(32).toString("base64url");
      const verifier = randomBytes(32).toString("base64url");
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const now = clock();
      if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("OAuth clock returned an invalid timestamp.");
      pending.set(state, {
        verifier, redirectUri: redirect.toString(), clientId,
        requestedScopes: [...requestedScopes], expiresAt: now + ttlMs
      });
      endpoint.searchParams.set("response_type", "code");
      endpoint.searchParams.set("client_id", clientId);
      endpoint.searchParams.set("redirect_uri", redirect.toString());
      endpoint.searchParams.set("scope", requestedScopes.join(" "));
      endpoint.searchParams.set("state", state);
      endpoint.searchParams.set("code_challenge", challenge);
      endpoint.searchParams.set("code_challenge_method", "S256");
      return Object.freeze({
        authorizationUrl: endpoint.toString(),
        state,
        expiresAt: now + ttlMs,
        responseType: "code",
        codeChallengeMethod: "S256"
      });
    },

    async complete({ callbackUrl, state, exchangeCode }) {
      requireText(callbackUrl, "callbackUrl", 8192);
      requireText(state, "state", 256);
      if (typeof exchangeCode !== "function") throw new TypeError("A trusted host token-exchange function is required.");
      const transaction = pending.get(state);
      if (!transaction || !equalSecret(state, state)) throw new Error("OAuth state is unknown or already consumed.");
      // Consume before parsing/exchange: callback retries must start a fresh authorisation.
      pending.delete(state);
      const now = clock();
      if (!Number.isSafeInteger(now) || now < 0 || now > transaction.expiresAt) {
        throw new Error("OAuth authorisation expired; start again.");
      }
      const callback = new URL(callbackUrl);
      const redirect = new URL(transaction.redirectUri);
      if (callback.protocol !== "https:" || callback.username || callback.password || callback.hash ||
          callback.origin !== redirect.origin || callback.pathname !== redirect.pathname) {
        throw new Error("OAuth callback does not match the exact registered redirect URI.");
      }
      const callbackState = parseSingle(callback.searchParams, "state", true);
      if (!equalSecret(callbackState, state)) throw new Error("OAuth state validation failed.");
      const providerError = parseSingle(callback.searchParams, "error");
      if (providerError) {
        // Do not reflect provider-controlled error_description into logs or UI.
        throw new Error("OAuth provider denied or cancelled authorisation.");
      }
      const code = parseSingle(callback.searchParams, "code", true);
      if (code.length > 4096 || /\s/u.test(code)) throw new Error("OAuth authorisation code is malformed.");
      const response = await exchangeCode(Object.freeze({
        grantType: "authorization_code",
        code,
        codeVerifier: transaction.verifier,
        redirectUri: transaction.redirectUri,
        clientId: transaction.clientId
      }));
      if (!response || typeof response !== "object" || Array.isArray(response) ||
          typeof response.access_token !== "string" || !response.access_token.trim() ||
          response.access_token.length > MAX_TOKEN_LENGTH ||
          typeof response.token_type !== "string" || response.token_type.toLowerCase() !== "bearer" ||
          Object.hasOwn(response, "id_token")) {
        throw new Error("OAuth token response is invalid; OpenID Connect tokens require a separate validated flow.");
      }
      if (response.refresh_token !== undefined &&
          (typeof response.refresh_token !== "string" || !response.refresh_token.trim() ||
           response.refresh_token.length > MAX_TOKEN_LENGTH)) {
        throw new Error("OAuth refresh token response is invalid.");
      }
      if (response.expires_in !== undefined &&
          (!Number.isSafeInteger(response.expires_in) || response.expires_in < 1 || response.expires_in > 31_536_000)) {
        throw new Error("OAuth token expiry is invalid.");
      }
      const grantedScopes = response.scope === undefined
        ? transaction.requestedScopes
        : response.scope.split(" ").filter(Boolean);
      if (grantedScopes.some(scope => !transaction.requestedScopes.includes(scope)) ||
          new Set(grantedScopes).size !== grantedScopes.length) {
        throw new Error("Provider returned OAuth scopes outside the requested least-privilege grant.");
      }
      return Object.freeze({
        accessToken: response.access_token,
        refreshToken: response.refresh_token ?? null,
        tokenType: "Bearer",
        expiresIn: response.expires_in ?? null,
        grantedScopes: Object.freeze([...grantedScopes])
      });
    },

    pendingCount() { return pending.size; }
  });
}
