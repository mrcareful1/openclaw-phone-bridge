package com.mrcareful.openclawbridge

import android.content.Context
import android.test.InstrumentationTestCase
import android.util.Base64
import org.json.JSONObject
import java.security.KeyStore

class EncryptedConnectorAuditJournalTest : InstrumentationTestCase() {
    private lateinit var appContext: Context
    private lateinit var journal: EncryptedConnectorAuditJournal

    override fun setUp() {
        super.setUp()
        appContext = instrumentation.targetContext
        journal = EncryptedConnectorAuditJournal(appContext)
        journal.clear()
    }

    override fun tearDown() {
        journal.clear()
        super.tearDown()
    }

    private fun event(status: ConnectorAuditEvent.Status) = ConnectorAuditEvent(
        connectorId = "sample-provider",
        accountRef = "a".repeat(64),
        operationId = "profile.read",
        status = status,
        occurredAtMillis = System.currentTimeMillis(),
        durationMillis = 12L
    )

    fun testJournalPersistsEncryptedEventsWithoutPlaintextIdentifiers() {
        journal.record(event(ConnectorAuditEvent.Status.STARTED))
        journal.record(event(ConnectorAuditEvent.Status.SUCCEEDED))

        val records = journal.list()
        assertEquals(2, records.size)
        assertEquals(ConnectorAuditEvent.Status.STARTED, records[0].status)
        assertEquals(ConnectorAuditEvent.Status.SUCCEEDED, records[1].status)
        assertEquals(64, records[0].accountRef.length)

        val preferences = appContext.getSharedPreferences(
            "openclaw_connector_audit_v1", Context.MODE_PRIVATE
        )
        val persisted = preferences.all.values.joinToString()
        assertFalse(persisted.contains("sample-provider"))
        assertFalse(persisted.contains("profile.read"))
        assertFalse(persisted.contains("a".repeat(64)))

        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        assertTrue(keyStore.containsAlias("openclaw-connector-audit-v1"))
    }

    fun testTamperedAuditCiphertextIsRejected() {
        journal.record(event(ConnectorAuditEvent.Status.STARTED))
        val preferences = appContext.getSharedPreferences(
            "openclaw_connector_audit_v1", Context.MODE_PRIVATE
        )
        val envelope = JSONObject(preferences.getString("encrypted_events", null)!!)
        val ciphertext = envelope.getString("ciphertext")
        val replacement = if (ciphertext.first() == 'A') 'B' else 'A'
        envelope.put("ciphertext", replacement + ciphertext.drop(1))
        preferences.edit().putString("encrypted_events", envelope.toString()).commit()

        var rejected = false
        try {
            journal.list()
        } catch (_: SecurityException) {
            rejected = true
        }
        assertTrue("Tampered audit events must fail authenticated decryption", rejected)
    }

    fun testMissingAuditKeyIsNotSilentlyRecreatedWhileRecordsRemain() {
        journal.record(event(ConnectorAuditEvent.Status.STARTED))
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        keyStore.deleteEntry("openclaw-connector-audit-v1")

        var rejected = false
        try {
            journal.record(event(ConnectorAuditEvent.Status.SUCCEEDED))
        } catch (_: SecurityException) {
            rejected = true
        }
        assertTrue("Missing audit key must not orphan encrypted records", rejected)
        val refreshedStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        assertFalse(refreshedStore.containsAlias("openclaw-connector-audit-v1"))
    }
}
