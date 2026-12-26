package com.mrcareful.openclawbridge

import android.test.InstrumentationTestCase

class BridgeApiClientTest : InstrumentationTestCase() {
    fun testOfflineQueueIdempotencyKeysAreStrongUrlSafeTokens() {
        val client = BridgeApiClient(
            BridgeCredentialStore(instrumentation.targetContext)
        )
        val first = client.createQueueIdempotencyKey()
        val second = client.createQueueIdempotencyKey()

        assertEquals(43, first.length)
        assertTrue(first.matches(Regex("^[A-Za-z0-9_-]{43}$")))
        assertTrue(second.matches(Regex("^[A-Za-z0-9_-]{43}$")))
        assertFalse(first == second)
    }
}
