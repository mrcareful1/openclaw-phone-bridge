package com.mrcareful.openclawbridge

import com.sun.net.httpserver.HttpServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.assertThrows
import org.junit.Test
import java.net.InetSocketAddress
import java.net.URL
import java.util.concurrent.atomic.AtomicInteger

class BridgeApiClientTest {
    private class FakeCredentialStore : BridgeCredentialRepository {
        var saved: StoredBridgeCredential? = null
        override fun save(deviceId: String, credential: String) {
            saved = StoredBridgeCredential(deviceId, credential)
        }
        override fun load(): StoredBridgeCredential? = saved
        override fun clear() { saved = null }
    }

    @Test
    fun savesCredentialBeforeConfirmationAndRetriesLostResponse() {
        val store = FakeCredentialStore()
        val credential = java.util.Base64.getUrlEncoder().withoutPadding()
            .encodeToString(ByteArray(32) { it.toByte() })
        val deviceId = "123e4567-e89b-42d3-a456-426614174000"
        val confirms = AtomicInteger()
        val statuses = AtomicInteger()
        val confirmationVerified = AtomicInteger()
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)

        server.createContext("/v1/pairing/request") { exchange ->
            respond(exchange, 200, """{"requestId":"$deviceId","pairingCode":"12345678","expiresAt":9999999999999}""")
        }
        server.createContext("/v1/pairing/claim") { exchange ->
            respond(exchange, 200, """{"ok":true,"device":{"id":"$deviceId","name":"Test phone"},"credential":"$credential"}""")
        }
        server.createContext("/v1/pairing/confirm") { exchange ->
            val saved = store.saved
            val body = exchange.requestBody.use { it.readBytes() }
            val timestamp = exchange.requestHeaders.getFirst("x-bridge-timestamp")
            val nonce = exchange.requestHeaders.getFirst("x-bridge-nonce")
            val signature = exchange.requestHeaders.getFirst("x-bridge-signature")
            if (saved != null && String(body, Charsets.UTF_8) == "{}" &&
                exchange.requestHeaders.getFirst("x-bridge-device") == deviceId &&
                timestamp != null && nonce != null && signature != null) {
                val expected = BridgeRequestSigner.signWithNonce(
                    saved.credential, "POST", "/v1/pairing/confirm",
                    timestamp.toLong(), body, nonce
                ).signature
                if (expected == signature) confirmationVerified.incrementAndGet()
            }
            if (confirms.incrementAndGet() == 1) {
                // The server processes confirmation but the response is lost.
                exchange.close()
            } else {
                respond(exchange, 200, """{"ok":true,"confirmed":false}""")
            }
        }
        server.createContext("/v1/status") { exchange ->
            statuses.incrementAndGet()
            respond(exchange, 200, """{"ok":true,"gateway":"ready"}""")
        }
        server.start()
        try {
            val api = BridgeApiClient(store, URL("http://127.0.0.1:${server.address.port}/"))
            val challenge = api.requestPairing("Test phone")
            assertEquals(deviceId, challenge.requestId)
            assertEquals("12345678", challenge.pairingCode)
            val pending = api.claimPairing(challenge.requestId, challenge.pairingCode)
            assertTrue(pending)
            assertNotNull(store.saved)

            assertEquals("ready", api.status())
            assertEquals(2, confirms.get())
            assertEquals(2, confirmationVerified.get())
            assertEquals(1, statuses.get())
            assertNotNull(store.saved)
        } finally {
            server.stop(0)
        }
    }

    @Test
    fun clearsCredentialWhenBridgeReportsExpiredOrRevokedClaim() {
        val store = FakeCredentialStore()
        val credential = java.util.Base64.getUrlEncoder().withoutPadding()
            .encodeToString(ByteArray(32) { it.toByte() })
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/v1/pairing/claim") { exchange ->
            respond(exchange, 200, """{"ok":true,"device":{"id":"device-1"},"credential":"$credential"}""")
        }
        server.createContext("/v1/pairing/confirm") { exchange ->
            respond(exchange, 410, """{"error":"pairing_claim_expired_or_revoked"}""")
        }
        server.start()
        try {
            val api = BridgeApiClient(store, URL("http://127.0.0.1:${server.address.port}/"))
            assertThrows(IllegalStateException::class.java) {
                api.claimPairing("request-id", "12345678")
            }
            assertNull(store.saved)
        } finally {
            server.stop(0)
        }
    }

    @Test
    fun refusesNonLoopbackBridgeEndpoint() {
        val store = FakeCredentialStore()
        assertThrows(IllegalArgumentException::class.java) {
            BridgeApiClient(store, URL("http://example.com/"))
        }
    }

    private fun respond(exchange: com.sun.net.httpserver.HttpExchange, status: Int, body: String) {
        val bytes = body.toByteArray(Charsets.UTF_8)
        exchange.responseHeaders.add("Content-Type", "application/json")
        exchange.sendResponseHeaders(status, bytes.size.toLong())
        exchange.responseBody.use { it.write(bytes) }
    }
}
