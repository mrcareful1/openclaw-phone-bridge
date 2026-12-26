package com.mrcareful.openclawbridge

import org.json.JSONObject

/**
 * OAuth Authorization Code + PKCE token client for public native applications.
 * It sends no client secret. Provider-specific identity verification remains in
 * the adapter and must use that provider's official identity source.
 */
class PublicOAuthTokenClient(
    private val transport: OAuthHttpsTransport = OAuthHttpsTransport()
) {
    fun exchangeCode(
        tokenEndpoint: String,
        request: OAuthPkceTransactions.TokenExchangeRequest
    ): OAuthPkceTransactions.TokenResponse {
        val response = transport.postForm(
            tokenEndpoint,
            linkedMapOf(
                "grant_type" to "authorization_code",
                "client_id" to request.clientId,
                "code" to request.code,
                "redirect_uri" to request.redirectUri,
                "code_verifier" to request.codeVerifier
            )
        )
        val accessToken = requiredString(response, "access_token")
        val tokenType = requiredString(response, "token_type")
        val refreshToken = optionalString(response, "refresh_token")
        val expiresIn = optionalLong(response, "expires_in")
        val scopes = optionalString(response, "scope")?.let { raw ->
            raw.split(Regex("[,\\s]+")).filter { it.isNotBlank() }
        }
        return OAuthPkceTransactions.TokenResponse(
            accessToken = accessToken,
            tokenType = tokenType,
            refreshToken = refreshToken,
            expiresInSeconds = expiresIn,
            grantedScopes = scopes,
            refreshTokenExpiresInSeconds = optionalLong(response, "refresh_token_expires_in")
        )
    }

    fun refreshToken(
        tokenEndpoint: String,
        clientId: String,
        refreshToken: String
    ): OAuthPkceTransactions.TokenResponse {
        require(clientId.isNotBlank() && clientId.length <= 512 &&
            !clientId.any(Char::isWhitespace)) { "OAuth client ID is invalid" }
        require(refreshToken.length in 1..MAX_FIELD_LENGTH &&
            !refreshToken.any(Char::isWhitespace)) { "OAuth refresh token is malformed" }
        val response = transport.postForm(
            tokenEndpoint,
            linkedMapOf(
                "grant_type" to "refresh_token",
                "client_id" to clientId,
                "refresh_token" to refreshToken
            )
        )
        return OAuthPkceTransactions.TokenResponse(
            accessToken = requiredString(response, "access_token"),
            tokenType = requiredString(response, "token_type"),
            refreshToken = optionalString(response, "refresh_token") ?: refreshToken,
            expiresInSeconds = optionalLong(response, "expires_in"),
            grantedScopes = optionalString(response, "scope")?.split(Regex("[,\\s]+"))
                ?.filter { it.isNotBlank() },
            refreshTokenExpiresInSeconds = optionalLong(response, "refresh_token_expires_in")
        )
    }

    fun fetchVerifiedIdentityDocument(
        identityEndpoint: String,
        accessToken: String
    ): JSONObject = transport.getBearerJson(identityEndpoint, accessToken)

    private fun requiredString(value: JSONObject, key: String): String =
        optionalString(value, key) ?: throw SecurityException("OAuth token response is missing $key")

    private fun optionalString(value: JSONObject, key: String): String? {
        if (!value.has(key) || value.isNull(key)) return null
        return value.optString(key).takeIf { it.isNotBlank() && it.length <= MAX_FIELD_LENGTH }
            ?: throw SecurityException("OAuth token response contains an invalid $key")
    }

    private fun optionalLong(value: JSONObject, key: String): Long? {
        if (!value.has(key) || value.isNull(key)) return null
        val result = runCatching { value.getLong(key) }.getOrNull()
        require(result != null && result in 1L..MAX_TOKEN_LIFETIME_SECONDS) {
            "OAuth token response contains an invalid $key"
        }
        return result
    }

    companion object {
        private const val MAX_FIELD_LENGTH = 16_384
        private const val MAX_TOKEN_LIFETIME_SECONDS = 31_536_000L
    }
}
