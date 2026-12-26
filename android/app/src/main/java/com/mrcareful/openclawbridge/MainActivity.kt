package com.mrcareful.openclawbridge

import android.app.Activity
import android.app.AlertDialog
import android.os.Bundle
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

class MainActivity : Activity() {
    private lateinit var status: TextView
    private lateinit var store: BridgeCredentialStore

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = BridgeCredentialStore(this)

        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(32, 32, 32, 32)
        }
        val title = TextView(this).apply {
            text = "OpenClaw Phone Bridge"
            textSize = 24f
        }
        status = TextView(this).apply {
            textSize = 16f
            setPadding(0, 24, 0, 24)
        }
        val refresh = Button(this).apply {
            text = "Check pairing status"
            setOnClickListener { refreshStatus() }
        }
        val clear = Button(this).apply {
            text = "Clear this device's pairing"
            setOnClickListener {
                AlertDialog.Builder(this@MainActivity)
                    .setTitle("Clear local pairing?")
                    .setMessage("This removes the encrypted credential from this phone. The owner may still need to revoke the device at the bridge.")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton("Clear") { _, _ ->
                        store.clear()
                        refreshStatus()
                    }
                    .show()
            }
        }
        layout.addView(title)
        layout.addView(status)
        layout.addView(refresh)
        layout.addView(clear)
        setContentView(layout)
        refreshStatus()
    }

    private fun refreshStatus() {
        status.text = try {
            val saved = store.load()
            if (saved == null) "Not paired. Secure storage is ready; pairing transport is not connected yet."
            else "Paired device: ${saved.deviceId}\nCredential is encrypted with Android Keystore."
        } catch (error: Exception) {
            "Secure credential unavailable. Pair this device again.\n${error.javaClass.simpleName}"
        }
    }
}
