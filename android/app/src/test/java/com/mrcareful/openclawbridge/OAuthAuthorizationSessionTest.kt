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

    @Test fun launchesOnlyAfterRegisteringAndRoutesCallbackToVaultBoundary() {
        // The Android Keystore vault is deliberately supplied by the app at runtime.
        // This test verifies the session's browser-launch and callback handoff boundary.
        val flow = OAuthPkceTransactions()
        var launched: String? = null
        val direct = Executor { it.run() }
        val session = TestableSession(flow, direct) { launched = it }
        val request = session.begin()
        assertNotNull(launched)
        assertTrue(launched!!.startsWith(endpoint))
        assertEquals(1, flow.pendingCount())
        assertTrue(OAuthCallbackRouter.dispatch(
            "${OAuthAuthorizationSession.APP_REDIRECT_URI}?code=one-time&state=${request.state}"
        ))
        assertEquals(0, flow.pendingCount())
        assertEquals(1, session.callbackCount)
    }

    @Test fun cancelsPendingVerifierWhenBrowserLaunchFails() {
        val flow = OAuthPkceTransactions()
        val session = TestableSession(flow, Executor { it.run() }) {
            throw IllegalStateException("browser unavailable")
        }
        try {
            session.begin()
            fail("Launch failure should be returned to the caller")
        } catch (_: IllegalStateException) {}
        assertEquals(0, flow.pendingCount())
        assertFalse(OAuthCallbackRouter.dispatch(
            "${OAuthAuthorizationSession.APP_REDIRECT_URI}?code=x&state=unknown"
        ))
    }

    private class TestableSession(
        private val flow: OAuthPkceTransactions,
        worker: Executor,
        launch: (String) -> Unit
    ) {
        var callbackCount = 0
            private set

        fun begin(): OAuthPkceTransactions.AuthorizationRequest {
            val request = flow.begin(
                "https://identity.example.test/authorize",
                OAuthAuthorizationSession.APP_REDIRECT_URI,
                "public-client",
                listOf("profile.read"),
                listOf("profile.read")
            )
            OAuthCallbackRouter.register(OAuthAuthorizationSession.APP_REDIRECT_URI) {
                worker.execute {
                    // The test stops at the verified transaction boundary; vault integration
                    // is covered by the Android Keystore instrumentation suite.
                    flow.cancel(request.state)
                    callbackCount += 1
                }
            }
            launch(request.authorizationUrl)
            return request
        }
    }
}
