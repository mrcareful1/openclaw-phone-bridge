package com.mrcareful.openclawbridge

import org.json.JSONArray
import org.json.JSONObject

/**
 * Bridges a provider-validated OAuth grant into the Android Keystore vault.
 *
 * Token exchange and identity verification are provider-specific injected adapters.
 * This class never receives a password, OTP, client secret, or unverified identity.
 */
class ConnectorOAuthVault(
    private val transactions: OAuthPkceTransactions,
    private val vault: ConnectorCredentialVault
) {
    companion object {
        private const val MAX_TOKEN_LENGTH = 16_384
        private const val MAX_TOKEN_LIFETIME_SECONDS = 31_536_000L
    }

    /**
     * Rotates an existing account's access token and refresh token atomically in
     * the encrypted vault. The account identity remains bound to the previously
     * verified provider subject; a refresh response cannot change account IDs.
     */
    fun refreshAndStore(
        connectorId: String,
        accountId: String,
        refresh: (String) -> OAuthPkceTransactions.TokenResponse
    ): ConnectorCredentialVault.Metadata {
        val current = vault.get(connectorId, accountId)
            ?: throw IllegalStateException("Connector account is not stored")
        val previousRefreshToken = current.optString("refresh_token")
            .takeIf { it.isNotBlank() }
            ?: throw IllegalStateException("Connector account has no refresh token")
        val previousScopesJson = current.optJSONArray("granted_scopes") ?: JSONArray()
        val previousScopes = (0 until previousScopesJson.length())
            .map { previousScopesJson.getString(it) }
            .toSet()

        val token = refresh(previousRefreshToken)
        require(token.accessToken.length in 1..MAX_TOKEN_LENGTH &&
            token.accessToken.matches(Regex("^[A-Za-z0-9._~+/-]+=*$")) &&
            token.tokenType.equals("Bearer", true)) {
            "OAuth refresh response is invalid"
        }
        require(token.refreshToken == null ||
            (token.refreshToken.isNotBlank() && token.refreshToken.length <= MAX_TOKEN_LENGTH)) {
            "OAuth refresh token response is invalid"
        }
        require(token.expiresInSeconds == null || token.expiresInSeconds in 1L..MAX_TOKEN_LIFETIME_SECONDS) {
            "OAuth refresh expiry is invalid"
        }
        require(token.refreshTokenExpiresInSeconds == null ||
            token.refreshTokenExpiresInSeconds in 1L..MAX_TOKEN_LIFETIME_SECONDS) {
            "OAuth refresh-token expiry is invalid"
        }
        val refreshedScopes = token.grantedScopes ?: previousScopes.toList()
        require(refreshedScopes.distinct().size == refreshedScopes.size &&
            refreshedScopes.all { it in previousScopes }) {
            "OAuth refresh attempted to broaden granted scopes"
        }

        val updated = JSONObject(current.toString())
            .put("token_type", "Bearer")
            .put("access_token", token.accessToken)
            .put("refresh_token", token.refreshToken ?: previousRefreshToken)
            .put("granted_scopes", JSONArray(refreshedScopes))
        updated.remove("expires_at")
        token.expiresInSeconds?.let {
            updated.put("expires_at", System.currentTimeMillis() + it * 1000L)
        }
        updated.remove("refresh_expires_at")
        token.refreshTokenExpiresInSeconds?.let {
            updated.put("refresh_expires_at", System.currentTimeMillis() + it * 1000L)
        }
        return vault.put(connectorId, accountId, updated)
    }

    /**
     * Revoke remotely first, then erase the local encrypted record. A failed or
     * unconfirmed provider revocation leaves the local credential available for
     * retry; callers must not report revocation as complete in that case.
     */
    fun revokeWithProvider(
        connectorId: String,
        accountId: String,
        revokeProviderGrant: (String, String?) -> Boolean
    ): Boolean {
        val credential = vault.get(connectorId, accountId) ?: return false
        val accessToken = credential.optString("access_token")
            .takeIf { it.isNotBlank() }
            ?: throw IllegalStateException("Stored connector credential has no access token")
        val refreshToken = credential.optString("refresh_token").takeIf { it.isNotBlank() }
        if (!revokeProviderGrant(accessToken, refreshToken)) return false
        return vault.revoke(connectorId, accountId)
    }

    fun completeAndStore(
        connectorId: String,
        callbackUrl: String,
        state: String,
        exchangeCode: (OAuthPkceTransactions.TokenExchangeRequest) -> OAuthPkceTransactions.TokenResponse,
        verifyIdentity: (OAuthPkceTransactions.TokenResponse) -> String
    ): ConnectorCredentialVault.Metadata {
        require(connectorId.matches(Regex("^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,127}$"))) {
            "Connector identifier is invalid"
        }
        val grant = transactions.complete(
            callbackUrl = callbackUrl,
            state = state,
            providerId = connectorId,
            exchangeCode = exchangeCode,
            verifyIdentity = verifyIdentity
        )
        val credential = JSONObject()
            .put("token_type", "Bearer")
            .put("access_token", grant.accessToken)
            .put("granted_scopes", JSONArray(grant.grantedScopes))
            .put("provider_account_ref", grant.accountId)
        grant.refreshToken?.let { credential.put("refresh_token", it) }
        grant.expiresAt?.let { credential.put("expires_at", it) }
        grant.refreshExpiresAt?.let { credential.put("refresh_expires_at", it) }
        return vault.put(connectorId, grant.accountId, credential)
    }
}
