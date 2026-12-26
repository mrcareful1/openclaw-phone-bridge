package com.mrcareful.openclawbridge

import java.util.concurrent.Executor

/**
 * Provider-neutral Android OAuth session coordinator.
 *
 * The caller supplies an HTTPS browser launcher and a worker executor. Provider
 * token exchange and official identity verification remain explicit adapters.
 * Only verified grants reach ConnectorOAuthVault; UI callbacks receive metadata,
 * never token material.
 */
class OAuthAuthorizationSession(
    private val transactions: OAuthPkceTransactions,
    private val storeVerifiedGrant: (String, String, String, (OAuthPkceTransactions.TokenExchangeRequest) -> OAuthPkceTransactions.TokenResponse, (OAuthPkceTransactions.TokenResponse) -> String) -> ConnectorCredentialVault.Metadata,
    private val launchAuthorizationUrl: (String) -> Unit,
    private val worker: Executor
) {
    @Volatile private var activeState: String? = null

    fun cancel(): Boolean {
        val state = activeState ?: return false
        activeState = null
        val callbackCancelled = OAuthCallbackRouter.cancel(state)
        val transactionCancelled = transactions.cancel(state)
        return callbackCancelled || transactionCancelled
    }

    /** Starts only a provider registered in the app's trusted, immutable allowlist. */
    fun begin(
        registry: OAuthProviderRegistry,
        providerId: String,
        onComplete: (ConnectorCredentialVault.Metadata) -> Unit,
        onFailure: (Throwable) -> Unit
    ): OAuthPkceTransactions.AuthorizationRequest {
        val adapter = registry.get(providerId)
            ?: throw IllegalArgumentException("OAuth provider is not installed or approved")
        return begin(
            connectorId = adapter.providerId,
            authorizationEndpoint = adapter.authorizationEndpoint,
            redirectUri = APP_REDIRECT_URI,
            clientId = adapter.clientId,
            requestedScopes = adapter.requestedScopes,
            allowedScopes = adapter.allowedScopes.toList(),
            exchangeCode = adapter::exchangeCode,
            verifyIdentity = adapter::verifyIdentity,
            onComplete = onComplete,
            onFailure = onFailure
        )
    }

    fun begin(
        connectorId: String,
        authorizationEndpoint: String,
        redirectUri: String,
        clientId: String,
        requestedScopes: List<String>,
        allowedScopes: List<String>,
        exchangeCode: (OAuthPkceTransactions.TokenExchangeRequest) -> OAuthPkceTransactions.TokenResponse,
        verifyIdentity: (OAuthPkceTransactions.TokenResponse) -> String,
        onComplete: (ConnectorCredentialVault.Metadata) -> Unit,
        onFailure: (Throwable) -> Unit
    ): OAuthPkceTransactions.AuthorizationRequest {
        require(redirectUri == APP_REDIRECT_URI) {
            "Android OAuth sessions must use the app-owned redirect URI"
        }
        val request = transactions.begin(
            authorizationEndpoint, redirectUri, clientId, requestedScopes, allowedScopes
        )
        val registration = try {
            OAuthCallbackRouter.register(redirectUri, request.state, request.expiresAt) { callbackUrl ->
                activeState = null
                try {
                    worker.execute {
                        runCatching {
                            storeVerifiedGrant(
                                connectorId, callbackUrl, request.state, exchangeCode, verifyIdentity
                            )
                        }.onSuccess(onComplete).onFailure(onFailure)
                    }
                } catch (failure: Throwable) {
                    transactions.cancel(request.state)
                    onFailure(failure)
                }
            }
        } catch (failure: Throwable) {
            transactions.cancel(request.state)
            throw failure
        }

        activeState = request.state
        try {
            launchAuthorizationUrl(request.authorizationUrl)
        } catch (failure: Throwable) {
            registration.close()
            activeState = null
            transactions.cancel(request.state)
            throw failure
        }
        return request
    }

    companion object {
        const val APP_REDIRECT_URI = "openclawbridge://oauth/callback"
    }
}
