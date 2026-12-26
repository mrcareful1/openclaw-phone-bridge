package com.mrcareful.openclawbridge

import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class OAuthCallbackIntentTest {
    @Test fun appOwnedOAuthRedirectResolvesOnlyToMainActivity() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val callback = Intent(
            Intent.ACTION_VIEW,
            Uri.parse("${OAuthAuthorizationSession.APP_REDIRECT_URI}?code=synthetic&state=synthetic")
        ).addCategory(Intent.CATEGORY_BROWSABLE)

        val resolved = context.packageManager.resolveActivity(
            callback,
            android.content.pm.PackageManager.MATCH_DEFAULT_ONLY
        )

        assertNotNull("App-owned OAuth callback must resolve to an activity", resolved)
        assertEquals(MainActivity::class.java.name, resolved!!.activityInfo.name)
    }
}
