import test from "node:test";
import assert from "node:assert/strict";
import { createOAuthPkceFlow } from "../src/oauth-pkce.mjs";

function setup(t, options = {}) {
  let now = 1_800_000_000_000;
  const flow = createOAuthPkceFlow({ clock: () => now, ...options });
  const begin = flow.begin({
    authorizationEndpoint: "https://accounts.example.test/oauth/authorize",
    redirectUri: "https://app.example.test/oauth/callback",
    clientId: "openclaw-client",
    requestedScopes: ["profile.read", "mail.read"],
    allowedScopes: ["profile.read", "mail.read", "mail.send"]
  });
  const url = new URL(begin.authorizationUrl);
  t.assert?.(true);
  return { flow, begin, url, setNow: value => { now = value; } };
}
function callback(url, state, extra = {}) {
  const result = new URL("https://app.example.test/oauth/callback");
  result.searchParams.set("state", state);
  for (const [key, value] of Object.entries(extra)) result.searchParams.set(key, value);
  return result.toString();
}

test("builds an authorization-code request with PKCE S256 and exact redirect", t => {
  const { begin, url, flow } = setup(t);
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.match(url.searchParams.get("code_challenge"), /^[A-Za-z0-9_-]{43}$/u);
  assert.equal(url.searchParams.get("redirect_uri"), "https://app.example.test/oauth/callback");
  assert.equal(url.searchParams.get("scope"), "profile.read mail.read");
  assert.equal(begin.state, url.searchParams.get("state"));
  assert.equal(flow.pendingCount(), 1);
});

test("exchanges a valid callback once and returns only validated bearer tokens", async t => {
  const { flow, begin } = setup(t);
  let exchange;
  const result = await flow.complete({
    callbackUrl: callback(null, begin.state, { code: "auth-code-123" }),
    state: begin.state,
    exchangeCode: async input => {
      exchange = input;
      return { access_token: "access-secret", refresh_token: "refresh-secret",
        token_type: "Bearer", expires_in: 3600, scope: "profile.read mail.read" };
    }
  });
  assert.equal(exchange.grantType, "authorization_code");
  assert.equal(exchange.code, "auth-code-123");
  assert.match(exchange.codeVerifier, /^[A-Za-z0-9_-]{43}$/u);
  assert.equal(result.accessToken, "access-secret");
  assert.equal(result.refreshToken, "refresh-secret");
  assert.equal(flow.pendingCount(), 0);
  await assert.rejects(flow.complete({
    callbackUrl: callback(null, begin.state, { code: "auth-code-123" }),
    state: begin.state, exchangeCode: async () => ({})
  }), /unknown or already consumed/u);
});

test("rejects callback state mismatch and consumes transaction", async t => {
  const { flow, begin } = setup(t);
  await assert.rejects(flow.complete({
    callbackUrl: callback(null, "attacker-state", { code: "x" }),
    state: begin.state, exchangeCode: async () => ({})
  }), /state validation failed/u);
  assert.equal(flow.pendingCount(), 0);
});

test("rejects wrong redirect origin or path before token exchange", async t => {
  const { flow, begin } = setup(t);
  let called = false;
  await assert.rejects(flow.complete({
    callbackUrl: "https://evil.example.test/oauth/callback?state=" + begin.state + "&code=x",
    state: begin.state, exchangeCode: async () => { called = true; return {}; }
  }), /exact registered redirect URI/u);
  assert.equal(called, false);
});

test("rejects expired and provider-denied authorisations", async t => {
  const expired = setup(t);
  expired.setNow(expired.begin.expiresAt + 1);
  await assert.rejects(expired.flow.complete({
    callbackUrl: callback(null, expired.begin.state, { code: "x" }),
    state: expired.begin.state, exchangeCode: async () => ({})
  }), /expired/u);
  const denied = setup(t);
  await assert.rejects(denied.flow.complete({
    callbackUrl: callback(null, denied.begin.state, { error: "access_denied" }),
    state: denied.begin.state, exchangeCode: async () => ({})
  }), /denied or cancelled/u);
});

test("rejects duplicate callback parameters, invalid token responses and scope expansion", async t => {
  const duplicate = setup(t);
  const dupUrl = new URL(callback(null, duplicate.begin.state, { code: "x" }));
  dupUrl.searchParams.append("state", duplicate.begin.state);
  await assert.rejects(duplicate.flow.complete({
    callbackUrl: dupUrl.toString(), state: duplicate.begin.state, exchangeCode: async () => ({})
  }), /duplicated state/u);
  const invalid = setup(t);
  await assert.rejects(invalid.flow.complete({
    callbackUrl: callback(null, invalid.begin.state, { code: "x" }),
    state: invalid.begin.state, exchangeCode: async () => ({ access_token: "x", token_type: "Bearer", scope: "mail.send" })
  }), /outside the requested/u);
  const oidc = setup(t);
  await assert.rejects(oidc.flow.complete({
    callbackUrl: callback(null, oidc.begin.state, { code: "x" }),
    state: oidc.begin.state, exchangeCode: async () => ({ access_token: "x", token_type: "Bearer", id_token: "unvalidated" })
  }), /separate validated flow/u);
});

test("rejects scope escalation and insecure provider or redirect URLs", () => {
  const flow = createOAuthPkceFlow();
  assert.throws(() => flow.begin({
    authorizationEndpoint: "http://accounts.example.test/authorize",
    redirectUri: "https://app.example.test/callback", clientId: "x",
    requestedScopes: ["mail.send"], allowedScopes: ["mail.read"]
  }), /HTTPS/u);
  assert.throws(() => flow.begin({
    authorizationEndpoint: "https://accounts.example.test/authorize",
    redirectUri: "https://app.example.test/callback", clientId: "x",
    requestedScopes: ["mail.send"], allowedScopes: ["mail.read"]
  }), /allowlist/u);
});
