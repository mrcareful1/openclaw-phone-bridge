package com.mrcareful.openclawbridge

import android.app.Activity
import android.app.AlertDialog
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
    private lateinit var ownerTokenInput: EditText
    private lateinit var pendingRequests: TextView
    private lateinit var api: BridgeApiClient
    private lateinit var worker: ExecutorService
    private val conversation = mutableListOf<Pair<String, String>>()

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
            content.addView(Button(this).apply {
                text = label
                setOnClickListener {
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
            })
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
        content.addView(Button(this).apply {
            text = "Send message"
            setOnClickListener {
                val message = messageInput.text.toString().trim()
                if (message.isBlank()) {
                    status.text = "Enter a message first."
                    return@setOnClickListener
                }
                if (conversation.size >= 40) {
                    status.text = "Conversation limit reached. Clear the conversation to continue."
                    return@setOnClickListener
                }
                val requestMessages = conversation.toList() + ("user" to message)
                isEnabled = false
                setBusy(true)
                worker.execute {
                    val result = runCatching { api.chat(requestMessages) }.fold(
                        onSuccess = { it },
                        onFailure = { "Error: ${it.message ?: it.javaClass.simpleName}" }
                    )
                    runOnUiThread {
                        if (!result.startsWith("Error:")) {
                            conversation.add("user" to message)
                            conversation.add("assistant" to result)
                            messageInput.text.clear()
                            status.text = "Conversation active (${conversation.size / 2} exchanges).\n\n$result"
                        } else {
                            status.text = result
                        }
                        isEnabled = true
                    }
                }
            }
        })
        content.addView(Button(this).apply {
            text = "Clear conversation"
            setOnClickListener {
                conversation.clear()
                status.text = "Conversation cleared. Pairing remains unchanged."
            }
        })
        content.addView(Button(this).apply {
            text = "Clear this device's pairing"
            setOnClickListener {
                AlertDialog.Builder(this@MainActivity)
                    .setTitle("Clear local pairing?")
                    .setMessage("This removes the encrypted credential from this phone. The owner may still need to revoke the device at the bridge.")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton("Clear") { _, _ ->
                        BridgeCredentialStore(this@MainActivity).clear()
                        status.text = "Local pairing cleared."
                    }
                    .show()
            }
        })
        setContentView(ScrollView(this).apply { addView(content) })
    }

    private fun setBusy(busy: Boolean) {
        if (busy) status.text = "Working…"
    }

    override fun onDestroy() {
        if (::worker.isInitialized) worker.shutdownNow()
        super.onDestroy()
    }
}
