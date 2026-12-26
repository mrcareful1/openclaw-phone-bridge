package com.mrcareful.openclawbridge

import org.junit.Assert.*
import org.junit.Test

class AndroidOAuthBrowserLauncherTest {
    @Test fun acceptsOnlyHttpsAuthorizationEndpoints() {
        val valid = AndroidOAuthBrowserLauncher.validateAuthorizationUrl(
            "https://identity.example.test/authorize?client_id=public-client"
        )
        assertEquals("https", valid.scheme)
        assertEquals("identity.example.test", valid.host)
    }

    @Test fun rejectsInsecureOrAmbiguousAuthorizationUrls() {
        listOf(
            "http://identity.example.test/authorize",
            "https://user:pass@identity.example.test/authorize",
            "https://identity.example.test/authorize#fragment",
            "https:///authorize"
        ).forEach { value ->
            try {
                AndroidOAuthBrowserLauncher.validateAuthorizationUrl(value)
                fail("Must reject $value")
            } catch (_: IllegalArgumentException) {}
        }
    }
}
