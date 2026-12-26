package com.mrcareful.openclawbridge

import android.content.Context
import android.test.InstrumentationTestCase
import org.json.JSONObject
import java.security.KeyStore

class ConnectorCredentialVaultTest : InstrumentationTestCase() {
    private lateinit var appContext: Context
    private lateinit var vault: ConnectorCredentialVault

    override fun setUp() {
        super.setUp()
        appContext = instrumentation.targetContext
        vault = ConnectorCredentialVault(appContext)
    }

    override fun tearDown() {
        vault.clearAll()
        super.tearDown()
    }

    fun testEncryptsCredentialsAtRestAndScopesRetrievalByConnectorAndAccount() {
        val credential = JSONObject()
            .put("access_token", "synthetic-access-secret")
            .put("refresh_token", "synthetic-refresh-secret")
        vault.put("gmail", "owner-primary", credential)

        assertEquals(credential.toString(), vault.get("gmail", "owner-primary").toString())
        assertNull(vault.get("gmail", "different-account"))

        val preferences = appContext.getSharedPreferences("openclaw_connector_vault_v1", Context.MODE_PRIVATE)
        val storedValues = preferences.all.values.joinToString()
        assertFalse(storedValues.contains("synthetic-access-secret"))
        assertFalse(storedValues.contains("synthetic-refresh-secret"))
    }

    fun testKeepsConnectorAccountsIndependentAndListsMetadataOnly() {
        vault.put("gmail", "account-a", JSONObject().put("token", "secret-a"))
        vault.put("calendar", "account-a", JSONObject().put("token", "secret-b"))
        vault.put("gmail", "account-b", JSONObject().put("token", "secret-c"))

        val metadata = vault.listMetadata()
        assertEquals(3, metadata.size)
        assertTrue(metadata.any { it.connectorId == "gmail" && it.accountId == "account-a" })
        assertTrue(metadata.all { it.createdAt > 0L && it.updatedAt >= it.createdAt })
        assertFalse(metadata.toString().contains("secret-"))
    }

    fun testUpdatesOneAccountWithoutChangingItsCreationTime() {
        var now = 1000L
        val timedVault = ConnectorCredentialVault(appContext) { now }
        timedVault.clearAll()
        val first = timedVault.put("drive", "owner", JSONObject().put("token", "old"))
        now = 2000L
        val second = timedVault.put("drive", "owner", JSONObject().put("token", "new"))

        assertEquals(first.createdAt, second.createdAt)
        assertEquals(2000L, second.updatedAt)
        assertEquals("new", timedVault.get("drive", "owner")!!.getString("token"))
        timedVault.clearAll()
    }

    fun testRevokesOnlyTheSelectedAccountAndDeletesKeyAfterLastRecord() {
        vault.put("gmail", "account-a", JSONObject().put("token", "a"))
        vault.put("gmail", "account-b", JSONObject().put("token", "b"))
        assertTrue(vault.revoke("gmail", "account-a"))
        assertNull(vault.get("gmail", "account-a"))
        assertNotNull(vault.get("gmail", "account-b"))
        assertTrue(vault.revoke("gmail", "account-b"))
        assertFalse(vault.revoke("gmail", "account-b"))

        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        assertFalse(keyStore.containsAlias("openclaw-connector-vault-master-v1"))
    }

    fun testDetectsCiphertextTamperingAndDoesNotReturnCorruptedData() {
        vault.put("contacts", "owner", JSONObject().put("token", "tamper-test"))
        val preferences = appContext.getSharedPreferences("openclaw_connector_vault_v1", Context.MODE_PRIVATE)
        val key = preferences.all.keys.single()
        val original = preferences.getString(key, null)!!
        val envelope = JSONObject(original)
        val ciphertext = envelope.getString("ciphertext")
        val replacement = if (ciphertext.first() == 'A') 'B' else 'A'
        envelope.put("ciphertext", replacement + ciphertext.drop(1))
        preferences.edit().putString(key, envelope.toString()).commit()

        var rejected = false
        try {
            vault.get("contacts", "owner")
        } catch (_: Exception) {
            rejected = true
        }
        assertTrue("Tampered ciphertext must fail authenticated decryption", rejected)
    }

    fun testRejectsInvalidIdentifiersAndOversizedPayloads() {
        var invalidIdRejected = false
        try {
            vault.put("../gmail", "owner", JSONObject().put("token", "x"))
        } catch (_: IllegalArgumentException) {
            invalidIdRejected = true
        }
        assertTrue(invalidIdRejected)

        val oversized = JSONObject().put("data", "x".repeat(256 * 1024 + 1))
        var sizeRejected = false
        try {
            vault.put("gmail", "owner", oversized)
        } catch (_: IllegalArgumentException) {
            sizeRejected = true
        }
        assertTrue(sizeRejected)
    }

    fun testRefusesToReplaceAMissingKeyWhileEncryptedRecordsRemain() {
        vault.put("drive", "owner", JSONObject().put("token", "keep-safe"))
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        keyStore.deleteEntry("openclaw-connector-vault-master-v1")

        var rejected = false
        try {
            vault.put("drive", "other", JSONObject().put("token", "new"))
        } catch (_: IllegalStateException) {
            rejected = true
        }
        assertTrue("Missing key must not silently orphan existing encrypted records", rejected)
    }
    fun testProviderVerifiedOAuthGrantIsStoredOnlyInEncryptedVault() {
        val scopes = listOf("profile.read")
        val transactions = OAuthPkceTransactions()
        val request = transactions.begin(
            "https://identity.example.test/authorize",
            OAuthAuthorizationSession.APP_REDIRECT_URI,
            "public-client",
            scopes,
            scopes
        )
        val callback = "${OAuthAuthorizationSession.APP_REDIRECT_URI}?code=synthetic-code&state=${request.state}"
        val adapter = ConnectorOAuthVault(transactions, vault)
        val metadata = adapter.completeAndStore(
            "sample-provider",
            callback,
            request.state,
            { exchange ->
                assertEquals("synthetic-code", exchange.code)
                assertEquals(43, exchange.codeVerifier.length)
                OAuthPkceTransactions.TokenResponse(
                    "synthetic-access-token", "Bearer", "synthetic-refresh-token", 3600L, scopes
                )
            },
            { "synthetic-provider-subject" }
        )

        val stored = vault.get(metadata.connectorId, metadata.accountId)!!
        assertEquals("synthetic-access-token", stored.getString("access_token"))
        assertEquals("synthetic-refresh-token", stored.getString("refresh_token"))
        val preferences = appContext.getSharedPreferences("openclaw_connector_vault_v1", Context.MODE_PRIVATE)
        val persistedValues = preferences.all.values.joinToString()
        assertFalse(persistedValues.contains("synthetic-access-token"))
        assertFalse(persistedValues.contains("synthetic-refresh-token"))
    }

    fun testRefreshRotatesTokensWithoutChangingVerifiedAccountOrScopes() {
        val scopes = listOf("profile.read")
        val transactions = OAuthPkceTransactions()
        val request = transactions.begin(
            "https://identity.example.test/authorize",
            OAuthAuthorizationSession.APP_REDIRECT_URI,
            "public-client",
            scopes,
            scopes
        )
        val callback = "${OAuthAuthorizationSession.APP_REDIRECT_URI}?code=synthetic-code&state=${request.state}"
        val adapter = ConnectorOAuthVault(transactions, vault)
        val metadata = adapter.completeAndStore(
            "sample-provider",
            callback,
            request.state,
            { OAuthPkceTransactions.TokenResponse("first-access", "Bearer", "first-refresh", 3600L, scopes, 7200L) },
            { "verified-stable-subject" }
        )

        adapter.refreshAndStore(metadata.connectorId, metadata.accountId) { refreshToken ->
            assertEquals("first-refresh", refreshToken)
            OAuthPkceTransactions.TokenResponse(
                "rotated-access", "Bearer", "rotated-refresh", 1800L, scopes, 3600L
            )
        }

        val stored = vault.get(metadata.connectorId, metadata.accountId)!!
        assertEquals("rotated-access", stored.getString("access_token"))
        assertEquals("rotated-refresh", stored.getString("refresh_token"))
        assertTrue(stored.getLong("refresh_expires_at") > System.currentTimeMillis())
        assertEquals(metadata.accountId, stored.getString("provider_account_ref"))
        assertEquals(scopes, (0 until stored.getJSONArray("granted_scopes").length())
            .map { stored.getJSONArray("granted_scopes").getString(it) })
    }

    fun testRefreshScopeEscalationLeavesPreviousCredentialUntouched() {
        val scopes = listOf("profile.read")
        val transactions = OAuthPkceTransactions()
        val request = transactions.begin(
            "https://identity.example.test/authorize",
            OAuthAuthorizationSession.APP_REDIRECT_URI,
            "public-client",
            scopes,
            scopes
        )
        val callback = "${OAuthAuthorizationSession.APP_REDIRECT_URI}?code=synthetic-code&state=${request.state}"
        val adapter = ConnectorOAuthVault(transactions, vault)
        val metadata = adapter.completeAndStore(
            "sample-provider",
            callback,
            request.state,
            { OAuthPkceTransactions.TokenResponse("original-access", "Bearer", "original-refresh", 3600L, scopes) },
            { "verified-stable-subject" }
        )

        var rejected = false
        try {
            adapter.refreshAndStore(metadata.connectorId, metadata.accountId) {
                OAuthPkceTransactions.TokenResponse(
                    "escalated-access", "Bearer", "escalated-refresh", 1800L,
                    listOf("profile.read", "mail.write")
                )
            }
        } catch (_: IllegalArgumentException) {
            rejected = true
        }
        assertTrue("Refresh must not expand the previously granted scopes", rejected)
        assertEquals(
            "original-access",
            vault.get(metadata.connectorId, metadata.accountId)!!.getString("access_token")
        )
    }

    fun testRemoteRevocationMustBeConfirmedBeforeLocalCredentialDeletion() {
        val scopes = listOf("profile.read")
        val transactions = OAuthPkceTransactions()
        val request = transactions.begin(
            "https://identity.example.test/authorize",
            OAuthAuthorizationSession.APP_REDIRECT_URI,
            "public-client",
            scopes,
            scopes
        )
        val callback = "${OAuthAuthorizationSession.APP_REDIRECT_URI}?code=synthetic-code&state=${request.state}"
        val adapter = ConnectorOAuthVault(transactions, vault)
        val metadata = adapter.completeAndStore(
            "sample-provider",
            callback,
            request.state,
            { OAuthPkceTransactions.TokenResponse("revoke-access", "Bearer", "revoke-refresh", 3600L, scopes) },
            { "verified-subject" }
        )

        val refused = adapter.revokeWithProvider(metadata.connectorId, metadata.accountId) { access, refresh ->
            assertEquals("revoke-access", access)
            assertEquals("revoke-refresh", refresh)
            false
        }
        assertFalse(refused)
        assertNotNull(vault.get(metadata.connectorId, metadata.accountId))

        val confirmed = adapter.revokeWithProvider(metadata.connectorId, metadata.accountId) { access, refresh ->
            assertEquals("revoke-access", access)
            assertEquals("revoke-refresh", refresh)
            true
        }
        assertTrue(confirmed)
        assertNull(vault.get(metadata.connectorId, metadata.accountId))
    }

    fun testReadOnlyConnectorRuntimeUsesEncryptedVaultAndHidesRefreshToken() {
        val connectorId = "sample-provider"
        val accountId = "sample-provider:" + "b".repeat(32)
        vault.put(
            connectorId,
            accountId,
            JSONObject()
                .put("access_token", "runtime-access-token")
                .put("refresh_token", "runtime-refresh-token")
                .put("token_type", "Bearer")
                .put("provider_account_ref", accountId)
                .put("granted_scopes", org.json.JSONArray(listOf("profile.read")))
                .put("expires_at", System.currentTimeMillis() + 60_000L)
        )
        var adapterCalled = false
        val operation = ConnectorOperation(
            "profile.read", "Read profile", listOf("profile.read"), ConnectorAccess.READ_ONLY
        )
        val connector = object : ConnectorAdapter {
            override val connectorId = "sample-provider"
            override val displayName = "Sample Provider"
            override val operations = listOf(operation)
            override fun executeReadOnly(
                operationId: String,
                accountId: String,
                credential: JSONObject,
                parameters: JSONObject
            ): JSONObject {
                adapterCalled = true
                assertEquals("runtime-access-token", credential.getString("access_token"))
                assertFalse(credential.has("refresh_token"))
                return JSONObject().put("display_name", "Verified owner")
            }
        }
        val events = mutableListOf<ConnectorAuditEvent>()
        val runtime = ConnectorRuntime(
            listOf(connector), vault, ConnectorAuditSink { events.add(it) }
        )
        try {
            val result = runtime.execute(connectorId, accountId, "profile.read")
            assertTrue(adapterCalled)
            assertEquals("Verified owner", result.getString("display_name"))
            assertEquals(
                listOf(ConnectorAuditEvent.Status.STARTED, ConnectorAuditEvent.Status.SUCCEEDED),
                events.map { it.status }
            )
            assertEquals(64, events.first().accountRef.length)
        } finally {
            runtime.close()
        }
    }

}
