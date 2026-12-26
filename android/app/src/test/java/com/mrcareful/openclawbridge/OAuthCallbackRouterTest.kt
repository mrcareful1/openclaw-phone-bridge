package com.mrcareful.openclawbridge

import org.junit.After
import org.junit.Assert.*
import org.junit.Test

class OAuthCallbackRouterTest {
    private val redirect = "openclawbridge://oauth/callback"
    private val expiry = System.currentTimeMillis() + 60_000L

    @After fun cleanup() {
        OAuthCallbackRouter.clear()
    }

    @Test fun dispatchesOnlyToRegisteredExactRedirectAndConsumesOnce() {
        var received: String? = null
        OAuthCallbackRouter.register(redirect, "opaque-state", expiry) { received = it }
        val callback = "$redirect?code=temporary-code&state=opaque-state"
        assertTrue(OAuthCallbackRouter.dispatch(callback))
        assertEquals(callback, received)
        assertFalse(OAuthCallbackRouter.dispatch(callback))
    }

    @Test fun rejectsWrongEndpointAndDuplicateOrMissingSecurityParameters() {
        var called = false
        OAuthCallbackRouter.register(redirect, "s", expiry) { called = true }
        assertFalse(OAuthCallbackRouter.dispatch("openclawbridge://attacker/callback?code=x&state=s"))
        assertFalse(OAuthCallbackRouter.dispatch("$redirect?code=x&state=s&state=s"))
        assertFalse(OAuthCallbackRouter.dispatch("$redirect?code=x&code=y&state=s"))
        assertFalse(OAuthCallbackRouter.dispatch("$redirect?code=x&state=s&iss=a&iss=b"))
        assertFalse(OAuthCallbackRouter.dispatch("$redirect?code=x"))
        assertFalse(OAuthCallbackRouter.dispatch("$redirect?code=x&error=denied&state=s"))
        assertFalse(OAuthCallbackRouter.dispatch("$redirect?code=x&state=forged"))
        assertTrue(OAuthCallbackRouter.dispatch("$redirect?code=x&state=s"))
        assertTrue(called)
    }

    @Test fun registrationCanBeCancelledAndOnlyOneFlowCanOwnCallback() {
        val registration = OAuthCallbackRouter.register(redirect, "s", expiry) {}
        try {
            OAuthCallbackRouter.register(redirect, "s", expiry) {}
            fail("A second flow must not replace the first")
        } catch (_: IllegalStateException) {}
        registration.close()
        assertFalse(OAuthCallbackRouter.dispatch("$redirect?code=x&state=s"))
    }

    @Test fun rejectsUntrustedRedirectConfiguration() {
        try {
            OAuthCallbackRouter.register("https://attacker.example/callback", "s", expiry) {}
            fail("Only the app-owned callback is accepted")
        } catch (_: IllegalArgumentException) {}
    }
    @Test fun expiredCallbackIsRejectedAndDoesNotBlockANewFlow() {
        var now = 1_000L
        OAuthCallbackRouter.register(redirect, "old-state", 2_000L, { now }) {}
        now = 2_001L
        assertFalse(OAuthCallbackRouter.dispatch("$redirect?code=x&state=old-state"))

        OAuthCallbackRouter.register(redirect, "new-state", 3_000L, { now }) {}
        assertTrue(OAuthCallbackRouter.dispatch("$redirect?code=x&state=new-state"))
    }

    @Test fun rejectsOversizedCallbackUrisAndExcessiveQueryParameters() {
        var called = false
        OAuthCallbackRouter.register(redirect, "s", expiry) { called = true }
        assertFalse(OAuthCallbackRouter.dispatch("x".repeat(8_193)))
        val extra = (1..17).joinToString("&") { "p$it=v" }
        assertFalse(OAuthCallbackRouter.dispatch("$redirect?code=x&state=s&$extra"))
        assertFalse(called)
    }

}
