package com.mrcareful.openclawbridge

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Stores one bridge device credential encrypted with an AES-256 key held by
 * Android Keystore. The credential is never written to preferences in clear.
 *
 * This adapter is deliberately independent of any JavaScript/WebView bridge.
 * Call it from a native Android layer and expose only the minimum operations
 * required by the device client.
 */
interface BridgeCredentialRepository {
    fun save(deviceId: String, credential: String)
    fun load(): StoredBridgeCredential?
    fun clear()
}

class BridgeCredentialStore(context: Context) : BridgeCredentialRepository {
    private val preferences = context.applicationContext.getSharedPreferences(
        PREFS_NAME, Context.MODE_PRIVATE
    )

    @Synchronized
    override fun save(deviceId: String, credential: String) {
        require(deviceId.isNotBlank() && deviceId.length <= 200) { "Invalid device ID" }
        require(CREDENTIAL_PATTERN.matches(credential)) { "Invalid bridge credential" }

        val plaintext = JSONObject()
            .put("deviceId", deviceId)
            .put("credential", credential)
            .toString()
            .toByteArray(Charsets.UTF_8)

        try {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
            val ciphertext = cipher.doFinal(plaintext)
            val iv = Base64.encodeToString(cipher.iv, Base64.NO_WRAP)
            val encrypted = Base64.encodeToString(ciphertext, Base64.NO_WRAP)

            check(preferences.edit()
                .putString(KEY_IV, iv)
                .putString(KEY_CIPHERTEXT, encrypted)
                .commit()) { "Could not persist encrypted bridge credential" }
        } finally {
            plaintext.fill(0)
        }
    }

    @Synchronized
    override fun load(): StoredBridgeCredential? {
        val ivText = preferences.getString(KEY_IV, null) ?: return null
        val ciphertextText = preferences.getString(KEY_CIPHERTEXT, null) ?: return null
        val iv = Base64.decode(ivText, Base64.NO_WRAP)
        val ciphertext = Base64.decode(ciphertextText, Base64.NO_WRAP)

        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, getExistingKey(), GCMParameterSpec(128, iv))
        val plaintext = cipher.doFinal(ciphertext)
        return try {
            val json = JSONObject(String(plaintext, Charsets.UTF_8))
            val deviceId = json.getString("deviceId")
            val credential = json.getString("credential")
            require(deviceId.isNotBlank() && CREDENTIAL_PATTERN.matches(credential))
            StoredBridgeCredential(deviceId, credential)
        } finally {
            plaintext.fill(0)
        }
    }

    @Synchronized
    override fun clear() {
        check(preferences.edit().remove(KEY_IV).remove(KEY_CIPHERTEXT).commit()) {
            "Could not clear encrypted bridge credential"
        }
        val keyStore = KeyStore.getInstance(ANDROID_KEY_STORE).apply { load(null) }
        keyStore.deleteEntry(KEY_ALIAS)
    }

    private fun getExistingKey(): SecretKey {
        val keyStore = KeyStore.getInstance(ANDROID_KEY_STORE).apply { load(null) }
        return keyStore.getKey(KEY_ALIAS, null) as? SecretKey
            ?: throw IllegalStateException("Bridge credential key is missing; pair this device again")
    }

    private fun getOrCreateKey(): SecretKey {
        val keyStore = KeyStore.getInstance(ANDROID_KEY_STORE).apply { load(null) }
        (keyStore.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }

        val generator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEY_STORE
        )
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

    companion object {
        private const val ANDROID_KEY_STORE = "AndroidKeyStore"
        private const val KEY_ALIAS = "openclaw-phone-bridge-credential-v1"
        private const val PREFS_NAME = "openclaw_bridge_secure_state"
        private const val KEY_IV = "credential_iv"
        private const val KEY_CIPHERTEXT = "credential_ciphertext"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private val CREDENTIAL_PATTERN = Regex("^[A-Za-z0-9_-]{43}$")
    }
}

data class StoredBridgeCredential(
    val deviceId: String,
    val credential: String
)
