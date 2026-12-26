package com.mrcareful.openclawbridge

import org.junit.After
import org.junit.Assert.*
import org.junit.Test

class OAuthCallbackRouterTest {
    private val redirect = "openclawbridge://oauth/callback"

    @After fun cleanup() {
        OAuthCallbackRouter.clear()
    }

    @Test fun dispatchesOnlyToRegisteredExactRedirectAndConsumesOnce() {
        var received: String? = null
        OAuthCallbackRouter.register(redirect, "opaque-state") { received = it }
        val callback = "$redirect?code=temporary-code&state=opaque-state"
        assertTrue(OAuthCallbackRouter.dispatch(callback))
        assertEquals(callback, received)
        assertFalse(OAuthCallbackRouter.dispatch(callback))
    }

    @Test fun rejectsWrongEndpointAndDuplicateOrMissingSecurityParameters() {
        var called = false
        OAuthCallbackRouter.register(redirect, "s") { called = true }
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
        val registration = OAuthCallbackRouter.register(redirect, "s") {}
        try {
            OAuthCallbackRouter.register(redirect, "s") {}
            fail("A second flow must not replace the first")
        } catch (_: IllegalStateException) {}
        registration.close()
        assertFalse(OAuthCallbackRouter.dispatch("$redirect?code=x&state=s"))
    }

    @Test fun rejectsUntrustedRedirectConfiguration() {
        try {
            OAuthCallbackRouter.register("https://attacker.example/callback", "s") {}
            fail("Only the app-owned callback is accepted")
        } catch (_: IllegalArgumentException) {}
    }
}
