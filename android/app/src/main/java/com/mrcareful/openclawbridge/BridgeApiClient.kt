package com.mrcareful.openclawbridge

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit

/** Native API client. Allows local development or HTTPS on an Altare app domain only. */
class BridgeApiClient(
    private val store: BridgeCredentialStore,
    baseUrlValue: String = "http://127.0.0.1:18790/"
) {
    private val baseUrl = URL(baseUrlValue.trimEnd('/') + "/").also { endpoint ->
        val local = endpoint.protocol == "http" && endpoint.host == "127.0.0.1" && endpoint.port == 18790
        val hosted = endpoint.protocol == "https" && endpoint.host.endsWith(".go.altare.global") && endpoint.port == -1
        require((local || hosted) && endpoint.userInfo == null && endpoint.path == "/" &&
            endpoint.query == null && endpoint.ref == null) {
            "Use the local development address or an HTTPS Altare app address."
        }
    }

    val ownerConsoleUrl: String
        get() = URL(baseUrl, "owner").toString()

    fun checkConnection(): String {
        val result = exchange("GET", "/healthz", ByteArray(0), emptyMap())
        return result.optString("gateway", "unknown")
    }

    data class PairingChallenge(val requestId: String, val pairingCode: String)

    fun requestPairing(name: String): PairingChallenge {
        require(name.isNotBlank() && name.length <= 80)
        val result = postPublic("v1/pairing/request", JSONObject().put("name", name))
        val id = result.optString("requestId")
        val code = result.optString("pairingCode")
        require(id.isNotBlank() && code.matches(Regex("^\\d{8}$"))) {
            "Bridge returned an invalid pairing challenge"
        }
        return PairingChallenge(id, code)
    }

    fun claimPairing(requestId: String, pairingCode: String) {
        require(requestId.isNotBlank() && pairingCode.matches(Regex("^\\d{8}$")))
        val result = postPublic("v1/pairing/claim",
            JSONObject().put("requestId", requestId).put("pairingCode", pairingCode))
        val device = result.optJSONObject("device") ?: error("Invalid pairing response")
        val deviceId = device.optString("id")
        val credential = result.optString("credential")
        require(result.optBoolean("ok") && deviceId.isNotBlank() &&
            credential.matches(Regex("^[A-Za-z0-9_-]{43}$"))) {
            "Pairing was not approved or the response was invalid"
        }
        store.save(deviceId, credential)
    }

    fun listPending(ownerToken: String): String {
        require(ownerToken.length >= 32) { "Owner token is invalid" }
        val result = exchange("GET", "/v1/pairing/pending", ByteArray(0),
            mapOf("Authorization" to "Bearer $ownerToken"))
        return result.optJSONArray("pending")?.toString(2) ?: "[]"
    }

    fun approvePairing(requestId: String, ownerToken: String): String {
        require(requestId.isNotBlank() && ownerToken.length >= 32)
        val result = exchange("POST", "/v1/pairing/approve",
            JSONObject().put("requestId", requestId).toString().toByteArray(Charsets.UTF_8),
            mapOf("Authorization" to "Bearer $ownerToken"))
        return if (result.optBoolean("ok")) "Device approved. The phone can now claim its one-time credential."
            else "Approval was not completed: ${result.optString("reason", "unknown")}"
    }

    fun rejectPairing(requestId: String, ownerToken: String): String {
        require(requestId.isNotBlank() && ownerToken.length >= 32)
        val result = exchange("POST", "/v1/pairing/reject",
            JSONObject().put("requestId", requestId).toString().toByteArray(Charsets.UTF_8),
            mapOf("Authorization" to "Bearer $ownerToken"))
        return if (result.optBoolean("ok")) "Pairing request rejected."
            else "Pairing request was not found."
    }

    fun status(): String {
        val saved = store.load() ?: error("This phone is not paired")
        val result = signedRequest("GET", "/v1/status", ByteArray(0), saved)
        return result.optString("gateway", "unknown")
    }

    fun chat(message: String): String {
        require(message.isNotBlank() && message.length <= 8000)
        val saved = store.load() ?: error("This phone is not paired")
        val body = JSONObject()
            .put("model", "openclaw/default")
            .put("messages", org.json.JSONArray().put(
                JSONObject().put("role", "user").put("content", message)
            )).toString().toByteArray(Charsets.UTF_8)
        val result = signedRequest("POST", "/v1/chat/completions", body, saved)
        return result.optJSONArray("choices")?.optJSONObject(0)
            ?.optJSONObject("message")?.optString("content")
            ?.takeIf { it.isNotBlank() } ?: result.toString()
    }

    private fun postPublic(path: String, payload: JSONObject): JSONObject {
        return exchange("POST", path, payload.toString().toByteArray(Charsets.UTF_8), emptyMap())
    }

    private fun signedRequest(
        method: String,
        path: String,
        body: ByteArray,
        saved: StoredBridgeCredential
    ): JSONObject {
        val signed = BridgeRequestSigner.sign(
            saved.credential, method, path, System.currentTimeMillis(), body
        )
        return exchange(method, path, body, mapOf(
            "x-bridge-device" to saved.deviceId,
            "x-bridge-timestamp" to signed.timestamp,
            "x-bridge-nonce" to signed.nonce,
            "x-bridge-signature" to signed.signature
        ))
    }

    private fun exchange(
        method: String,
        path: String,
        body: ByteArray,
        headers: Map<String, String>
    ): JSONObject {
        require(path.startsWith("/") && !path.startsWith("//") && !path.contains("://") && !path.contains("?") && !path.contains("#"))
        val connection = (URL(baseUrl, path.trimStart('/')).openConnection() as HttpURLConnection)
        try {
            connection.requestMethod = method
            connection.connectTimeout = TimeUnit.SECONDS.toMillis(5).toInt()
            connection.readTimeout = TimeUnit.SECONDS.toMillis(35).toInt()
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.setRequestProperty("Accept", "application/json")
            headers.forEach { (key, value) -> connection.setRequestProperty(key, value) }
            if (method != "GET" && method != "HEAD") {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(body) }
            }
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (code !in 200..299) {
                val reason = runCatching { JSONObject(text).optString("error") }.getOrNull()
                error(reason?.takeIf { it.isNotBlank() } ?: "Bridge request failed ($code)")
            }
            return JSONObject(text)
        } finally {
            connection.disconnect()
        }
    }
}
