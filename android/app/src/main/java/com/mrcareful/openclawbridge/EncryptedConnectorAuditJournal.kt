package com.mrcareful.openclawbridge

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Bounded, encrypted, offline audit journal for connector execution events.
 *
 * Uses a dedicated Android Keystore AES-GCM key, separate from connector tokens
 * and bridge pairing. The journal stores only connector/operation IDs, status,
 * timestamps, duration, and a pseudonymous account reference. No parameters,
 * message bodies, access tokens, refresh tokens, or provider response data are stored.
 */
class EncryptedConnectorAuditJournal(
    context: Context,
    private val maxEvents: Int = DEFAULT_MAX_EVENTS
) : ConnectorAuditSink {
    private val preferences = context.applicationContext.getSharedPreferences(
        PREFERENCES_NAME, Context.MODE_PRIVATE
    )

    init {
        require(maxEvents in 100..MAX_EVENTS)
    }

    override fun record(event: ConnectorAuditEvent) {
        validate(event)
        synchronized(LOCK) {
            val events = readEvents()
            events.add(event)
            while (events.size > maxEvents) events.removeAt(0)
            writeEvents(events)
        }
    }

    fun list(): List<ConnectorAuditEvent> = synchronized(LOCK) {
        java.util.Collections.unmodifiableList(readEvents().toList())
    }

    /** Explicit local journal deletion; does not revoke any provider credential. */
    fun clear() = synchronized(LOCK) {
        check(preferences.edit().clear().commit()) { "Could not clear connector audit journal" }
        val store = keyStore()
        if (store.containsAlias(KEY_ALIAS)) store.deleteEntry(KEY_ALIAS)
    }

    private fun readEvents(): MutableList<ConnectorAuditEvent> {
        val envelopeText = preferences.getString(RECORD_KEY, null) ?: return mutableListOf()
        val key = getExistingKey()
            ?: throw IllegalStateException("Connector audit key is missing while encrypted records remain")
        try {
            val envelope = JSONObject(envelopeText)
            require(envelope.getInt("version") == FORMAT_VERSION)
            val iv = Base64.decode(envelope.getString("iv"), Base64.NO_WRAP)
            val ciphertext = Base64.decode(envelope.getString("ciphertext"), Base64.NO_WRAP)
            require(iv.size == GCM_IV_BYTES && ciphertext.size in 16..MAX_AUDIT_BYTES)
            try {
                val cipher = Cipher.getInstance(TRANSFORMATION)
                cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(GCM_TAG_BITS, iv))
                cipher.updateAAD(AAD)
                val plaintext = cipher.doFinal(ciphertext)
                try {
                    require(plaintext.size <= MAX_AUDIT_BYTES)
                    val array = JSONArray(String(plaintext, StandardCharsets.UTF_8))
                    require(array.length() <= maxEvents)
                    return (0 until array.length()).map { parseEvent(array.getJSONObject(it)) }.toMutableList()
                } finally {
                    plaintext.fill(0)
                }
            } finally {
                ciphertext.fill(0)
                iv.fill(0)
            }
        } catch (error: Exception) {
            throw SecurityException("Connector audit journal could not be authenticated or parsed", error)
        }
    }

    private fun writeEvents(events: List<ConnectorAuditEvent>) {
        val plaintext = JSONArray().apply {
            events.forEach { put(eventJson(it)) }
        }.toString().toByteArray(StandardCharsets.UTF_8)
        try {
            require(plaintext.size <= MAX_AUDIT_BYTES) { "Connector audit journal exceeded its size limit" }
            val key = getOrCreateKey()
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, key)
            cipher.updateAAD(AAD)
            val ciphertext = cipher.doFinal(plaintext)
            try {
                val envelope = JSONObject()
                    .put("version", FORMAT_VERSION)
                    .put("iv", Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
                    .put("ciphertext", Base64.encodeToString(ciphertext, Base64.NO_WRAP))
                check(
                    preferences.edit().putString(RECORD_KEY, envelope.toString()).commit()
                ) { "Could not persist connector audit journal" }
            } finally {
                ciphertext.fill(0)
            }
        } finally {
            plaintext.fill(0)
        }
    }

    private fun eventJson(event: ConnectorAuditEvent): JSONObject = JSONObject()
        .put("connector_id", event.connectorId)
        .put("account_ref", event.accountRef)
        .put("operation_id", event.operationId)
        .put("status", event.status.name)
        .put("occurred_at_ms", event.occurredAtMillis)
        .apply { event.durationMillis?.let { put("duration_ms", it) } }

    private fun parseEvent(value: JSONObject): ConnectorAuditEvent {
        val duration = if (value.has("duration_ms") && !value.isNull("duration_ms")) {
            value.getLong("duration_ms")
        } else null
        val event = ConnectorAuditEvent(
            connectorId = value.getString("connector_id"),
            accountRef = value.getString("account_ref"),
            operationId = value.getString("operation_id"),
            status = ConnectorAuditEvent.Status.valueOf(value.getString("status")),
            occurredAtMillis = value.getLong("occurred_at_ms"),
            durationMillis = duration
        )
        validate(event)
        return event
    }

    private fun validate(event: ConnectorAuditEvent) {
        require(event.connectorId.matches(Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")))
        require(event.accountRef.matches(Regex("^[a-f0-9]{64}$")))
        require(event.operationId.matches(Regex("^[a-z][a-z0-9_.-]{0,63}$")))
        require(event.occurredAtMillis > 0L)
        require(event.durationMillis == null || event.durationMillis >= 0L)
    }

    private fun getExistingKey(): SecretKey? {
        val store = keyStore()
        if (!store.containsAlias(KEY_ALIAS)) return null
        return store.getKey(KEY_ALIAS, null) as? SecretKey
            ?: throw IllegalStateException("Connector audit encryption key is unavailable")
    }

    private fun getOrCreateKey(): SecretKey {
        getExistingKey()?.let { return it }
        check(!preferences.contains(RECORD_KEY)) {
            "Refusing to replace a missing connector audit key while records remain"
        }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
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

    private fun keyStore(): KeyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }

    companion object {
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val KEY_ALIAS = "openclaw-connector-audit-v1"
        private const val PREFERENCES_NAME = "openclaw_connector_audit_v1"
        private const val RECORD_KEY = "encrypted_events"
        private const val FORMAT_VERSION = 1
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val GCM_TAG_BITS = 128
        private const val GCM_IV_BYTES = 12
        private const val MAX_AUDIT_BYTES = 1024 * 1024
        private const val DEFAULT_MAX_EVENTS = 1_000
        private const val MAX_EVENTS = 5_000
        private val AAD = "openclaw-connector-audit-v1".toByteArray(StandardCharsets.UTF_8)
        private val LOCK = Any()
    }
}
