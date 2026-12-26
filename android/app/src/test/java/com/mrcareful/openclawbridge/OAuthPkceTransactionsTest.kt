package com.mrcareful.openclawbridge

import java.net.URI
import java.net.URLDecoder
import java.security.MessageDigest
import java.util.Base64
import org.junit.Assert.*
import org.junit.Test

class OAuthPkceTransactionsTest {
    private val endpoint = "https://identity.example.test/authorize"
    private val redirect = "https://app.example.test/oauth/callback"
    private val scopes = listOf("profile.read", "mail.read")

    @Test fun createsS256AuthorizationRequestAndVerifiesIdentityBeforeGrant() {
        var now = 10_000L
        val flow = OAuthPkceTransactions(clock = { now })
        val request = flow.begin(endpoint, redirect, "public-client",
            scopes, scopes + "mail.send")
        val uri = URI(request.authorizationUrl)
        val params = uri.rawQuery.split("&").associate {
            val pair = it.split("=", limit = 2)
            URLDecoder.decode(pair[0], "UTF-8") to URLDecoder.decode(pair[1], "UTF-8")
        }
        assertEquals("code", params["response_type"])
        assertEquals("S256", params["code_challenge_method"])
        assertEquals(request.state, params["state"])
        assertEquals(43, params["code_challenge"]!!.length)

        var exchangeCalled = false
        var identityCalled = false
        val grant = flow.complete("$redirect?code=one-time-code&state=${request.state}",
            request.state, "sample-provider", { exchange ->
                exchangeCalled = true
                assertEquals("public-client", exchange.clientId)
                assertEquals(43, exchange.codeVerifier.length)
                assertEquals(redirect, exchange.redirectUri)
                OAuthPkceTransactions.TokenResponse("synthetic-access", "Bearer",
                    "synthetic-refresh", 3600, scopes)
            }, {
                identityCalled = true
                "provider-subject-123"
            })
        assertTrue(exchangeCalled)
        assertTrue(identityCalled)
        assertEquals("sample-provider", grant.providerId)
        assertTrue(grant.accountId.startsWith("sample-provider:"))
        assertEquals(scopes, grant.grantedScopes)
        assertEquals(3_610_000L, grant.expiresAt)
        assertEquals(0, flow.pendingCount())
    }

    @Test fun rejectsCallbackReplayAndWrongRedirect() {
        val flow = OAuthPkceTransactions()
        val request = flow.begin(endpoint, redirect, "client", scopes, scopes)
        val exchange: (OAuthPkceTransactions.TokenExchangeRequest) -> OAuthPkceTransactions.TokenResponse =
            { OAuthPkceTransactions.TokenResponse("access", "Bearer") }
        val identity: (OAuthPkceTransactions.TokenResponse) -> String = { "subject" }
        try {
            flow.complete("https://evil.example.test/oauth/callback?code=x&state=${request.state}",
                request.state, "provider", exchange, identity)
            fail("Wrong redirect must be rejected")
        } catch (_: IllegalArgumentException) {}
        try {
            flow.complete("$redirect?code=x&state=${request.state}",
                request.state, "provider", exchange, identity)
            fail("Transaction must be consumed before callback validation")
        } catch (_: IllegalStateException) {}
    }

    @Test fun rejectsDuplicateStateAndUnrequestedScopes() {
        val flow = OAuthPkceTransactions()
        val request = flow.begin(endpoint, redirect, "client", scopes, scopes)
        val callback = "$redirect?code=x&state=${request.state}&state=${request.state}"
        try {
            flow.complete(callback, request.state, "provider",
                { OAuthPkceTransactions.TokenResponse("access", "Bearer") }, { "subject" })
            fail("Duplicate state must be rejected")
        } catch (_: IllegalArgumentException) {}

        val second = flow.begin(endpoint, redirect, "client", scopes, scopes)
        try {
            flow.complete("$redirect?code=x&state=${second.state}", second.state, "provider",
                { OAuthPkceTransactions.TokenResponse("access", "Bearer", grantedScopes = listOf("mail.send")) },
                { "subject" })
            fail("Scope escalation must be rejected")
        } catch (_: IllegalArgumentException) {}
    }

    @Test fun requiresProviderIdentityVerificationAndOneUseState() {
        val flow = OAuthPkceTransactions()
        val request = flow.begin(endpoint, redirect, "client", scopes, scopes)
        try {
            flow.complete("$redirect?code=x&state=${request.state}", request.state, "provider",
                { OAuthPkceTransactions.TokenResponse("access", "Bearer") }, { "" })
            fail("Unverified identity must not produce a grant")
        } catch (_: IllegalArgumentException) {}
        assertEquals(0, flow.pendingCount())
    }

    @Test fun expiresPendingTransactions() {
        var now = 100L
        val flow = OAuthPkceTransactions(clock = { now }, ttlMillis = 30_000L)
        val request = flow.begin(endpoint, redirect, "client", scopes, scopes)
        now += 30_001L
        try {
            flow.complete("$redirect?code=x&state=${request.state}", request.state, "provider",
                { OAuthPkceTransactions.TokenResponse("access", "Bearer") }, { "subject" })
            fail("Expired transaction must be rejected")
        } catch (_: IllegalArgumentException) {}
    }
}
