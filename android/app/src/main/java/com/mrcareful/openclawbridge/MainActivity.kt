package com.mrcareful.openclawbridge

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.os.Bundle
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

class MainActivity : Activity() {
    private lateinit var status: TextView
    private lateinit var nameInput: EditText
    private lateinit var requestIdInput: EditText
    private lateinit var codeInput: EditText
    private lateinit var messageInput: EditText
    private lateinit var queueIdInput: EditText
    private lateinit var ownerTokenInput: EditText
    private var pendingQueueKey: String? = null
    private var pendingQueueMessage: String? = null
    private var pendingQueueId: String? = null
    private var pendingQueueUnknown = false
    private var busy = false
    private val actionButtons = mutableListOf<Button>()
    private lateinit var pendingRequests: TextView
    private lateinit var api: BridgeApiClient
    private lateinit var worker: ExecutorService

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        api = BridgeApiClient(BridgeCredentialStore(this))
        worker = Executors.newSingleThreadExecutor()

        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(28, 28, 28, 28)
        }
        fun heading(value: String) = TextView(this).apply {
            text = value
            textSize = 18f
            setPadding(0, 18, 0, 8)
        }
        fun field(hintText: String, singleLine: Boolean = true) =
            EditText(this).apply {
                hint = hintText
                isSingleLine = singleLine
                if (!singleLine) minLines = 3
            }
        fun action(label: String, capture: () -> String = { "" }, task: (String) -> String) {
            val button = Button(this).apply {
                text = label
                setOnClickListener {
                    if (busy) return@setOnClickListener
                    val captured = capture()
                    setBusy(true)
                    worker.execute {
                        val result = runCatching { task(captured) }.fold(
                            onSuccess = { it },
                            onFailure = { "Error: ${it.message ?: it.javaClass.simpleName}" }
                        )
                        runOnUiThread {
                            status.text = result
                            setBusy(false)
                        }
                    }
                }
            }
            actionButtons.add(button)
            content.addView(button)
        }

        content.addView(heading("OpenClaw Phone Bridge"))
        status = TextView(this).apply {
            text = "Local bridge: 127.0.0.1:18790\nNot yet paired."
            textSize = 15f
            setPadding(0, 8, 0, 16)
        }
        content.addView(status)

        content.addView(heading("1. Request owner approval"))
        nameInput = field("Device name (e.g. My Android phone)")
        content.addView(nameInput)
        action("Request pairing code", capture = {
            nameInput.text.toString().ifBlank { "Android phone" }
        }) { name ->
            val challenge = api.requestPairing(name)
            runOnUiThread {
                requestIdInput.setText(challenge.requestId)
                codeInput.setText(challenge.pairingCode)
            }
            "Pairing request created. Approve this device in the owner console.\n\nRequest ID: ${challenge.requestId}\nPairing code: ${challenge.pairingCode}\n\nOwner console: http://127.0.0.1:18790/owner"
        }

        content.addView(heading("2. Claim after owner approval"))
        requestIdInput = field("Pairing request ID")
        codeInput = field("Eight-digit pairing code")
        content.addView(requestIdInput)
        content.addView(codeInput)
        action("Claim approved pairing", capture = {
            requestIdInput.text.toString().trim() + "|" + codeInput.text.toString().trim()
        }) { values ->
            val parts = values.split("|", limit = 2)
            require(parts.size == 2) { "Enter the request ID and pairing code." }
            api.claimPairing(parts[0], parts[1])
            "Pairing credential saved in Android Keystore."
        }

        content.addView(heading("3. Owner approval console"))
        ownerTokenInput = field("Owner token (kept only in this screen's memory)")
        ownerTokenInput.inputType = android.text.InputType.TYPE_CLASS_TEXT or
            android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
        content.addView(ownerTokenInput)
        pendingRequests = TextView(this).apply {
            text = "Pending pairing requests will appear here."
            textSize = 13f
            setPadding(0, 8, 0, 8)
        }
        content.addView(pendingRequests)
        action("Load pending pairing requests", capture = {
            ownerTokenInput.text.toString()
        }) { token ->
            api.listPending(token).also { value ->
                runOnUiThread { pendingRequests.text = value }
            }
        }
        action("Approve request", capture = {
            ownerTokenInput.text.toString() + "\n" + requestIdInput.text.toString().trim()
        }) { values ->
            val parts = values.split("\n", limit = 2)
            require(parts.size == 2) { "Enter the owner token and request ID." }
            api.approvePairing(parts[1], parts[0])
        }
        action("Reject request", capture = {
            ownerTokenInput.text.toString() + "\n" + requestIdInput.text.toString().trim()
        }) { values ->
            val parts = values.split("\n", limit = 2)
            require(parts.size == 2) { "Enter the owner token and request ID." }
            api.rejectPairing(parts[1], parts[0])
        }

        content.addView(heading("4. Connect to OpenClaw"))
        action("Check bridge and Gateway status") {
            "Bridge authenticated. Gateway: ${api.status()}"
        }
        content.addView(heading("Send a message"))
        messageInput = field("Message to OpenClaw", singleLine = false)
        content.addView(messageInput)
        action("Send message", capture = { messageInput.text.toString() }) { message ->
            require(pendingQueueKey == null) {
                "A queued message is unresolved. Refresh or cancel it before sending another message."
            }
            api.chat(message)
        }

        content.addView(heading("Queue a message while the local Gateway is unavailable"))
        queueIdInput = field("Queued message ID (optional)")
        content.addView(queueIdInput)
        action("Queue message for later", capture = { messageInput.text.toString() }) { captured ->
            require(!pendingQueueUnknown) {
                "Delivery is uncertain. Check conversation history and resolve it before creating another queue item."
            }
            val message = pendingQueueMessage ?: captured
            require(message.isNotBlank()) { "Enter a message to queue." }
            if (pendingQueueKey == null) {
                pendingQueueMessage = message
                pendingQueueKey = api.createQueueIdempotencyKey()
            }
            val receipt = api.queueChat(message, pendingQueueKey!!)
            val item = api.getQueued(receipt.id)
            reconcilePendingQueue(item, message)
            runOnUiThread { queueIdInput.setText(receipt.id) }
            "Queue status: ${item.optString("status")}.\nMessage is stored securely for delivery when Gateway is ready.\nQueue ID: ${receipt.id}"
        }
        action("Refresh queue status", capture = {
            queueIdInput.text.toString().trim() + "\n" + messageInput.text.toString()
        }) { captured ->
            val parts = captured.split("\n", limit = 2)
            val id = parts.first()
            val fallbackMessage = parts.getOrElse(1) { "" }
            if (pendingQueueKey != null) {
                val items = api.listQueued()
                var match: org.json.JSONObject? = null
                for (index in 0 until items.length()) {
                    val candidate = items.optJSONObject(index) ?: continue
                    if (candidate.optString("idempotencyKey") == pendingQueueKey) {
                        match = candidate
                        break
                    }
                }
                if (match != null) {
                    val foundId = match.optString("id")
                    runOnUiThread { queueIdInput.setText(foundId) }
                    val item = api.getQueued(foundId)
                    reconcilePendingQueue(item, fallbackMessage)
                    val queueState = item.optString("status")
                    val answer = item.optJSONObject("response")
                        ?.optJSONArray("choices")?.optJSONObject(0)
                        ?.optJSONObject("message")?.optString("content")
                    if (queueState == "unknown" ||
                        (queueState == "expired" && !item.isNull("lastError") && item.optString("lastError").isNotBlank())) {
                        "Delivery outcome is unknown. Do not resend this message; check the conversation history.\nQueue ID: $foundId"
                    } else {
                        "Queue status: $queueState\n${answer.orEmpty()}"
                    }
                } else {
                    pendingQueueUnknown = true
                    "No queue record was found. The earlier request may have completed or its record may have expired. Check conversation history before resolving; do not resend automatically."
                }
            } else if (id.isNotBlank()) {
                val item = api.getQueued(id)
                reconcilePendingQueue(item, messageInput.text.toString())
                val queueState = item.optString("status")
                val answer = item.optJSONObject("response")
                    ?.optJSONArray("choices")?.optJSONObject(0)
                    ?.optJSONObject("message")?.optString("content")
                if (queueState == "unknown" ||
                    (queueState == "expired" && !item.isNull("lastError") && item.optString("lastError").isNotBlank())) {
                    "Delivery outcome is unknown. Do not resend this message; check the conversation history.\nQueue ID: $id"
                } else {
                    "Queue status: $queueState\n${answer.orEmpty()}"
                }
            } else {
                val items = api.listQueued()
                var candidate: org.json.JSONObject? = null
                for (index in 0 until items.length()) {
                    val queued = items.optJSONObject(index) ?: continue
                    val state = queued.optString("status")
                    val lastError = if (queued.isNull("lastError")) "" else queued.optString("lastError")
                    val unresolved = state in setOf("queued", "processing", "unknown") ||
                        (state == "expired" && lastError.isNotBlank())
                    if (unresolved) {
                        candidate = queued
                        break
                    }
                }
                if (candidate == null) {
                    "No unresolved queued messages. You can send a new message."
                } else {
                    val foundId = candidate.optString("id")
                    val item = api.getQueued(foundId)
                    reconcilePendingQueue(item, "")
                    runOnUiThread { queueIdInput.setText(foundId) }
                    val queueState = item.optString("status")
                    if (pendingQueueUnknown) {
                        "Delivery outcome is unknown. Check conversation history before resolving it; do not resend automatically.\\nQueue ID: $foundId"
                    } else {
                        "An earlier message is still $queueState. Refresh its status before sending another message.\\nQueue ID: $foundId"
                    }
                }
            }
        }
        action("I checked conversation history — resolve unknown delivery") {
            require(pendingQueueUnknown) {
                "There is no unknown delivery to resolve. Refresh the queue status first."
            }
            pendingQueueId = null
            pendingQueueKey = null
            pendingQueueMessage = null
            pendingQueueUnknown = false
            "Unknown delivery was resolved locally. Nothing was resent. You may now send a new message."
        }
        action("Cancel queued message", capture = { queueIdInput.text.toString().trim() }) { id ->
            require(id.isNotBlank()) { "Enter a queued message ID." }
            if (api.cancelQueued(id)) {
                if (pendingQueueId == id) {
                    pendingQueueId = null
                    pendingQueueKey = null
                    pendingQueueMessage = null
                    pendingQueueUnknown = false
                }
                "Queued message cancelled."
            } else "This message is no longer queued and cannot be cancelled."
        }

        val clearPairingButton = Button(this).apply {
            text = "Clear this device's pairing"
            setOnClickListener {
                if (pendingQueueKey != null) {
                    status.text = "Cancel or resolve the queued message before clearing this phone's pairing."
                    return@setOnClickListener
                }
                AlertDialog.Builder(this@MainActivity)
                    .setTitle("Clear local pairing?")
                    .setMessage("This removes the encrypted credential from this phone. It does not cancel messages already queued at the bridge; those may still be delivered. The owner may also need to revoke this device.")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton("Clear") { _, _ ->
                        BridgeCredentialStore(this@MainActivity).clear()
                        status.text = "Local pairing cleared."
                    }
                    .show()
            }
        }
        actionButtons.add(clearPairingButton)
        content.addView(clearPairingButton)
        setContentView(ScrollView(this).apply { addView(content) })
        restorePendingQueueOnLaunch()
        handleOAuthCallback(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleOAuthCallback(intent)
    }

    private fun handleOAuthCallback(callbackIntent: Intent?) {
        val callbackUrl = callbackIntent?.dataString ?: return
        // Drop the one-time code/state from the Activity's retained launch Intent.
        setIntent(Intent(this, MainActivity::class.java))
        val accepted = runCatching { OAuthCallbackRouter.dispatch(callbackUrl) }.getOrDefault(false)
        status.text = if (accepted) {
            "Authorization callback received. Secure verification is continuing."
        } else {
            "No active matching authorization. Start the connection again."
        }
    }

    /**
     * Recover server-side queue state after Android recreates or restarts the
     * Activity. The bridge is authoritative: never assume an earlier queued
     * message disappeared just because this process lost its in-memory key.
     */
    private fun restorePendingQueueOnLaunch() {
        setBusy(true)
        status.text = "Checking existing queued messages…"
        worker.execute {
            val result = runCatching {
                val items = api.listQueued()
                var candidate: org.json.JSONObject? = null
                for (index in 0 until items.length()) {
                    val item = items.optJSONObject(index) ?: continue
                    val state = item.optString("status")
                    val lastError = if (item.isNull("lastError")) "" else item.optString("lastError")
                    val unresolved = state in setOf("queued", "processing", "unknown") ||
                        (state == "expired" && lastError.isNotBlank())
                    if (unresolved) {
                        candidate = item
                        break
                    }
                }
                candidate?.let { api.getQueued(it.optString("id")) }
            }
            runOnUiThread {
                val item = result.getOrNull()
                if (item != null) {
                    reconcilePendingQueue(item, "")
                    status.text = if (pendingQueueUnknown) {
                        "An earlier message has an uncertain delivery outcome. Check conversation history before resolving it; do not resend automatically."
                    } else {
                        "An earlier message is still queued or processing. Refresh its status before sending another message."
                    }
                } else {
                    status.text = if (result.isFailure) {
                        "Pair this phone and reconnect to the local bridge to check pending messages."
                    } else {
                        "No unresolved queued messages."
                    }
                }
                setBusy(false)
            }
        }
    }

    private fun reconcilePendingQueue(item: org.json.JSONObject, fallbackMessage: String) {
        val queueState = item.optString("status")
        val lastError = if (item.isNull("lastError")) "" else item.optString("lastError")
        val unresolved = queueState in setOf("queued", "processing", "unknown") ||
            (queueState == "expired" && lastError.isNotBlank())
        if (unresolved) {
            pendingQueueUnknown = queueState == "unknown" ||
                (queueState == "expired" && lastError.isNotBlank())
            pendingQueueId = item.optString("id")
            pendingQueueKey = item.optString("idempotencyKey").takeIf { it.isNotBlank() }
            val queuedMessage = item.optJSONObject("payload")
                ?.optJSONArray("messages")?.optJSONObject(0)?.optString("content")
            pendingQueueMessage = queuedMessage?.takeIf { it.isNotBlank() } ?: fallbackMessage
        } else {
            pendingQueueId = null
            pendingQueueKey = null
            pendingQueueMessage = null
            pendingQueueUnknown = false
        }
    }

    private fun setBusy(value: Boolean) {
        busy = value
        actionButtons.forEach { it.isEnabled = !value }
        if (value) status.text = "Working…"
    }

    override fun onDestroy() {
        if (::worker.isInitialized) worker.shutdownNow()
        super.onDestroy()
    }
}
