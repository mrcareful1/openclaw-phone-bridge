package com.mrcareful.openclawbridge

import org.json.JSONArray
import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.util.ArrayDeque
import java.util.concurrent.ArrayBlockingQueue
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.ThreadFactory
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

enum class ConnectorAccess { READ_ONLY, WRITE }

data class ConnectorOperation(
    val operationId: String,
    val description: String,
    val requiredScopes: List<String>,
    val access: ConnectorAccess,
    val maxCallsPerMinute: Int = 30,
    val timeoutMillis: Int = 10_000,
    val maxResultBytes: Int = 64 * 1024
)

/**
 * Trusted, app-shipped connector implementation.
 *
 * Runtime passes only the account's access token, token type and granted scopes.
 * Refresh tokens and other credential fields are never exposed to connector code.
 * Implementations must use official provider APIs and keep every operation read-only.
 */
interface ConnectorAdapter {
    val connectorId: String
    val displayName: String
    val operations: List<ConnectorOperation>

    fun executeReadOnly(
        operationId: String,
        accountId: String,
        credential: JSONObject,
        parameters: JSONObject
    ): JSONObject
}

data class ConnectorAuditEvent(
    val connectorId: String,
    val accountRef: String,
    val operationId: String,
    val status: Status,
    val occurredAtMillis: Long,
    val durationMillis: Long? = null
) {
    enum class Status { STARTED, SUCCEEDED, FAILED, TIMED_OUT, DENIED }
}

fun interface ConnectorAuditSink {
    /** Must not record parameters, message bodies, access tokens, or refresh tokens. */
    fun record(event: ConnectorAuditEvent)
}

class ConnectorExecutionException(message: String) : Exception(message)

/**
 * Least-privilege runtime for registered connectors.
 *
 * Only explicitly registered READ_ONLY operations can run. The runtime checks
 * account-specific vault credentials, expiry, granted scopes, input/output bounds,
 * per-account rate limits, execution timeouts, and audit recording before returning
 * any result. Connector adapters are trusted code, not arbitrary downloaded plugins.
 */
class ConnectorRuntime(
    adapters: Collection<ConnectorAdapter>,
    private val credentialLookup: (String, String) -> JSONObject?,
    private val auditSink: ConnectorAuditSink,
    private val executor: ExecutorService = createDefaultExecutor(),
    private val clock: () -> Long = { System.currentTimeMillis() },
    private val monotonicNanos: () -> Long = { System.nanoTime() }
) : AutoCloseable {
    private data class Registered(
        val connectorId: String,
        val displayName: String,
        val adapter: ConnectorAdapter,
        val operations: Map<String, ConnectorOperation>
    )

    private val connectors: Map<String, Registered>
    private val rateWindows = ConcurrentHashMap<String, ArrayDeque<Long>>()

    data class Summary(
        val connectorId: String,
        val displayName: String,
        val operations: List<ConnectorOperation>
    )

    constructor(
        adapters: Collection<ConnectorAdapter>,
        vault: ConnectorCredentialVault,
        auditSink: ConnectorAuditSink
    ) : this(adapters, vault::get, auditSink)

    init {
        require(adapters.size <= MAX_CONNECTORS) { "Too many connectors are registered" }
        val entries = adapters.map { adapter ->
            require(adapter.connectorId.matches(Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"))) {
                "Connector identifier is invalid"
            }
            require(adapter.displayName.isNotBlank() && adapter.displayName.length <= 80) {
                "Connector display name is invalid"
            }
            require(adapter.operations.isNotEmpty() && adapter.operations.size <= MAX_OPERATIONS) {
                "Connector must register a bounded operation list"
            }
            val operations = adapter.operations.map { operation ->
                require(operation.operationId.matches(Regex("^[a-z][a-z0-9_.-]{0,63}$"))) {
                    "Connector operation identifier is invalid"
                }
                require(operation.description.isNotBlank() && operation.description.length <= 160)
                require(operation.requiredScopes.distinct().size == operation.requiredScopes.size &&
                    operation.requiredScopes.size <= MAX_SCOPES &&
                    operation.requiredScopes.all(::validScope)) {
                    "Connector operation scopes are invalid"
                }
                require(operation.maxCallsPerMinute in 1..MAX_CALLS_PER_MINUTE)
                require(operation.timeoutMillis in 100..MAX_TIMEOUT_MILLIS)
                require(operation.maxResultBytes in 1_024..MAX_RESULT_BYTES)
                operation.operationId to operation.copy(
                    requiredScopes = Collections.unmodifiableList(ArrayList(operation.requiredScopes))
                )
            }
            require(operations.map { it.first }.distinct().size == operations.size) {
                "Connector operation identifiers must be unique"
            }
            adapter.connectorId to Registered(
                adapter.connectorId,
                adapter.displayName,
                adapter,
                Collections.unmodifiableMap(operations.toMap())
            )
        }
        require(entries.map { it.first }.distinct().size == entries.size) {
            "Connector identifiers must be unique"
        }
        connectors = Collections.unmodifiableMap(entries.toMap())
    }

    fun list(): List<Summary> = connectors.values
        .sortedBy { it.displayName.lowercase() }
        .map { registered ->
            Summary(
                registered.connectorId,
                registered.displayName,
                Collections.unmodifiableList(registered.operations.values.toList())
            )
        }

    fun execute(
        connectorId: String,
        accountId: String,
        operationId: String,
        parameters: JSONObject = JSONObject()
    ): JSONObject {
        val registered = connectors[connectorId]
            ?: throw ConnectorExecutionException("Connector is not installed")
        val operation = registered.operations[operationId]
            ?: throw ConnectorExecutionException("Connector operation is not installed")
        if (operation.access != ConnectorAccess.READ_ONLY) {
            auditSink.record(ConnectorAuditEvent(
                connectorId, auditAccountRef(accountId), operationId,
                ConnectorAuditEvent.Status.DENIED, clock()
            ))
            throw SecurityException("Write-capable connector operations are disabled")
        }
        require(accountId.matches(Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,63}:[a-f0-9]{32}$"))) {
            "Connector account identifier is invalid"
        }
        val parameterText = parameters.toString()
        require(parameterText.length <= MAX_PARAMETER_BYTES) {
            "Connector input exceeded the size limit"
        }
        val parameterBytes = parameterText.toByteArray(StandardCharsets.UTF_8)
        try {
            require(parameterBytes.size <= MAX_PARAMETER_BYTES) {
                "Connector input exceeded the size limit"
            }
        } finally {
            parameterBytes.fill(0)
        }

        val stored = credentialLookup(connectorId, accountId)
            ?: deny(connectorId, accountId, operationId, "No credential is stored for this connector account")
        if (stored.optString("provider_account_ref") != accountId) {
            deny(connectorId, accountId, operationId, "Stored credential account binding does not match")
        }
        val accessToken = stored.optString("access_token")
            .takeIf {
                it.length in 1..MAX_TOKEN_LENGTH &&
                    it.matches(Regex("^[A-Za-z0-9._~+/-]+=*$"))
            }
            ?: deny(connectorId, accountId, operationId, "Connector access token is missing")
        if (!stored.optString("token_type").equals("Bearer", true)) {
            deny(connectorId, accountId, operationId, "Unsupported connector token type")
        }
        val now = clock()
        val accessExpiry = stored.optLong("expires_at", 0L).takeIf { it > 0L }
        if (accessExpiry != null && accessExpiry <= now) {
            deny(connectorId, accountId, operationId, "Connector access token expired; reauthorization is required")
        }
        val scopeArray = stored.optJSONArray("granted_scopes")
            ?: deny(connectorId, accountId, operationId, "Connector granted scopes are missing")
        val grantedScopes = (0 until scopeArray.length()).map { scopeArray.getString(it) }.toSet()
        if (!operation.requiredScopes.all { it in grantedScopes }) {
            deny(connectorId, accountId, operationId, "Connector account has not granted the required scopes")
        }

        val rateKey = "$connectorId:$accountId:$operationId"
        try {
            consumeRateLimit(rateKey, operation.maxCallsPerMinute)
        } catch (_: ConnectorExecutionException) {
            auditSink.record(ConnectorAuditEvent(
                connectorId, auditAccountRef(accountId), operationId,
                ConnectorAuditEvent.Status.DENIED, clock()
            ))
            throw ConnectorExecutionException("Connector rate limit reached")
        }
        val startedAt = clock()
        auditSink.record(
            ConnectorAuditEvent(
                connectorId, auditAccountRef(accountId), operationId,
                ConnectorAuditEvent.Status.STARTED, startedAt
            )
        )

        val safeCredential = JSONObject()
            .put("access_token", accessToken)
            .put("token_type", "Bearer")
            .put("granted_scopes", JSONArray(grantedScopes))
        val safeParameters = JSONObject(parameters.toString())
        val future = try {
            executor.submit<JSONObject> {
                registered.adapter.executeReadOnly(
                    operationId, accountId, safeCredential, safeParameters
                )
            }
        } catch (_: Exception) {
            auditSink.record(ConnectorAuditEvent(
                connectorId, auditAccountRef(accountId), operationId,
                ConnectorAuditEvent.Status.FAILED, clock(),
                (clock() - startedAt).coerceAtLeast(0L)
            ))
            throw ConnectorExecutionException("Connector executor is unavailable")
        }

        val result = try {
            future.get(operation.timeoutMillis.toLong(), TimeUnit.MILLISECONDS)
        } catch (_: InterruptedException) {
            future.cancel(true)
            Thread.currentThread().interrupt()
            auditSink.record(
                ConnectorAuditEvent(
                    connectorId, auditAccountRef(accountId), operationId,
                    ConnectorAuditEvent.Status.FAILED, clock(),
                    (clock() - startedAt).coerceAtLeast(0L)
                )
            )
            throw ConnectorExecutionException("Connector operation was interrupted")
        } catch (_: TimeoutException) {
            future.cancel(true)
            auditSink.record(
                ConnectorAuditEvent(
                    connectorId, auditAccountRef(accountId), operationId,
                    ConnectorAuditEvent.Status.TIMED_OUT, clock(),
                    (clock() - startedAt).coerceAtLeast(0L)
                )
            )
            throw ConnectorExecutionException("Connector operation timed out")
        } catch (_: Exception) {
            future.cancel(true)
            auditSink.record(
                ConnectorAuditEvent(
                    connectorId, auditAccountRef(accountId), operationId,
                    ConnectorAuditEvent.Status.FAILED, clock(),
                    (clock() - startedAt).coerceAtLeast(0L)
                )
            )
            throw ConnectorExecutionException("Connector operation failed")
        }

        try {
            val resultText = result.toString()
            require(resultText.length <= operation.maxResultBytes) {
                "Connector result exceeded the size limit"
            }
            val resultBytes = resultText.toByteArray(StandardCharsets.UTF_8)
            try {
                require(resultBytes.size <= operation.maxResultBytes) {
                    "Connector result exceeded the size limit"
                }
            } finally {
                resultBytes.fill(0)
            }
            rejectCredentialFields(result)
        } catch (_: Exception) {
            auditSink.record(ConnectorAuditEvent(
                connectorId, auditAccountRef(accountId), operationId,
                ConnectorAuditEvent.Status.FAILED, clock(),
                (clock() - startedAt).coerceAtLeast(0L)
            ))
            throw ConnectorExecutionException("Connector result was rejected")
        }
        auditSink.record(
            ConnectorAuditEvent(
                connectorId, auditAccountRef(accountId), operationId,
                ConnectorAuditEvent.Status.SUCCEEDED, clock(),
                (clock() - startedAt).coerceAtLeast(0L)
            )
        )
        return JSONObject(result.toString())
    }

    private fun auditAccountRef(accountId: String): String =
        MessageDigest.getInstance("SHA-256")
            .digest(accountId.toByteArray(StandardCharsets.UTF_8))
            .joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }

    private fun deny(
        connectorId: String,
        accountId: String,
        operationId: String,
        message: String
    ): Nothing {
        auditSink.record(ConnectorAuditEvent(
            connectorId, auditAccountRef(accountId), operationId,
            ConnectorAuditEvent.Status.DENIED, clock()
        ))
        throw SecurityException(message)
    }

    private fun consumeRateLimit(key: String, maximum: Int) {
        if (!rateWindows.containsKey(key) && rateWindows.size >= MAX_RATE_BUCKETS) {
            throw ConnectorExecutionException("Connector rate limiter is at capacity")
        }
        val window = rateWindows.computeIfAbsent(key) { ArrayDeque() }
        synchronized(window) {
            val now = monotonicNanos()
            while (window.isNotEmpty() && now - window.first() >= RATE_WINDOW_NANOS) {
                window.removeFirst()
            }
            if (window.size >= maximum) {
                throw ConnectorExecutionException("Connector rate limit reached")
            }
            window.addLast(now)
        }
    }

    private fun rejectCredentialFields(value: Any?) {
        when (value) {
            is JSONObject -> {
                val keys = value.keys()
                while (keys.hasNext()) {
                    val key = keys.next()
                    require(key.lowercase() !in FORBIDDEN_OUTPUT_KEYS) {
                        "Connector result contained a credential field"
                    }
                    rejectCredentialFields(value.opt(key))
                }
            }
            is JSONArray -> for (index in 0 until value.length()) {
                rejectCredentialFields(value.opt(index))
            }
        }
    }

    override fun close() {
        executor.shutdownNow()
    }

    companion object {
        private const val MAX_CONCURRENT_OPERATIONS = 4
        private const val MAX_QUEUED_OPERATIONS = 16
        private const val MAX_CONNECTORS = 64
        private const val MAX_OPERATIONS = 64
        private const val MAX_SCOPES = 100
        private const val MAX_RATE_BUCKETS = 4_096
        private const val MAX_CALLS_PER_MINUTE = 120
        private const val MAX_TIMEOUT_MILLIS = 30_000
        private const val MAX_RESULT_BYTES = 256 * 1024
        private const val MAX_PARAMETER_BYTES = 16 * 1024
        private const val MAX_TOKEN_LENGTH = 16_384
        private const val RATE_WINDOW_NANOS = 60_000_000_000L
        private fun createDefaultExecutor(): ExecutorService {
            val factory = ThreadFactory { runnable ->
                Thread(runnable, "connector-runtime").apply { isDaemon = true }
            }
            return ThreadPoolExecutor(
                MAX_CONCURRENT_OPERATIONS,
                MAX_CONCURRENT_OPERATIONS,
                0L,
                TimeUnit.MILLISECONDS,
                ArrayBlockingQueue(MAX_QUEUED_OPERATIONS),
                factory,
                ThreadPoolExecutor.AbortPolicy()
            )
        }

        private val FORBIDDEN_OUTPUT_KEYS = setOf(
            "access_token", "refresh_token", "id_token", "token",
            "client_secret", "client_assertion", "password", "authorization",
            "code_verifier", "device_code", "private_key", "api_key", "secret"
        )

        private fun validScope(value: String): Boolean =
            value.isNotEmpty() && value.all { it.code in 0x21..0x7e && it != '"' && it.code != 92 }
    }
}
