package com.mrcareful.openclawbridge

import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.URI
import java.net.URL
import java.security.Principal
import java.security.cert.Certificate
import javax.net.ssl.HttpsURLConnection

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

    private class FakeHttpsConnection(
        url: URL,
        private val status: Int = 200,
        private val responseType: String = "application/json",
        private val responseBody: ByteArray = """{"access_token":"synthetic"}""".toByteArray()
    ) : HttpsURLConnection(url) {
        val sentBody = ByteArrayOutputStream()
        override fun connect() {}
        override fun disconnect() {}
        override fun usingProxy() = false
        override fun getCipherSuite() = "TLS_FAKE_WITH_AES_128_GCM_SHA256"
        override fun getLocalCertificates(): Array<Certificate>? = null
        override fun getServerCertificates(): Array<Certificate> = emptyArray()
        override fun getPeerPrincipal(): Principal? = null
        override fun getLocalPrincipal(): Principal? = null
        override fun getResponseCode() = status
        override fun getContentType() = responseType
        override fun getOutputStream(): OutputStream = sentBody
        override fun getInputStream(): InputStream = ByteArrayInputStream(responseBody)
    }

    @Test fun postsFormWithoutRedirectsAndParsesBoundedJson() {
        val fake = FakeHttpsConnection(URL("https://oauth.example.test/token"))
        val transport = OAuthHttpsTransport(connectionFactory = { fake })
        val response = transport.postForm(
            "https://oauth.example.test/token",
            mapOf("grant_type" to "authorization_code", "code_verifier" to "verifier value")
        )
        assertEquals("synthetic", response.getString("access_token"))
        assertEquals("POST", fake.requestMethod)
        assertFalse(fake.instanceFollowRedirects)
        assertTrue(fake.sentBody.toString("UTF-8").contains("code_verifier=verifier+value"))
    }

    @Test fun bearerRequestsUseAuthorizationHeaderAndGetMethod() {
        val fake = FakeHttpsConnection(URL("https://api.example.test/user"))
        val transport = OAuthHttpsTransport(connectionFactory = { fake })
        transport.getBearerJson("https://api.example.test/user", "synthetic-token")
        assertEquals("GET", fake.requestMethod)
        assertEquals("Bearer synthetic-token", fake.getRequestProperty("Authorization"))
        assertEquals("", fake.getRequestProperty("Cookie"))
        assertEquals("identity", fake.getRequestProperty("Accept-Encoding"))
        assertFalse(fake.instanceFollowRedirects)
    }

    @Test fun refusesRedirectsAndOversizedProviderResponses() {
        val redirect = FakeHttpsConnection(
            URL("https://oauth.example.test/token"), status = 302
        )
        try {
            OAuthHttpsTransport(connectionFactory = { redirect }).getBearerJson(
                "https://oauth.example.test/user", "synthetic-token"
            )
            fail("Redirects must be refused")
        } catch (_: IllegalArgumentException) {}
        assertFalse(redirect.instanceFollowRedirects)

        val oversized = FakeHttpsConnection(
            URL("https://oauth.example.test/token"),
            responseBody = ByteArray(1025) { 'x'.code.toByte() }
        )
        try {
            OAuthHttpsTransport(
                connectionFactory = { oversized }, maxResponseBytes = 1024
            ).getBearerJson("https://oauth.example.test/user", "synthetic-token")
            fail("Oversized responses must be refused")
        } catch (_: IllegalArgumentException) {}
    }

    @Test fun publicTokenClientExchangesCodeWithPkceAndNoClientSecret() {
        val fake = FakeHttpsConnection(
            URL("https://oauth.example.test/token"),
            responseBody = """{"access_token":"synthetic-access","token_type":"Bearer","refresh_token":"synthetic-refresh","expires_in":3600,"refresh_token_expires_in":86400,"scope":"profile.read,profile.email"}""".toByteArray()
        )
        val client = PublicOAuthTokenClient(
            OAuthHttpsTransport(connectionFactory = { fake })
        )
        val token = client.exchangeCode(
            "https://oauth.example.test/token",
            OAuthPkceTransactions.TokenExchangeRequest(
                "synthetic-code", "synthetic-verifier", "openclawbridge://oauth/callback", "public-client"
            )
        )
        val body = fake.sentBody.toString("UTF-8")
        assertEquals("synthetic-access", token.accessToken)
        assertEquals("synthetic-refresh", token.refreshToken)
        assertEquals(3600L, token.expiresInSeconds)
        assertEquals(86400L, token.refreshTokenExpiresInSeconds)
        assertEquals(listOf("profile.read", "profile.email"), token.grantedScopes)
        assertTrue(body.contains("code_verifier=synthetic-verifier"))
        assertTrue(body.contains("grant_type=authorization_code"))
        assertFalse(body.contains("client_secret"))
    }

    @Test fun tokenClientRejectsIncompleteOrInvalidTokenResponses() {
        val fake = FakeHttpsConnection(
            URL("https://oauth.example.test/token"),
            responseBody = """{"token_type":"Bearer"}""".toByteArray()
        )
        val client = PublicOAuthTokenClient(
            OAuthHttpsTransport(connectionFactory = { fake })
        )
        try {
            client.exchangeCode(
                "https://oauth.example.test/token",
                OAuthPkceTransactions.TokenExchangeRequest(
                    "code", "verifier", "openclawbridge://oauth/callback", "client"
                )
            )
            fail("Missing access token must be rejected")
        } catch (_: SecurityException) {}
    }

    @Test fun refreshFlowSupportsRotatingAndNonRotatingRefreshTokens() {
        val rotated = FakeHttpsConnection(
            URL("https://oauth.example.test/token"),
            responseBody = """{"access_token":"new-access","token_type":"Bearer","refresh_token":"new-refresh","expires_in":3600,"refresh_token_expires_in":7200,"scope":"profile.read"}""".toByteArray()
        )
        val client = PublicOAuthTokenClient(
            OAuthHttpsTransport(connectionFactory = { rotated })
        )
        val result = client.refreshToken(
            "https://oauth.example.test/token", "public-client", "old-refresh"
        )
        assertEquals("new-access", result.accessToken)
        assertEquals("new-refresh", result.refreshToken)
        assertEquals(7200L, result.refreshTokenExpiresInSeconds)
        assertTrue(rotated.sentBody.toString("UTF-8").contains("grant_type=refresh_token"))
        assertFalse(rotated.sentBody.toString("UTF-8").contains("client_secret"))

        val unchanged = FakeHttpsConnection(
            URL("https://oauth.example.test/token"),
            responseBody = """{"access_token":"new-access-2","token_type":"Bearer","expires_in":1800}""".toByteArray()
        )
        val fallback = PublicOAuthTokenClient(
            OAuthHttpsTransport(connectionFactory = { unchanged })
        ).refreshToken("https://oauth.example.test/token", "public-client", "keep-this-refresh")
        assertEquals("keep-this-refresh", fallback.refreshToken)
    }

    @Test fun rejectsUnrecognizedCredentialFieldsInPublicOAuthRequests() {
        try {
            OAuthHttpsTransport().postForm(
                "https://oauth.example.test/token",
                mapOf("password" to "not-allowed")
            )
            fail("Only standard public OAuth fields may be sent")
        } catch (_: IllegalArgumentException) {}
    }

}
