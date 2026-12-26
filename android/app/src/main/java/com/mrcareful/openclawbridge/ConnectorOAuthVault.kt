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
        return vault.put(connectorId, grant.accountId, credential)
    }
}
