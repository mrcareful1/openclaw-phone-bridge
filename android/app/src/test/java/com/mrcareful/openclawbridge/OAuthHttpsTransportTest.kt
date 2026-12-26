package com.mrcareful.openclawbridge

import org.junit.Assert.*
import org.junit.Test

class OAuthHttpsTransportTest {
    @Test fun acceptsOfficialHttpsEndpoints() {
        val uri = OAuthHttpsTransport.validateEndpoint(
            "https://oauth.example.test/token?region=global"
        )
        assertEquals("https", uri.scheme)
        assertEquals("oauth.example.test", uri.host)
    }

    @Test fun rejectsInsecureOrAmbiguousEndpoints() {
        listOf(
            "http://oauth.example.test/token",
            "https://user:pass@oauth.example.test/token",
            "https://oauth.example.test/token#fragment",
            "https:///token",
            "file:///tmp/token"
        ).forEach { endpoint ->
            try {
                OAuthHttpsTransport.validateEndpoint(endpoint)
                fail("Must reject endpoint $endpoint")
            } catch (_: IllegalArgumentException) {}
        }
    }

    @Test fun refusesUnboundedTransportConfiguration() {
        try {
            OAuthHttpsTransport(connectTimeoutMillis = 60_000)
            fail("Connection timeout must be bounded")
        } catch (_: IllegalArgumentException) {}
        try {
            OAuthHttpsTransport(maxResponseBytes = 1024 * 1024)
            fail("Response cap must remain bounded")
        } catch (_: IllegalArgumentException) {}
    }
    @Test fun publicClientTransportRefusesClientSecretsBeforeOpeningNetwork() {
        var opened = false
        val transport = OAuthHttpsTransport(connectionFactory = {
            opened = true
            throw IllegalStateException("Network must not be opened")
        })
        try {
            transport.postForm(
                "https://oauth.example.test/token",
                mapOf("client_id" to "public-client", "client_secret" to "must-not-be-sent")
            )
            fail("Client secrets must be rejected")
        } catch (_: IllegalArgumentException) {}
        assertFalse(opened)
    }

}
