package com.yardenzamir.florb

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.webkit.CookieManager
import android.widget.Toast

/**
 * Remote control sign-in (docs/remote.md "Sign-in"). [open] shows the login of the sync server in the person's browser,
 * where their logins and passkeys are. The page then starts this activity with the Access session. It shows nothing: it
 * stores the session as a cookie in the shared WebView cookie store, which React Native's fetch also uses, and goes back
 * to Florb settings. The sync starts there, because the app comes to the front (src/remote/runtime.ts).
 */
class SignInActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    // A web page starts this activity in the Home process: a failure must not end Home (README R79).
    Guard.run("sign-in") { take() }
    finish()
    // No animation: the settings are what the person sees.
    @Suppress("DEPRECATION") overridePendingTransition(0, 0)
  }

  private fun take() {
    val app = applicationContext
    val pending = pending(app)
    val cookie =
      try {
        SignInLink.cookie(pending, intent.dataString.orEmpty(), intent.getStringExtra(EXTRA_SESSION), System.currentTimeMillis() / 1000)
      } catch (error: SignInLink.Refused) {
        Log.w(TAG, "Refused a sign-in: ${error.message}")
        Toast.makeText(app, app.getString(R.string.sign_in_refused, error.message), Toast.LENGTH_LONG).show()
        return
      }
    // One answer for each sign-in.
    preferences(app).edit().clear().apply()
    val cookies = CookieManager.getInstance()
    cookies.setAcceptCookie(true)
    // The settings come to the front after the cookie is stored: that starts the sync.
    cookies.setCookie(checkNotNull(pending).server, cookie) { stored ->
      Guard.run("sign-in cookie") {
        cookies.flush()
        val text = if (stored) app.getString(R.string.sign_in_done) else app.getString(R.string.sign_in_refused, "Android did not store it")
        Toast.makeText(app, text, Toast.LENGTH_LONG).show()
        app.startActivity(
          Intent(app, SettingsActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        )
      }
    }
  }

  companion object {
    private const val TAG = "FlorbSignIn"
    private const val EXTRA_SESSION = "session"
    private const val SERVER = "server"
    private const val STATE = "state"

    /** Opens the login of [server] in the browser. The open sign-in is stored: Android can end Florb in the meantime. */
    fun open(context: Context, server: String) {
      val pending = SignInLink.begin(server)
      preferences(context).edit().putString(SERVER, pending.server).putString(STATE, pending.state).apply()
      try {
        context.startActivity(
          Intent(Intent.ACTION_VIEW, Uri.parse(pending.address)).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        )
      } catch (_: ActivityNotFoundException) {
        Toast.makeText(context, context.getString(R.string.action_nothing_opens), Toast.LENGTH_LONG).show()
      }
    }

    private fun preferences(context: Context) = context.getSharedPreferences("sign-in", Context.MODE_PRIVATE)

    private fun pending(context: Context): SignInLink.Pending? {
      val stored = preferences(context)
      return SignInLink.Pending(stored.getString(SERVER, null) ?: return null, stored.getString(STATE, null) ?: return null)
    }
  }
}
