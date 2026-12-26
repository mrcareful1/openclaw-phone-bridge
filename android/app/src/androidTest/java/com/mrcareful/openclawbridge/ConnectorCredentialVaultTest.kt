package com.mrcareful.openclawbridge

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.security.KeyStore

@RunWith(AndroidJUnit4::class)
class ConnectorCredentialVaultTest {
    private val context: Context
        get() = InstrumentationRegistry.getInstrumentation().targetContext
    private val vault = ConnectorCredentialVault(context)

    @After
    fun cleanUp() {
        vault.clearAll()
    }

    @Test
    fun encryptsCredentialsAtRestAndScopesRetrievalByConnectorAndAccount() {
        val credential = JSONObject()
            .put("access_token", "synthetic-access-secret")
            .put("refresh_token", "synthetic-refresh-secret")
        vault.put("gmail", "owner-primary", credential)

        assertEquals(credential.toString(), vault.get("gmail", "owner-primary").toString())
        assertNull(vault.get("gmail", "different-account"))

        val preferences = context.getSharedPreferences("openclaw_connector_vault_v1", Context.MODE_PRIVATE)
        val storedValues = preferences.all.values.joinToString()
        assertFalse(storedValues.contains("synthetic-access-secret"))
        assertFalse(storedValues.contains("synthetic-refresh-secret"))
    }

    @Test
    fun keepsConnectorAccountsIndependentAndListsMetadataOnly() {
        vault.put("gmail", "account-a", JSONObject().put("token", "secret-a"))
        vault.put("calendar", "account-a", JSONObject().put("token", "secret-b"))
        vault.put("gmail", "account-b", JSONObject().put("token", "secret-c"))

        val metadata = vault.listMetadata()
        assertEquals(3, metadata.size)
        assertTrue(metadata.any { it.connectorId == "gmail" && it.accountId == "account-a" })
        assertTrue(metadata.all { it.createdAt > 0L && it.updatedAt >= it.createdAt })
        assertFalse(metadata.toString().contains("secret-"))
    }

    @Test
    fun updatesOneAccountWithoutChangingItsCreationTime() {
        var now = 1000L
        val timedVault = ConnectorCredentialVault(context) { now }
        timedVault.clearAll()
        val first = timedVault.put("drive", "owner", JSONObject().put("token", "old"))
        now = 2000L
        val second = timedVault.put("drive", "owner", JSONObject().put("token", "new"))

        assertEquals(first.createdAt, second.createdAt)
        assertEquals(2000L, second.updatedAt)
        assertEquals("new", timedVault.get("drive", "owner")!!.getString("token"))
        timedVault.clearAll()
    }

    @Test
    fun revokesOnlyTheSelectedAccountAndDeletesKeyAfterLastRecord() {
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

    @Test
    fun detectsCiphertextTamperingAndDoesNotReturnCorruptedData() {
        vault.put("contacts", "owner", JSONObject().put("token", "tamper-test"))
        val preferences = context.getSharedPreferences("openclaw_connector_vault_v1", Context.MODE_PRIVATE)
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

    @Test
    fun rejectsInvalidIdentifiersAndOversizedPayloads() {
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

    @Test
    fun refusesToReplaceAMissingKeyWhileEncryptedRecordsRemain() {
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
}
