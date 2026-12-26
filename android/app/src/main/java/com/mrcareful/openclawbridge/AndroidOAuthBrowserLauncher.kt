package com.mrcareful.openclawbridge

import android.app.Activity
import android.content.Intent
import android.net.Uri
import java.net.URI

/** Opens only HTTPS authorization URLs in the user's chosen browser. */
object AndroidOAuthBrowserLauncher {
    fun validateAuthorizationUrl(value: String): URI {
        val uri = URI(value)
        require(uri.scheme.equals("https", true) && uri.host != null &&
            uri.rawUserInfo == null && uri.rawFragment == null) {
            "OAuth authorization URL must be HTTPS without user information or fragment"
        }
        return uri
    }

    fun launch(activity: Activity, authorizationUrl: String) {
        val validated = validateAuthorizationUrl(authorizationUrl)
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(validated.toASCIIString()))
            .addCategory(Intent.CATEGORY_BROWSABLE)
        activity.startActivity(intent)
    }
}
