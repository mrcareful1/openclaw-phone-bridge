package com.mrcareful.openclawbridge

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ConnectorRuntimeTest {
    private val connectorId = "sample-provider"
    private val accountId = "sample-provider:" + "a".repeat(32)

    private fun credential(
        scopes: List<String> = listOf("profile.read"),
        expiresAt: Long = 2_000_000L,
        refreshExpiresAt: Long? = null
    ) = JSONObject()
        .put("access_token", "synthetic-access")
        .put("refresh_token", "synthetic-refresh")
        .put("token_type", "Bearer")
        .put("provider_account_ref", accountId)
        .put("granted_scopes", org.json.JSONArray(scopes))
        .put("expires_at", expiresAt)
        .apply { refreshExpiresAt?.let { put("refresh_expires_at", it) } }

    private class FakeAdapter(
        override val operations: List<ConnectorOperation>,
        private val action: (String, String, JSONObject, JSONObject) -> JSONObject
    ) : ConnectorAdapter {
        override val connectorId = "sample-provider"
        override val displayName = "Sample Provider"
        override fun executeReadOnly(
            operationId: String,
            accountId: String,
            credential: JSONObject,
            parameters: JSONObject
        ) = action(operationId, accountId, credential, parameters)
    }

    private fun operation(
        access: ConnectorAccess = ConnectorAccess.READ_ONLY,
        scopes: List<String> = listOf("profile.read"),
        maxCalls: Int = 30,
        timeout: Int = 10_000,
        maxResultBytes: Int = 64 * 1024
    ) = ConnectorOperation(
        "profile.read", "Read the signed-in profile", scopes,
        access, maxCalls, timeout, maxResultBytes
    )

    @Test fun executesReadOnlyOperationWithOnlyAccessTokenAndWritesSafeAuditEvents() {
        val events = mutableListOf<ConnectorAuditEvent>()
        val adapter = FakeAdapter(listOf(operation())) { _, id, token, params ->
            assertEquals(accountId, id)
            assertEquals("synthetic-access", token.getString("access_token"))
            assertFalse(token.has("refresh_token"))
            assertEquals("Bearer", token.getString("token_type"))
            assertEquals("owner", params.getString("subject"))
            JSONObject().put("display_name", "Owner").put("followers", 3)
        }
        val runtime = ConnectorRuntime(
            listOf(adapter),
            { _, _ -> credential(refreshExpiresAt = 900_000L) },
            ConnectorAuditSink { events.add(it) },
            clock = { 1_000_000L },
            monotonicNanos = { 1L }
        )
        try {
            val result = runtime.execute(
                connectorId, accountId, "profile.read",
                JSONObject().put("subject", "owner")
            )
            assertEquals("Owner", result.getString("display_name"))
            assertEquals(
                listOf(ConnectorAuditEvent.Status.STARTED, ConnectorAuditEvent.Status.SUCCEEDED),
                events.map { it.status }
            )
            assertTrue(events.all {
                it.connectorId == connectorId && it.accountRef.length == 64 && it.accountRef != accountId &&
                    it.operationId == "profile.read"
            })
        } finally {
            runtime.close()
        }
    }

    @Test fun deniesWriteOperationsBeforeCallingTheAdapter() {
        val events = mutableListOf<ConnectorAuditEvent>()
        var called = false
        val runtime = ConnectorRuntime(
            listOf(FakeAdapter(listOf(operation(access = ConnectorAccess.WRITE))) { _, _, _, _ ->
                called = true
                JSONObject()
            }),
            { _, _ -> credential() },
            ConnectorAuditSink { events.add(it) },
            clock = { 1_000_000L }
        )
        try {
            try {
                runtime.execute(connectorId, accountId, "profile.read")
                fail("Write operation must be denied")
            } catch (_: SecurityException) {}
            assertFalse(called)
            assertEquals(ConnectorAuditEvent.Status.DENIED, events.single().status)
        } finally {
            runtime.close()
        }
    }

    @Test fun requiresStoredAccountCredentialsAndEveryRequiredScope() {
        val events = mutableListOf<ConnectorAuditEvent>()
        var stored: JSONObject? = null
        val runtime = ConnectorRuntime(
            listOf(FakeAdapter(listOf(operation(scopes = listOf("mail.read")))) { _, _, _, _ -> JSONObject() }),
            { _, _ -> stored },
            ConnectorAuditSink { events.add(it) },
            clock = { 1_000_000L }
        )
        try {
            try {
                runtime.execute(connectorId, accountId, "profile.read")
                fail("Missing account credential must be denied")
            } catch (_: SecurityException) {}
            stored = credential()
            try {
                runtime.execute(connectorId, accountId, "profile.read")
                fail("Missing required scope must be denied")
            } catch (_: SecurityException) {}
            assertEquals(2, events.count { it.status == ConnectorAuditEvent.Status.DENIED })
        } finally {
            runtime.close()
        }
    }

    @Test fun rejectsExpiredAccessTokensButDoesNotBlockOnExpiredRefreshTokens() {
        var calls = 0
        val events = mutableListOf<ConnectorAuditEvent>()
        val runtime = ConnectorRuntime(
            listOf(FakeAdapter(listOf(operation())) { _, _, _, _ ->
                calls++
                JSONObject().put("ok", true)
            }),
            { _, _ -> credential(expiresAt = 2_000_000L, refreshExpiresAt = 900_000L) },
            ConnectorAuditSink { events.add(it) },
            clock = { 1_000_000L }
        )
        try {
            assertTrue(runtime.execute(connectorId, accountId, "profile.read").getBoolean("ok"))
            assertEquals(1, calls)
        } finally {
            runtime.close()
        }

        val expired = ConnectorRuntime(
            listOf(FakeAdapter(listOf(operation())) { _, _, _, _ -> calls++; JSONObject() }),
            { _, _ -> credential(expiresAt = 1_000_000L) },
            ConnectorAuditSink { events.add(it) },
            clock = { 1_000_000L }
        )
        try {
            try {
                expired.execute(connectorId, accountId, "profile.read")
                fail("Expired access token must be denied")
            } catch (_: SecurityException) {}
            assertEquals(1, calls)
        } finally {
            expired.close()
        }
    }

    @Test fun rejectsConnectorResultsContainingCredentialFields() {
        val events = mutableListOf<ConnectorAuditEvent>()
        val runtime = ConnectorRuntime(
            listOf(FakeAdapter(listOf(operation())) { _, _, _, _ ->
                JSONObject().put("profile", JSONObject().put("access_token", "leak"))
            }),
            { _, _ -> credential() },
            ConnectorAuditSink { events.add(it) },
            clock = { 1_000_000L }
        )
        try {
            try {
                runtime.execute(connectorId, accountId, "profile.read")
                fail("Credential fields must never leave a connector")
            } catch (_: ConnectorExecutionException) {}
            assertEquals(ConnectorAuditEvent.Status.FAILED, events.last().status)
        } finally {
            runtime.close()
        }
    }

    @Test fun enforcesPerAccountRateLimits() {
        val events = mutableListOf<ConnectorAuditEvent>()
        val runtime = ConnectorRuntime(
            listOf(FakeAdapter(listOf(operation(maxCalls = 1))) { _, _, _, _ -> JSONObject().put("ok", true) }),
            { _, _ -> credential() },
            ConnectorAuditSink { events.add(it) },
            clock = { 1_000_000L },
            monotonicNanos = { 10L }
        )
        try {
            runtime.execute(connectorId, accountId, "profile.read")
            try {
                runtime.execute(connectorId, accountId, "profile.read")
                fail("Second call in the same window must be rate limited")
            } catch (_: ConnectorExecutionException) {}
            assertEquals(ConnectorAuditEvent.Status.DENIED, events.last().status)
        } finally {
            runtime.close()
        }
    }

    @Test fun cancelsTimedOutConnectorAndAuditsTimeout() {
        val events = mutableListOf<ConnectorAuditEvent>()
        val runtime = ConnectorRuntime(
            listOf(FakeAdapter(listOf(operation(timeout = 100))) { _, _, _, _ ->
                Thread.sleep(2_000)
                JSONObject()
            }),
            { _, _ -> credential() },
            ConnectorAuditSink { events.add(it) },
            clock = { 1_000_000L }
        )
        try {
            try {
                runtime.execute(connectorId, accountId, "profile.read")
                fail("Slow connector must time out")
            } catch (_: ConnectorExecutionException) {}
            assertEquals(ConnectorAuditEvent.Status.TIMED_OUT, events.last().status)
        } finally {
            runtime.close()
        }
    }

    @Test fun boundsInputAndOutputAndRejectsUnknownOperations() {
        val events = mutableListOf<ConnectorAuditEvent>()
        val runtime = ConnectorRuntime(
            listOf(FakeAdapter(listOf(operation(maxResultBytes = 1_024))) { _, _, _, _ ->
                JSONObject().put("data", "x".repeat(2_000))
            }),
            { _, _ -> credential() },
            ConnectorAuditSink { events.add(it) },
            clock = { 1_000_000L }
        )
        try {
            try {
                runtime.execute(connectorId, accountId, "missing")
                fail("Unknown operation must be rejected")
            } catch (_: ConnectorExecutionException) {}
            try {
                runtime.execute(
                    connectorId, accountId, "profile.read",
                    JSONObject().put("data", "x".repeat(17 * 1024))
                )
                fail("Oversized parameters must be rejected")
            } catch (_: IllegalArgumentException) {}
            try {
                runtime.execute(connectorId, accountId, "profile.read")
                fail("Oversized results must be rejected")
            } catch (_: ConnectorExecutionException) {}
            assertEquals(ConnectorAuditEvent.Status.FAILED, events.last().status)
        } finally {
            runtime.close()
        }
    }
    @Test fun rejectsRawOrUnhashedAccountIdentifiersBeforeVaultLookup() {
        var lookedUp = false
        val runtime = ConnectorRuntime(
            listOf(FakeAdapter(listOf(operation())) { _, _, _, _ -> JSONObject() }),
            { _, _ -> lookedUp = true; credential() },
            ConnectorAuditSink { },
            clock = { 1_000_000L }
        )
        try {
            try {
                runtime.execute(connectorId, "owner@example.com", "profile.read")
                fail("Raw personal identifiers must not be used as connector account IDs")
            } catch (_: IllegalArgumentException) {}
            assertFalse(lookedUp)
        } finally {
            runtime.close()
        }
    }

    @Test fun rejectsCredentialWhoseStoredAccountBindingDoesNotMatchVaultKey() {
        var called = false
        val mismatched = credential().put("provider_account_ref", "sample-provider:" + "b".repeat(32))
        val runtime = ConnectorRuntime(
            listOf(FakeAdapter(listOf(operation())) { _, _, _, _ ->
                called = true
                JSONObject()
            }),
            { _, _ -> mismatched },
            ConnectorAuditSink { },
            clock = { 1_000_000L }
        )
        try {
            try {
                runtime.execute(connectorId, accountId, "profile.read")
                fail("Mismatched account binding must be rejected")
            } catch (_: SecurityException) {}
            assertFalse(called)
        } finally {
            runtime.close()
        }
    }

}
