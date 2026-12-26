package com.mrcareful.openclawbridge

import java.net.URI
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.security.MessageDigest

/**
 * Process-local, one-shot router for the app-owned OAuth redirect.
 *
 * The PKCE verifier remains inside the active flow. The callback URL is never
 * persisted. If Android recreates the process, no handler exists and the flow
 * must be restarted rather than attempting to recover an unprotected verifier.
 */
object OAuthCallbackRouter {
    private const val MAX_TRANSACTION_TTL_MILLIS = 900_000L
    private const val MAX_CALLBACK_LENGTH = 8_192
    private const val MAX_CALLBACK_QUERY_LENGTH = 6_144
    private const val MAX_CALLBACK_PARAMETERS = 16
    private const val MAX_QUERY_KEY_LENGTH = 128
    private const val MAX_QUERY_VALUE_LENGTH = 4_096
    private data class Active(
        val redirect: URI,
        val expectedState: String,
        val expiresAt: Long,
        val clock: () -> Long,
        val handler: (String) -> Unit
    )

    private var active: Active? = null

    @Synchronized
    fun register(
        redirectUri: String,
        expectedState: String,
        expiresAt: Long,
        clock: () -> Long = { System.currentTimeMillis() },
        handler: (String) -> Unit
    ): AutoCloseable {
        val redirect = URI(redirectUri)
        require(redirect.scheme.equals("openclawbridge", true) &&
            redirect.rawAuthority == "oauth" &&
            redirect.rawPath == "/callback" &&
            redirect.rawQuery == null && redirect.rawFragment == null &&
            redirect.rawUserInfo == null) {
            "OAuth callback must use the app-owned openclawbridge://oauth/callback URI"
        }
        val now = clock()
        require(expiresAt > now && expiresAt - now <= MAX_TRANSACTION_TTL_MILLIS) {
            "OAuth callback expiry is invalid"
        }
        if (active?.let { it.expiresAt <= it.clock() } == true) active = null
        check(active == null) { "An OAuth callback is already pending" }
        require(expectedState.isNotBlank() && expectedState.length <= 256) { "OAuth state is invalid" }
        val registration = Active(redirect, expectedState, expiresAt, clock, handler)
        active = registration
        return AutoCloseable {
            synchronized(this) {
                if (active === registration) active = null
            }
        }
    }

    /** Returns true only when a registered flow accepted this exact callback shape. */
    fun dispatch(callbackUrl: String): Boolean {
        if (callbackUrl.length > MAX_CALLBACK_LENGTH) return false
        val callback = runCatching { URI(callbackUrl) }.getOrNull() ?: return false
        val registration = synchronized(this) {
            val current = active ?: return false
            if (current.expiresAt <= current.clock()) {
                active = null
                return false
            }
            if (!sameEndpoint(callback, current.redirect) ||
                callback.rawFragment != null || callback.rawUserInfo != null) return false
            val parameters = parseQuery(callback.rawQuery ?: return false) ?: return false
            if (parameters.values.any { it.size != 1 }) return false
            val states = parameters["state"].orEmpty()
            val codes = parameters["code"].orEmpty()
            val errors = parameters["error"].orEmpty()
            if (states.size != 1 || states.single().isBlank() ||
                !MessageDigest.isEqual(
                    states.single().toByteArray(StandardCharsets.UTF_8),
                    current.expectedState.toByteArray(StandardCharsets.UTF_8)
                ) ||
                codes.size + errors.size != 1 ||
                (codes.singleOrNull()?.isBlank() == true) ||
                (errors.singleOrNull()?.isBlank() == true)) return false
            active = null // Consume before invoking untrusted callback processing.
            current
        }
        registration.handler(callbackUrl)
        return true
    }

    @Synchronized
    fun cancel(expectedState: String): Boolean {
        if (active?.expectedState != expectedState) return false
        active = null
        return true
    }

    @Synchronized
    fun clear() {
        active = null
    }

    private fun sameEndpoint(actual: URI, expected: URI): Boolean =
        actual.scheme.equals(expected.scheme, true) &&
            actual.rawAuthority == expected.rawAuthority &&
            actual.rawPath == expected.rawPath

    private fun parseQuery(query: String): Map<String, List<String>>? = runCatching {
        require(query.length <= MAX_CALLBACK_QUERY_LENGTH)
        val values = linkedMapOf<String, MutableList<String>>()
        query.split("&").forEach { item ->
            require(item.isNotEmpty() && values.size <= MAX_CALLBACK_PARAMETERS)
            val pair = item.split("=", limit = 2)
            val key = URLDecoder.decode(pair[0], "UTF-8")
            val value = if (pair.size == 2) URLDecoder.decode(pair[1], "UTF-8") else ""
            require(key.length in 1..MAX_QUERY_KEY_LENGTH && value.length <= MAX_QUERY_VALUE_LENGTH)
            values.getOrPut(key) { mutableListOf() }.add(value)
            require(values.values.sumOf { it.size } <= MAX_CALLBACK_PARAMETERS)
        }
        values
    }.getOrNull()
}
