package com.mrcareful.openclawbridge

import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.Executor

class OAuthAuthorizationSessionTest {
    private val endpoint = "https://identity.example.test/authorize"
    private val scopes = listOf("profile.read")

    @After fun cleanup() {
        OAuthCallbackRouter.clear()
    }

    @Test fun launchesAndRoutesCallbackThroughVerifiedGrantStore() {
        val flow = OAuthPkceTransactions()
        var launched: String? = null
        var stored: ConnectorCredentialVault.Metadata? = null
        var failure: Throwable? = null
        val worker = Executor { it.run() }
        val store: (String, String, String,
            (OAuthPkceTransactions.TokenExchangeRequest) -> OAuthPkceTransactions.TokenResponse,
            (OAuthPkceTransactions.TokenResponse) -> String) -> ConnectorCredentialVault.Metadata =
            { connectorId, callback, state, exchange, verify ->
                val grant = flow.complete(callback, state, connectorId, exchange, verify)
                ConnectorCredentialVault.Metadata(grant.providerId, grant.accountId, 10L, 20L)
            }
        val session = OAuthAuthorizationSession(flow, store, { launched = it }, worker)
        val request = session.begin(
            "sample-provider", endpoint, OAuthAuthorizationSession.APP_REDIRECT_URI,
            "public-client", scopes, scopes,
            { OAuthPkceTransactions.TokenResponse("synthetic-access", "Bearer", grantedScopes = scopes) },
            { "verified-subject" },
            { stored = it },
            { failure = it }
        )

        assertNotNull(launched)
        assertTrue(launched!!.startsWith(endpoint))
        assertEquals(1, flow.pendingCount())
        assertTrue(OAuthCallbackRouter.dispatch(
            "${OAuthAuthorizationSession.APP_REDIRECT_URI}?code=temporary-code&state=${request.state}"
        ))
        assertEquals(0, flow.pendingCount())
        assertNotNull(stored)
        assertEquals("sample-provider", stored!!.connectorId)
        assertNull(failure)
        assertFalse(OAuthCallbackRouter.dispatch(
            "${OAuthAuthorizationSession.APP_REDIRECT_URI}?code=temporary-code&state=${request.state}"
        ))
    }

    @Test fun cancelsPendingVerifierWhenBrowserLaunchFails() {
        val flow = OAuthPkceTransactions()
        val store: (String, String, String,
            (OAuthPkceTransactions.TokenExchangeRequest) -> OAuthPkceTransactions.TokenResponse,
            (OAuthPkceTransactions.TokenResponse) -> String) -> ConnectorCredentialVault.Metadata =
            { _, _, _, _, _ -> throw AssertionError("Store must not run") }
        val session = OAuthAuthorizationSession(
            flow, store, { throw IllegalStateException("browser unavailable") },
            Executor { it.run() }
        )
        try {
            session.begin(
                "sample-provider", endpoint, OAuthAuthorizationSession.APP_REDIRECT_URI,
                "public-client", scopes, scopes,
                { OAuthPkceTransactions.TokenResponse("synthetic-access", "Bearer") },
                { "verified-subject" }, {}, {}
            )
            fail("Launch failure should be returned to the caller")
        } catch (_: IllegalStateException) {}
        assertEquals(0, flow.pendingCount())
        assertFalse(OAuthCallbackRouter.dispatch(
            "${OAuthAuthorizationSession.APP_REDIRECT_URI}?code=x&state=unknown"
        ))
    }

    @Test fun refusesNonAppOwnedRedirectBeforeCreatingTransaction() {
        val flow = OAuthPkceTransactions()
        val store: (String, String, String,
            (OAuthPkceTransactions.TokenExchangeRequest) -> OAuthPkceTransactions.TokenResponse,
            (OAuthPkceTransactions.TokenResponse) -> String) -> ConnectorCredentialVault.Metadata =
            { _, _, _, _, _ -> throw AssertionError("Store must not run") }
        val session = OAuthAuthorizationSession(flow, store, {}, Executor { it.run() })
        try {
            session.begin(
                "sample-provider", endpoint, "https://attacker.example/callback",
                "public-client", scopes, scopes,
                { OAuthPkceTransactions.TokenResponse("synthetic-access", "Bearer") },
                { "verified-subject" }, {}, {}
            )
            fail("Non-app callback must be rejected")
        } catch (_: IllegalArgumentException) {}
        assertEquals(0, flow.pendingCount())
    }
    @Test fun explicitCancellationClearsThePendingPkceVerifierAndCallbackRoute() {
        val flow = OAuthPkceTransactions()
        val store: (String, String, String,
            (OAuthPkceTransactions.TokenExchangeRequest) -> OAuthPkceTransactions.TokenResponse,
            (OAuthPkceTransactions.TokenResponse) -> String) -> ConnectorCredentialVault.Metadata =
            { _, _, _, _, _ -> throw AssertionError("Store must not run") }
        val session = OAuthAuthorizationSession(flow, store, {}, Executor { it.run() })
        val request = session.begin(
            "sample-provider", endpoint, OAuthAuthorizationSession.APP_REDIRECT_URI,
            "public-client", scopes, scopes,
            { OAuthPkceTransactions.TokenResponse("synthetic-access", "Bearer") },
            { "verified-subject" }, {}, {}
        )
        assertEquals(1, flow.pendingCount())
        assertTrue(session.cancel())
        assertEquals(0, flow.pendingCount())
        assertFalse(OAuthCallbackRouter.dispatch(
            "${OAuthAuthorizationSession.APP_REDIRECT_URI}?code=x&state=${request.state}"
        ))
        assertFalse(session.cancel())
    }

    @Test fun onlyProvidersInTheTrustedRegistryCanStartAuthorization() {
        val flow = OAuthPkceTransactions()
        var launched: String? = null
        val adapter = object : OAuthProviderAdapter {
            override val providerId = "registered-provider"
            override val displayName = "Registered Provider"
            override val authorizationEndpoint = endpoint
            override val tokenEndpoint = "https://identity.example.test/token"
            override val clientId = "public-client"
            override val requestedScopes = scopes
            override val allowedScopes = scopes.toSet()
            override fun exchangeCode(request: OAuthPkceTransactions.TokenExchangeRequest) =
                OAuthPkceTransactions.TokenResponse("synthetic-access", "Bearer", grantedScopes = scopes)
            override fun verifyIdentity(token: OAuthPkceTransactions.TokenResponse) = "verified-subject"
        }
        val registry = OAuthProviderRegistry(listOf(adapter))
        val store: (String, String, String,
            (OAuthPkceTransactions.TokenExchangeRequest) -> OAuthPkceTransactions.TokenResponse,
            (OAuthPkceTransactions.TokenResponse) -> String) -> ConnectorCredentialVault.Metadata =
            { _, _, _, _, _ -> throw AssertionError("No callback expected in this test") }
        val session = OAuthAuthorizationSession(flow, store, { launched = it }, Executor { it.run() })

        try {
            session.begin(registry, "not-installed", {}, {})
            fail("Unregistered providers must not start")
        } catch (_: IllegalArgumentException) {}
        assertEquals(0, flow.pendingCount())

        val request = session.begin(registry, "registered-provider", {}, {})
        assertTrue(launched!!.startsWith(endpoint))
        assertEquals(1, flow.pendingCount())
        assertTrue(session.cancel())
        assertEquals(0, flow.pendingCount())
        assertFalse(OAuthCallbackRouter.dispatch(
            "${OAuthAuthorizationSession.APP_REDIRECT_URI}?code=x&state=${request.state}"
        ))
    }

}
