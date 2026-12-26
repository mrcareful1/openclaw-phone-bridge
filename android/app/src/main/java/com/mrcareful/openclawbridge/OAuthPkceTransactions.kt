package com.mrcareful.openclawbridge

import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

/**
 * Provider-neutral OAuth 2.0 Authorization Code + PKCE (S256) transaction manager.
 *
 * Provider token exchange and identity verification are injected trusted operations.
 * This class never performs network requests and never treats an unverified token
 * subject as an account identity. Pending verifiers live only in process memory.
 */
class OAuthPkceTransactions(
    private val clock: () -> Long = { System.currentTimeMillis() },
    private val random: SecureRandom = SecureRandom(),
    private val ttlMillis: Long = DEFAULT_TTL_MILLIS
) {
    data class AuthorizationRequest(
        val authorizationUrl: String,
        val state: String,
        val expiresAt: Long
    )

    data class TokenExchangeRequest(
        val code: String,
        val codeVerifier: String,
        val redirectUri: String,
        val clientId: String
    )

    data class TokenResponse(
        val accessToken: String,
        val tokenType: String,
        val refreshToken: String? = null,
        val expiresInSeconds: Long? = null,
        val grantedScopes: List<String>? = null,
        val refreshTokenExpiresInSeconds: Long? = null
    )

    data class VerifiedGrant(
        val providerId: String,
        val accountId: String,
        val accessToken: String,
        val refreshToken: String?,
        val expiresAt: Long?,
        val grantedScopes: List<String>,
        val refreshExpiresAt: Long? = null
    )

    private data class Pending(
        val verifier: String,
        val redirectUri: URI,
        val clientId: String,
        val requestedScopes: List<String>,
        val expiresAt: Long
    )

    private val pending = mutableMapOf<String, Pending>()

    init {
        require(ttlMillis in 30_000L..900_000L) {
            "OAuth transaction lifetime must be between 30 seconds and 15 minutes"
        }
    }

    @Synchronized
    fun begin(
        authorizationEndpoint: String,
        redirectUri: String,
        clientId: String,
        requestedScopes: List<String>,
        allowedScopes: List<String>
    ): AuthorizationRequest {
        val endpoint = parseSecureUri(authorizationEndpoint, "authorization endpoint")
        val redirect = parseRedirectUri(redirectUri)
        require(clientId.isNotBlank() && clientId.length <= 512 && !clientId.any { it.isWhitespace() }) {
            "OAuth client ID is invalid"
        }
        require(requestedScopes.isNotEmpty() && requestedScopes.size <= 100 &&
            requestedScopes.distinct().size == requestedScopes.size &&
            requestedScopes.all(::validScope) && allowedScopes.distinct().size == allowedScopes.size &&
            allowedScopes.size <= 100 && allowedScopes.all(::validScope) &&
            requestedScopes.all { it in allowedScopes }) {
            "OAuth scopes must be unique, valid, and within the approved allowlist"
        }
        val existing = queryParameters(endpoint.rawQuery.orEmpty())
        val reserved = setOf("response_type", "client_id", "redirect_uri", "scope", "state",
            "code_challenge", "code_challenge_method", "code_verifier", "grant_type")
        require(existing.keys.none { it in reserved }) {
            "Authorization endpoint contains reserved OAuth parameters"
        }
        val now = clock()
        require(now >= 0L) { "OAuth clock returned an invalid timestamp" }
        pending.entries.removeAll { now > it.value.expiresAt }
        require(pending.size < MAX_PENDING_TRANSACTIONS) {
            "Too many pending OAuth authorizations; finish or restart an existing request"
        }
        val state = randomToken(32)
        val verifier = randomToken(32)
        val challenge = Base64.getUrlEncoder().withoutPadding()
            .encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(StandardCharsets.US_ASCII)))
        pending[state] = Pending(verifier, redirect, clientId, requestedScopes.toList(), now + ttlMillis)

        val parameters = linkedMapOf(
            "response_type" to "code",
            "client_id" to clientId,
            "redirect_uri" to redirect.toASCIIString(),
            "scope" to requestedScopes.joinToString(" "),
            "state" to state,
            "code_challenge" to challenge,
            "code_challenge_method" to "S256"
        )
        val query = buildList {
            if (!endpoint.rawQuery.isNullOrEmpty()) add(endpoint.rawQuery!!)
            add(parameters.entries.joinToString("&") { (key, value) ->
                "${encode(key)}=${encode(value)}"
            })
        }.joinToString("&")
        val base = endpoint.toASCIIString().substringBefore("?")
        val url = "$base?$query"
        return AuthorizationRequest(url, state, now + ttlMillis)
    }

    fun complete(
        callbackUrl: String,
        state: String,
        providerId: String,
        exchangeCode: (TokenExchangeRequest) -> TokenResponse,
        verifyIdentity: (TokenResponse) -> String
    ): VerifiedGrant {
        require(providerId.matches(Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"))) {
            "Provider identifier is invalid"
        }
        require(state.isNotBlank() && state.length <= 256) { "OAuth state is invalid" }
        val transaction = synchronized(this) {
            val value = pending.remove(state)
                ?: throw IllegalStateException("OAuth state is unknown, expired, or already consumed")
            value
        }
        val now = clock()
        require(now >= 0L && now <= transaction.expiresAt) { "OAuth authorization expired; start again" }
        val callback = parseCallbackUri(callbackUrl)
        require(sameRedirect(callback, transaction.redirectUri)) {
            "OAuth callback does not match the registered redirect URI"
        }
        val parameters = queryParameters(callback.rawQuery.orEmpty())
        val callbackState = single(parameters, "state", required = true)!!
        require(MessageDigest.isEqual(
            callbackState.toByteArray(StandardCharsets.UTF_8),
            state.toByteArray(StandardCharsets.UTF_8)
        )) { "OAuth state validation failed" }
        val providerError = single(parameters, "error", required = false)
        if (!providerError.isNullOrEmpty()) throw SecurityException("OAuth provider denied or cancelled authorization")
        val code = single(parameters, "code", required = true)!!
        require(code.length <= 4096 && !code.any(Char::isWhitespace)) { "OAuth authorization code is malformed" }

        val token = exchangeCode(TokenExchangeRequest(
            code = code,
            codeVerifier = transaction.verifier,
            redirectUri = transaction.redirectUri.toASCIIString(),
            clientId = transaction.clientId
        ))
        require(token.accessToken.length in 1..MAX_TOKEN_LENGTH &&
            token.accessToken.matches(Regex("^[A-Za-z0-9._~+/-]+=*$")) &&
            token.tokenType.equals("Bearer", ignoreCase = true)) {
            "OAuth token response is invalid"
        }
        require(token.refreshToken == null ||
            (token.refreshToken.isNotBlank() && token.refreshToken.length <= MAX_TOKEN_LENGTH)) {
            "OAuth refresh token response is invalid"
        }
        require(token.expiresInSeconds == null || token.expiresInSeconds in 1L..31_536_000L) {
            "OAuth token expiry is invalid"
        }
        require(token.refreshTokenExpiresInSeconds == null ||
            (token.refreshToken != null && token.refreshTokenExpiresInSeconds in 1L..31_536_000L)) {
            "OAuth refresh token expiry is invalid"
        }
        val scopes = token.grantedScopes ?: transaction.requestedScopes
        require(scopes.distinct().size == scopes.size && scopes.all { it in transaction.requestedScopes }) {
            "Provider granted scopes outside the requested least-privilege set"
        }

        // The provider adapter must validate the account identity using an official
        // identity endpoint or equivalent signed provider response before returning.
        val subject = verifyIdentity(token)
        require(subject.isNotBlank() && subject.length <= 512) {
            "Provider identity verification did not return a valid account subject"
        }
        val accountDigest = MessageDigest.getInstance("SHA-256")
            .digest(subject.toByteArray(StandardCharsets.UTF_8))
        val accountId = providerId + ":" + accountDigest.take(16).joinToString("") { "%02x".format(it) }
        val expiresAt = token.expiresInSeconds?.let { now + it * 1000L }
        val refreshExpiresAt = token.refreshTokenExpiresInSeconds?.let { now + it * 1000L }
        return VerifiedGrant(
            providerId, accountId, token.accessToken, token.refreshToken,
            expiresAt, scopes.toList(), refreshExpiresAt
        )
    }

    @Synchronized
    fun cancel(state: String): Boolean = pending.remove(state) != null

    @Synchronized
    fun pendingCount(): Int = pending.size

    private fun randomToken(bytes: Int): String {
        val value = ByteArray(bytes)
        random.nextBytes(value)
        return Base64.getUrlEncoder().withoutPadding().encodeToString(value)
    }

    private fun parseSecureUri(value: String, label: String): URI {
        val uri = URI(value)
        require(uri.scheme.equals("https", true) && uri.host != null &&
            uri.rawUserInfo == null && uri.rawFragment == null) {
            "$label must be HTTPS without user information or fragment"
        }
        return uri
    }

    private fun parseRedirectUri(value: String): URI {
        val uri = URI(value)
        val scheme = uri.scheme.orEmpty()
        val isHttps = scheme.equals("https", true)
        val isPrivateScheme = scheme.equals("openclawbridge", true)
        require((isHttps || isPrivateScheme) && uri.rawUserInfo == null &&
            uri.rawFragment == null && uri.rawQuery == null) {
            "OAuth redirect URI must be a secure, fixed URI without credentials, query, or fragment"
        }
        return uri
    }

    private fun parseCallbackUri(value: String): URI {
        val uri = URI(value)
        require(uri.scheme != null && uri.rawUserInfo == null && uri.rawFragment == null) {
            "OAuth callback URI is malformed"
        }
        return uri
    }

    private fun sameRedirect(callback: URI, expected: URI): Boolean =
        callback.scheme.equals(expected.scheme, true) &&
            callback.rawAuthority == expected.rawAuthority &&
            callback.rawPath == expected.rawPath

    private fun queryParameters(query: String): Map<String, List<String>> {
        require(query.length <= MAX_QUERY_LENGTH) { "OAuth query is too large" }
        if (query.isEmpty()) return emptyMap()
        val result = linkedMapOf<String, MutableList<String>>()
        query.split("&").forEach { part ->
            require(part.isNotEmpty() && result.values.sumOf { it.size } < MAX_QUERY_PARAMETERS) {
                "OAuth query has too many or empty parameters"
            }
            val pieces = part.split("=", limit = 2)
            val key = decode(pieces[0])
            val value = if (pieces.size == 2) decode(pieces[1]) else ""
            require(key.length in 1..MAX_QUERY_KEY_LENGTH && value.length <= MAX_QUERY_VALUE_LENGTH) {
                "OAuth query parameter is too large"
            }
            result.getOrPut(key) { mutableListOf() }.add(value)
        }
        return result
    }

    private fun single(parameters: Map<String, List<String>>, key: String, required: Boolean): String? {
        val values = parameters[key].orEmpty()
        require(values.size <= 1 && (!required || (values.size == 1 && values[0].isNotEmpty()))) {
            "OAuth callback has a missing or duplicated $key parameter"
        }
        return values.firstOrNull()
    }

    private fun validScope(value: String): Boolean =
        value.isNotEmpty() && value.all { it.code in 0x21..0x7e && it != '"' && it != '\\' }

    private fun encode(value: String): String = URLEncoder.encode(value, "UTF-8").replace("+", "%20")
    private fun decode(value: String): String = URLDecoder.decode(value, "UTF-8")

    companion object {
        private const val DEFAULT_TTL_MILLIS = 600_000L
        private const val MAX_TOKEN_LENGTH = 16_384
        private const val MAX_PENDING_TRANSACTIONS = 16
        private const val MAX_QUERY_LENGTH = 8_192
        private const val MAX_QUERY_PARAMETERS = 32
        private const val MAX_QUERY_KEY_LENGTH = 128
        private const val MAX_QUERY_VALUE_LENGTH = 4_096
    }
}
