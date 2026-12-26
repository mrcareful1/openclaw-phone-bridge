package com.mrcareful.openclawbridge

import java.util.Base64
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * Creates request signatures compatible with src/request-auth.mjs.
 * Timestamps are Unix milliseconds and the body must be the exact bytes sent.
 */
object BridgeRequestSigner {
    private val random = SecureRandom()
    private val noncePattern = Regex("^[A-Za-z0-9_-]{16,128}$")

    data class SignedHeaders(
        val timestamp: String,
        val nonce: String,
        val signature: String
    )

    fun sign(
        credential: String,
        method: String,
        path: String,
        timestampMs: Long,
        body: ByteArray
    ): SignedHeaders {
        require(credential.matches(Regex("^[A-Za-z0-9_-]{43}$"))) {
            "Invalid device credential."
        }
        require(method.matches(Regex("^[A-Z]{3,10}$"))) { "Invalid HTTP method." }
        require(path.startsWith("/") && !path.contains('\n') && !path.contains('\r') &&
            !path.contains('?') && !path.contains('#')) { "Invalid request path." }
        require(timestampMs >= 0) { "Invalid timestamp." }

        val nonceBytes = ByteArray(18)
        random.nextBytes(nonceBytes)
        val nonce = Base64.getUrlEncoder().withoutPadding().encodeToString(nonceBytes)
        return signWithNonce(credential, method, path, timestampMs, body, nonce)
    }

    internal fun signWithNonce(
        credential: String,
        method: String,
        path: String,
        timestampMs: Long,
        body: ByteArray,
        nonce: String
    ): SignedHeaders {
        require(credential.matches(Regex("^[A-Za-z0-9_-]{43}$"))) { "Invalid device credential." }
        require(method.matches(Regex("^[A-Z]{3,10}$"))) { "Invalid HTTP method." }
        require(path.startsWith("/") && !path.contains('\n') && !path.contains('\r') &&
            !path.contains('?') && !path.contains('#')) { "Invalid request path." }
        require(timestampMs >= 0) { "Invalid timestamp." }
        require(noncePattern.matches(nonce)) { "Invalid request nonce." }

        val key = Base64.getUrlDecoder().decode(credential)
        require(key.size == 32) { "Invalid device credential length." }

        val bodyDigest = MessageDigest.getInstance("SHA-256")
            .digest(body)
            .joinToString("") { "%02x".format(it) }
        val canonical = listOf(method, path, timestampMs.toString(), nonce, bodyDigest)
            .joinToString("\n")

        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(key, "HmacSHA256"))
        val signature = Base64.getUrlEncoder().withoutPadding()
            .encodeToString(mac.doFinal(canonical.toByteArray(Charsets.UTF_8)))
        key.fill(0)

        return SignedHeaders(timestampMs.toString(), nonce, signature)
    }
}
