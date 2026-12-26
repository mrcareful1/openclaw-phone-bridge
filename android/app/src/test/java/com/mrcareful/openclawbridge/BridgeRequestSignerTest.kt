package com.mrcareful.openclawbridge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

class BridgeRequestSignerTest {
    private val credential = Base64.getUrlEncoder().withoutPadding()
        .encodeToString(ByteArray(32) { it.toByte() })

    @Test
    fun createsServerCompatibleHeaderShapes() {
        val signed = BridgeRequestSigner.sign(
            credential = credential,
            method = "POST",
            path = "/v1/chat/completions",
            timestampMs = 1_800_000_000_000,
            body = """{"messages":[{"role":"user","content":"hello"}]}""".toByteArray()
        )

        assertEquals("1800000000000", signed.timestamp)
        assertTrue(signed.nonce.matches(Regex("^[A-Za-z0-9_-]{24}$")))
        assertTrue(signed.signature.matches(Regex("^[A-Za-z0-9_-]{43}$")))
    }

    @Test
    fun generatesFreshNonceAndSignatureForEachRequest() {
        val args = arrayOf(
            credential,
            "GET",
            "/v1/status",
            1_800_000_000_000L,
            ByteArray(0)
        )
        val first = BridgeRequestSigner.sign(args[0] as String, args[1] as String,
            args[2] as String, args[3] as Long, args[4] as ByteArray)
        val second = BridgeRequestSigner.sign(args[0] as String, args[1] as String,
            args[2] as String, args[3] as Long, args[4] as ByteArray)

        assertNotEquals(first.nonce, second.nonce)
        assertNotEquals(first.signature, second.signature)
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejectsNonCanonicalPath() {
        BridgeRequestSigner.sign(credential, "GET", "/v1/status?token=x",
            1_800_000_000_000, ByteArray(0))
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejectsInvalidCredential() {
        BridgeRequestSigner.sign("not-a-key", "GET", "/v1/status",
            1_800_000_000_000, ByteArray(0))
    }
}
