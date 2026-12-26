package com.mrcareful.openclawbridge

import android.content.Intent
import android.net.Uri
import android.test.AndroidTestCase
import android.content.pm.PackageManager

class OAuthCallbackIntentTest : AndroidTestCase() {
    fun testAppOwnedOAuthRedirectResolvesToMainActivity() {
        val callback = Intent(
            Intent.ACTION_VIEW,
            Uri.parse("${OAuthAuthorizationSession.APP_REDIRECT_URI}?code=synthetic&state=synthetic")
        ).addCategory(Intent.CATEGORY_BROWSABLE)

        val resolved = context.packageManager.resolveActivity(
            callback,
            PackageManager.MATCH_DEFAULT_ONLY
        )

        assertNotNull("App-owned OAuth callback must resolve to an activity", resolved)
        assertEquals(MainActivity::class.java.name, resolved!!.activityInfo.name)
    }
}
