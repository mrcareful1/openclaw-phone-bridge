package com.mrcareful.openclawbridge

import java.net.URI
import java.util.Collections

/**
 * Compile-time trusted provider adapter contract.
 *
 * Implementations must use official provider endpoints, exchange codes over HTTPS,
 * validate the provider's official identity response, and request only documented
 * least-privilege scopes. Provider secrets must never be embedded in Android apps.
 */
interface OAuthProviderAdapter {
    val providerId: String
    val displayName: String
    val authorizationEndpoint: String
    val tokenEndpoint: String
    val clientId: String
    val requestedScopes: List<String>
    val allowedScopes: Set<String>

    fun exchangeCode(
        request: OAuthPkceTransactions.TokenExchangeRequest
    ): OAuthPkceTransactions.TokenResponse

    /** Return a stable subject only after validating it against the provider's official identity source. */
    fun verifyIdentity(token: OAuthPkceTransactions.TokenResponse): String
}

/** Immutable allowlist of provider adapters shipped with the app. */
class OAuthProviderRegistry(adapters: Collection<OAuthProviderAdapter>) {
    private val providers: Map<String, OAuthProviderAdapter>

    data class ProviderSummary(
        val providerId: String,
        val displayName: String,
        val requestedScopes: List<String>
    )

    init {
        require(adapters.size <= MAX_PROVIDERS) { "Too many OAuth providers are registered" }
        val entries = adapters.map { adapter ->
            require(adapter.providerId.matches(Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"))) {
                "OAuth provider identifier is invalid"
            }
            require(adapter.displayName.isNotBlank() && adapter.displayName.length <= 80) {
                "OAuth provider display name is invalid"
            }
            val endpoint = URI(adapter.authorizationEndpoint)
            require(endpoint.scheme.equals("https", true) && endpoint.host != null &&
                endpoint.rawUserInfo == null && endpoint.rawFragment == null &&
                endpoint.rawQuery == null) {
                "OAuth provider authorization endpoint must be HTTPS without user information or fragment"
            }
            val tokenEndpoint = URI(adapter.tokenEndpoint)
            require(tokenEndpoint.scheme.equals("https", true) && tokenEndpoint.host != null &&
                tokenEndpoint.rawUserInfo == null && tokenEndpoint.rawFragment == null &&
                tokenEndpoint.rawQuery == null) {
                "OAuth provider token endpoint must be HTTPS without user information or fragment"
            }
            require(adapter.clientId.isNotBlank() && adapter.clientId.length <= 512 &&
                !adapter.clientId.any(Char::isWhitespace)) {
                "OAuth provider client ID is invalid"
            }
            require(adapter.requestedScopes.isNotEmpty() &&
                adapter.requestedScopes.distinct().size == adapter.requestedScopes.size &&
                adapter.requestedScopes.all(::validScope) &&
                adapter.allowedScopes.size <= 100 &&
                adapter.allowedScopes.all(::validScope) &&
                adapter.requestedScopes.all { it in adapter.allowedScopes }) {
                "OAuth provider scopes are invalid or exceed its approved allowlist"
            }
            adapter.providerId to SnapshotAdapter(adapter)
        }
        require(entries.map { it.first }.distinct().size == entries.size) {
            "OAuth provider identifiers must be unique"
        }
        providers = Collections.unmodifiableMap(entries.toMap())
    }

    fun get(providerId: String): OAuthProviderAdapter? = providers[providerId]

    fun list(): List<ProviderSummary> = providers.values
        .sortedBy { it.displayName.lowercase() }
        .map {
            ProviderSummary(
                it.providerId,
                it.displayName,
                Collections.unmodifiableList(ArrayList(it.requestedScopes))
            )
        }

    private class SnapshotAdapter(private val source: OAuthProviderAdapter) : OAuthProviderAdapter {
        override val providerId = source.providerId
        override val displayName = source.displayName
        override val authorizationEndpoint = source.authorizationEndpoint
        override val tokenEndpoint = source.tokenEndpoint
        override val clientId = source.clientId
        override val requestedScopes: List<String> =
            Collections.unmodifiableList(ArrayList(source.requestedScopes))
        override val allowedScopes: Set<String> =
            Collections.unmodifiableSet(HashSet(source.allowedScopes))

        override fun exchangeCode(request: OAuthPkceTransactions.TokenExchangeRequest) =
            source.exchangeCode(request)

        override fun verifyIdentity(token: OAuthPkceTransactions.TokenResponse) =
            source.verifyIdentity(token)
    }

    companion object {
        private const val MAX_PROVIDERS = 64

        private fun validScope(value: String): Boolean =
            value.isNotEmpty() && value.all { it.code in 0x21..0x7e && it != '"' && it.code != 92 }
    }
}
