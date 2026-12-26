package com.mrcareful.openclawbridge

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Native Android Keystore-backed vault for third-party connector credentials.
 *
 * This is deliberately separate from BridgeCredentialStore: bridge pairing
 * credentials and provider account tokens have different lifecycles and keys.
 * No credential value is written to preferences in plaintext.
 */
class ConnectorCredentialVault(
    context: Context,
    private val clock: () -> Long = { System.currentTimeMillis() }
) {
    private val preferences = context.applicationContext.getSharedPreferences(
        PREFS_NAME, Context.MODE_PRIVATE
    )

    data class Metadata(
        val connectorId: String,
        val accountId: String,
        val createdAt: Long,
        val updatedAt: Long
    )

    @Throws(Exception::class)
    fun put(connectorId: String, accountId: String, credential: JSONObject): Metadata =
        synchronized(LOCK) {
            validateId(connectorId, "connectorId")
            validateId(accountId, "accountId")
            val credentialCopy = JSONObject(credential.toString())
            val credentialBytes = credentialCopy.toString().toByteArray(Charsets.UTF_8)
            require(credentialBytes.isNotEmpty() && credentialBytes.size <= MAX_CREDENTIAL_BYTES) {
                "Credential payload exceeds the vault size limit"
            }
            val now = clock()
            require(now > 0L) { "Vault clock returned an invalid timestamp" }

            val storageKey = storageKey(connectorId, accountId)
            val previous = preferences.getString(storageKey, null)?.let {
                decryptRecord(it, connectorId, accountId)
            }
            val createdAt = previous?.optLong("createdAt")?.takeIf { it > 0L } ?: now
            val record = JSONObject()
                .put("version", VERSION)
                .put("connectorId", connectorId)
                .put("accountId", accountId)
                .put("createdAt", createdAt)
                .put("updatedAt", now)
                .put("credential", credentialCopy)

            val encrypted = encryptRecord(record, connectorId, accountId)
            check(preferences.edit().putString(storageKey, encrypted).commit()) {
                "Could not persist encrypted connector credential"
            }
            Metadata(connectorId, accountId, createdAt, now)
        }

    fun get(connectorId: String, accountId: String): JSONObject? = synchronized(LOCK) {
        validateId(connectorId, "connectorId")
        validateId(accountId, "accountId")
        val encrypted = preferences.getString(storageKey(connectorId, accountId), null)
            ?: return@synchronized null
        val record = decryptRecord(encrypted, connectorId, accountId)
        JSONObject(record.getJSONObject("credential").toString())
    }

    fun listMetadata(): List<Metadata> = synchronized(LOCK) {
        val keys = preferences.all.keys.filter { it.startsWith(RECORD_PREFIX) }.sorted()
        keys.map { key ->
            val encrypted = preferences.getString(key, null)
                ?: throw IllegalStateException("Connector vault record is missing")
            val record = decryptRecord(encrypted, expectedConnectorId = null, expectedAccountId = null)
            Metadata(
                connectorId = record.getString("connectorId"),
                accountId = record.getString("accountId"),
                createdAt = record.getLong("createdAt"),
                updatedAt = record.getLong("updatedAt")
            )
        }
    }

    fun revoke(connectorId: String, accountId: String): Boolean = synchronized(LOCK) {
        validateId(connectorId, "connectorId")
        validateId(accountId, "accountId")
        val key = storageKey(connectorId, accountId)
        if (!preferences.contains(key)) return@synchronized false
        check(preferences.edit().remove(key).commit()) {
            "Could not remove connector credential"
        }
        if (preferences.all.keys.none { it.startsWith(RECORD_PREFIX) }) {
            deleteKeyIfPresent()
        }
        true
    }

    /** Removes all connector records and the dedicated connector-vault key. */
    fun clearAll() = synchronized(LOCK) {
        val editor = preferences.edit()
        preferences.all.keys.filter { it.startsWith(RECORD_PREFIX) }.forEach(editor::remove)
        check(editor.commit()) { "Could not clear connector credential records" }
        deleteKeyIfPresent()
    }

    private fun encryptRecord(record: JSONObject, connectorId: String, accountId: String): String {
        val plaintext = record.toString().toByteArray(Charsets.UTF_8)
        require(plaintext.size <= MAX_CREDENTIAL_BYTES + MAX_RECORD_OVERHEAD) {
            "Credential record exceeds the vault size limit"
        }
        try {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
            cipher.updateAAD(associatedData(connectorId, accountId))
            val ciphertext = cipher.doFinal(plaintext)
            return JSONObject()
                .put("version", VERSION)
                .put("iv", Base64.encodeToString(cipher.iv, BASE64_FLAGS))
                .put("ciphertext", Base64.encodeToString(ciphertext, BASE64_FLAGS))
                .toString()
        } finally {
            plaintext.fill(0)
        }
    }

    private fun decryptRecord(
        encrypted: String,
        expectedConnectorId: String?,
        expectedAccountId: String?
    ): JSONObject {
        require(encrypted.length <= MAX_ENVELOPE_CHARS) { "Connector vault record is too large" }
        val envelope = JSONObject(encrypted)
        require(envelope.getInt("version") == VERSION) { "Unsupported connector vault record version" }
        val iv = Base64.decode(envelope.getString("iv"), BASE64_FLAGS)
        val ciphertext = Base64.decode(envelope.getString("ciphertext"), BASE64_FLAGS)
        require(iv.size == GCM_IV_BYTES && ciphertext.size in (GCM_TAG_BYTES + 1)..(MAX_CREDENTIAL_BYTES + MAX_RECORD_OVERHEAD)) {
            "Connector vault record is malformed"
        }

        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, getExistingKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
        if (expectedConnectorId != null && expectedAccountId != null) {
            cipher.updateAAD(associatedData(expectedConnectorId, expectedAccountId))
        } else {
            // The record's identifiers are authenticated by the AAD. Metadata
            // enumeration first decrypts using the identifiers stored in the
            // encrypted payload only after a bounded, unauthenticated header
            // read is available; use the dedicated envelope fields below.
            val connectorId = envelope.optString("connectorId")
            val accountId = envelope.optString("accountId")
            require(connectorId.isNotBlank() && accountId.isNotBlank()) {
                "Connector vault record is missing authenticated index fields"
            }
            cipher.updateAAD(associatedData(connectorId, accountId))
        }
        val plaintext = cipher.doFinal(ciphertext)
        return try {
            val record = JSONObject(String(plaintext, Charsets.UTF_8))
            require(record.getInt("version") == VERSION)
            if (expectedConnectorId != null) {
                require(record.getString("connectorId") == expectedConnectorId &&
                    record.getString("accountId") == expectedAccountId) {
                    "Connector vault record scope mismatch"
                }
            }
            record
        } finally {
            plaintext.fill(0)
        }
    }

    private fun getExistingKey(): SecretKey {
        val keyStore = KeyStore.getInstance(ANDROID_KEY_STORE).apply { load(null) }
        return keyStore.getKey(KEY_ALIAS, null) as? SecretKey
            ?: throw IllegalStateException("Connector vault key is missing; records cannot be decrypted")
    }

    private fun getOrCreateKey(): SecretKey {
        val keyStore = KeyStore.getInstance(ANDROID_KEY_STORE).apply { load(null) }
        (keyStore.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        check(preferences.all.keys.none { it.startsWith(RECORD_PREFIX) }) {
            "Connector vault key is missing while encrypted records remain; refusing to replace it"
        }

        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEY_STORE)
        generator.init(
            KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setKeySize(256)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build()
        )
        return generator.generateKey()
    }

    private fun deleteKeyIfPresent() {
        val keyStore = KeyStore.getInstance(ANDROID_KEY_STORE).apply { load(null) }
        if (keyStore.containsAlias(KEY_ALIAS)) keyStore.deleteEntry(KEY_ALIAS)
    }

    private fun associatedData(connectorId: String, accountId: String): ByteArray =
        "$AAD_VERSION:$connectorId:$accountId".toByteArray(Charsets.UTF_8)

    private fun storageKey(connectorId: String, accountId: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest("$connectorId\u0000$accountId".toByteArray(Charsets.UTF_8))
        return RECORD_PREFIX + digest.joinToString("") { "%02x".format(it) }
    }

    private fun validateId(value: String, label: String) {
        require(value.length in 1..128 &&
            ID_PATTERN.matches(value)) { "Invalid $label" }
    }

    companion object {
        private val LOCK = Any()
        private const val ANDROID_KEY_STORE = "AndroidKeyStore"
        private const val KEY_ALIAS = "openclaw-connector-vault-master-v1"
        private const val PREFS_NAME = "openclaw_connector_vault_v1"
        private const val RECORD_PREFIX = "record_"
        private const val VERSION = 1
        private const val AAD_VERSION = "openclaw-connector-vault-v1"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val GCM_IV_BYTES = 12
        private const val GCM_TAG_BITS = 128
        private const val GCM_TAG_BYTES = 16
        private const val MAX_CREDENTIAL_BYTES = 256 * 1024
        private const val MAX_RECORD_OVERHEAD = 2048
        private const val MAX_ENVELOPE_CHARS = 400 * 1024
        private const val BASE64_FLAGS = Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING
        private val ID_PATTERN = Regex("^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,127}$")
    }
}
