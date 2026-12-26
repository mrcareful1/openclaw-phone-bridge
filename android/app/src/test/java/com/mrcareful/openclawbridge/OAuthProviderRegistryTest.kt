package com.mrcareful.openclawbridge

import org.junit.Assert.*
import org.junit.Test

class OAuthProviderRegistryTest {
    private fun provider(
        id: String = "sample-provider",
        endpoint: String = "https://identity.example.test/authorize",
        tokenEndpointUrl: String = "https://identity.example.test/token",
        requested: List<String> = listOf("profile.read"),
        allowed: Set<String> = setOf("profile.read")
    ) = object : OAuthProviderAdapter {
        override val providerId = id
        override val displayName = "Sample Provider"
        override val authorizationEndpoint = endpoint
        override val tokenEndpoint = tokenEndpointUrl
        override val clientId = "public-client-id"
        override val requestedScopes = requested
        override val allowedScopes = allowed
        override fun exchangeCode(
            request: OAuthPkceTransactions.TokenExchangeRequest
        ) = OAuthPkceTransactions.TokenResponse("synthetic-token", "Bearer", grantedScopes = requested)
        override fun verifyIdentity(token: OAuthPkceTransactions.TokenResponse) = "verified-subject"
    }

    @Test fun registryListsOnlyConfiguredProviderMetadata() {
        val registry = OAuthProviderRegistry(listOf(provider()))
        assertEquals("sample-provider", registry.get("sample-provider")!!.providerId)
        assertEquals(
            listOf(OAuthProviderRegistry.ProviderSummary(
                "sample-provider", "Sample Provider", listOf("profile.read")
            )),
            registry.list()
        )
        assertNull(registry.get("unconfigured-provider"))
    }

    @Test fun rejectsDuplicateProviderIdentifiers() {
        try {
            OAuthProviderRegistry(listOf(provider(), provider()))
            fail("Duplicate provider IDs must be rejected")
        } catch (_: IllegalArgumentException) {}
    }

    @Test fun rejectsNonHttpsProviderEndpoints() {
        try {
            OAuthProviderRegistry(listOf(provider(endpoint = "http://identity.example.test/authorize")))
            fail("Insecure provider endpoints must be rejected")
        } catch (_: IllegalArgumentException) {}
    }

    @Test fun rejectsScopesOutsideProviderAllowlist() {
        try {
            OAuthProviderRegistry(listOf(provider(
                requested = listOf("profile.read", "mail.write"),
                allowed = setOf("profile.read")
            )))
            fail("Unapproved scopes must be rejected")
        } catch (_: IllegalArgumentException) {}
    }
    @Test fun snapshotsProviderConfigurationInsteadOfKeepingMutableScopeLists() {
        val mutableScopes = mutableListOf("profile.read")
        val registry = OAuthProviderRegistry(listOf(provider(requested = mutableScopes)))
        mutableScopes[0] = "mail.write"
        assertEquals(listOf("profile.read"), registry.get("sample-provider")!!.requestedScopes)
    }

    @Test fun rejectsProviderEndpointWithEmbeddedCredentialsOrFragment() {
        listOf(
            "https://user:pass@identity.example.test/authorize",
            "https://identity.example.test/authorize#fragment"
        ).forEach { endpoint ->
            try {
                OAuthProviderRegistry(listOf(provider(endpoint = endpoint)))
                fail("Must reject endpoint $endpoint")
            } catch (_: IllegalArgumentException) {}
        }
    }

    @Test fun rejectsNonHttpsTokenEndpoints() {
        try {
            OAuthProviderRegistry(listOf(provider(tokenEndpointUrl = "http://identity.example.test/token")))
            fail("Insecure token endpoints must be rejected")
        } catch (_: IllegalArgumentException) {}
    }

    @Test fun rejectsTokenEndpointsWithQueryParameters() {
        try {
            OAuthProviderRegistry(listOf(provider(
                tokenEndpointUrl = "https://identity.example.test/token?api_key=embedded"
            )))
            fail("Token endpoint query parameters must be rejected")
        } catch (_: IllegalArgumentException) {}
    }

    @Test fun rejectsAuthorizationEndpointWithPreloadedQueryParameters() {
        try {
            OAuthProviderRegistry(listOf(provider(
                endpoint = "https://identity.example.test/authorize?client_id=unexpected"
            )))
            fail("Authorization parameters must be added by the PKCE transaction builder")
        } catch (_: IllegalArgumentException) {}
    }

}
