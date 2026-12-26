package com.mrcareful.openclawbridge

import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.URI
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import javax.net.ssl.HttpsURLConnection

/**
 * Bounded HTTPS transport for public OAuth clients.
 *
 * It deliberately never accepts or sends a client secret. Provider adapters supply
 * official HTTPS endpoints and interpret provider-specific response fields. HTTP
 * redirects are refused so authorization codes and bearer tokens cannot be forwarded
 * to another host. Response bodies are bounded and never included in exceptions.
 */
class OAuthHttpsTransport(
    private val connectionFactory: (URI) -> HttpsURLConnection = { uri ->
        uri.toURL().openConnection() as HttpsURLConnection
    },
    private val connectTimeoutMillis: Int = DEFAULT_CONNECT_TIMEOUT_MILLIS,
    private val readTimeoutMillis: Int = DEFAULT_READ_TIMEOUT_MILLIS,
    private val maxResponseBytes: Int = MAX_RESPONSE_BYTES
) {
    init {
        require(connectTimeoutMillis in 1_000..30_000)
        require(readTimeoutMillis in 1_000..30_000)
        require(maxResponseBytes in 1_024..MAX_RESPONSE_BYTES)
    }

    fun postForm(endpoint: String, parameters: Map<String, String>): JSONObject {
        require(parameters.isNotEmpty() && parameters.size <= 32)
        require(parameters.keys.all { it.matches(Regex("^[A-Za-z0-9_.-]{1,64}$")) })
        require(parameters.keys.all { it in PUBLIC_OAUTH_PARAMETERS }) {
            "Unsupported public OAuth token parameter"
        }
        require(parameters.keys.none {
            it.equals("client_secret", true) || it.equals("client_assertion", true) ||
                it.equals("client_assertion_type", true)
        }) { "Public Android OAuth clients must not send client secrets or private-key assertions" }
        require(parameters.values.all { it.length <= MAX_FORM_VALUE_LENGTH })
        require(parameters.entries.sumOf { it.key.length + it.value.length } <= MAX_REQUEST_BYTES) {
            "OAuth request exceeded the size limit"
        }
        val body = parameters.entries.joinToString("&") { (key, value) ->
            "${encode(key)}=${encode(value)}"
        }.toByteArray(StandardCharsets.UTF_8)
        require(body.size <= MAX_REQUEST_BYTES) { "OAuth request exceeded the size limit" }
        return try {
            request(endpoint, "POST", null, body)
        } finally {
            body.fill(0)
        }
    }

    fun getBearerJson(endpoint: String, accessToken: String): JSONObject {
        require(accessToken.length in 1..MAX_TOKEN_LENGTH &&
            accessToken.matches(Regex("^[A-Za-z0-9._~+/-]+=*$"))) {
            "OAuth access token is malformed"
        }
        return request(endpoint, "GET", "Bearer $accessToken", null)
    }

    private fun request(
        endpoint: String,
        method: String,
        authorization: String?,
        body: ByteArray?
    ): JSONObject {
        val uri = validateEndpoint(endpoint)
        val connection = connectionFactory(uri)
        try {
            connection.instanceFollowRedirects = false
            connection.requestMethod = method
            connection.connectTimeout = connectTimeoutMillis
            connection.readTimeout = readTimeoutMillis
            connection.useCaches = false
            connection.doInput = true
            connection.setRequestProperty("Accept", "application/json")
            connection.setRequestProperty("Cache-Control", "no-store")
            connection.setRequestProperty("Pragma", "no-cache")
            connection.setRequestProperty("Cookie", "")
            connection.setRequestProperty("Accept-Encoding", "identity")
            authorization?.let { connection.setRequestProperty("Authorization", it) }
            if (body != null) {
                connection.doOutput = true
                connection.setRequestProperty(
                    "Content-Type", "application/x-www-form-urlencoded; charset=UTF-8"
                )
                connection.setFixedLengthStreamingMode(body.size)
                connection.outputStream.use { it.write(body) }
            }

            val status = connection.responseCode
            require(status == HttpsURLConnection.HTTP_OK) {
                if (status in 300..399) {
                    "OAuth provider attempted an HTTP redirect; request refused"
                } else {
                    "OAuth provider request failed with HTTP $status"
                }
            }
            val contentType = connection.contentType.orEmpty()
            require(contentType.substringBefore(';').trim().equals("application/json", true)) {
                "OAuth provider returned an unexpected content type"
            }
            val bytes = connection.inputStream.use { input ->
                val output = WipingByteArrayOutputStream()
                try {
                    val buffer = ByteArray(4096)
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        require(output.size() + count <= maxResponseBytes) {
                            "OAuth provider response exceeded the size limit"
                        }
                        output.write(buffer, 0, count)
                    }
                    output.toByteArray()
                } finally {
                    output.wipe()
                }
            }
            return try {
                JSONObject(String(bytes, StandardCharsets.UTF_8))
            } finally {
                bytes.fill(0)
            }
        } finally {
            connection.disconnect()
        }
    }

    private class WipingByteArrayOutputStream : ByteArrayOutputStream() {
        fun wipe() {
            buf.fill(0)
            reset()
        }
    }

    companion object {
        private const val DEFAULT_CONNECT_TIMEOUT_MILLIS = 10_000
        private const val DEFAULT_READ_TIMEOUT_MILLIS = 15_000
        private const val MAX_RESPONSE_BYTES = 64 * 1024
        private const val MAX_REQUEST_BYTES = 64 * 1024
        private const val MAX_FORM_VALUE_LENGTH = 16 * 1024
        private const val MAX_TOKEN_LENGTH = 16_384
        private val PUBLIC_OAUTH_PARAMETERS = setOf(
            "grant_type", "client_id", "code", "redirect_uri", "code_verifier", "refresh_token", "scope"
        )

        fun validateEndpoint(value: String): URI {
            val uri = URI(value)
            require(uri.scheme.equals("https", true) && uri.host != null &&
                uri.rawUserInfo == null && uri.rawFragment == null) {
                "OAuth provider endpoint must be HTTPS without user information or fragment"
            }
            return uri
        }

        private fun encode(value: String): String = URLEncoder.encode(value, "UTF-8")
    }
}
