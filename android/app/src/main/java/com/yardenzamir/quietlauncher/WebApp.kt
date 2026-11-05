package com.yardenzamir.quietlauncher

import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle

/**
 * A web app that Quiet Launcher shows full screen in its own task.
 *
 * Pages on [appHosts] stay in the app. Pages on [signInHosts] also stay in the app, with a visible
 * address bar, so the person can see where they type a password. Every other address opens outside.
 */
data class WebApp(
  val id: String,
  val label: String,
  val url: Uri,
  val appHosts: Set<String>,
  val signInHosts: Set<String>,
  val themeColor: Int,
) {
  fun isAppPage(uri: Uri): Boolean = uri.scheme == "https" && uri.host?.lowercase() in appHosts

  fun isSignInPage(uri: Uri): Boolean = uri.scheme == "https" && uri.host?.lowercase() in signInHosts

  fun toBundle(): Bundle =
    Bundle().apply {
      putString(ID, id)
      putString(LABEL, label)
      putString(URL, url.toString())
      putStringArrayList(APP_HOSTS, ArrayList(appHosts))
      putStringArrayList(SIGN_IN_HOSTS, ArrayList(signInHosts))
      putInt(THEME_COLOR, themeColor)
    }

  companion object {
    private const val ID = "id"
    private const val LABEL = "label"
    private const val URL = "url"
    private const val APP_HOSTS = "appHosts"
    private const val SIGN_IN_HOSTS = "signInHosts"
    private const val THEME_COLOR = "themeColor"

    /** Throws [IllegalArgumentException] for any value that is missing or not safe to load. */
    fun create(
      id: String,
      label: String,
      url: String,
      appHosts: List<String>,
      signInHosts: List<String>,
      themeColor: String,
    ): WebApp {
      require(id.isNotBlank() && id.all { it.isLetterOrDigit() || it == '-' }) { "Bad web app id: '$id'" }
      require(label.isNotBlank()) { "Web app '$id' has no label" }
      val hosts = appHosts.map { it.lowercase() }.toSet()
      require(hosts.isNotEmpty() && hosts.none { it.isBlank() }) { "Web app '$id' has no app hosts" }
      val app =
        WebApp(
          id = id,
          label = label,
          url = Uri.parse(url),
          appHosts = hosts,
          signInHosts = signInHosts.map { it.lowercase() }.toSet(),
          themeColor = Color.parseColor(themeColor),
        )
      require(app.isAppPage(app.url)) { "Web app '$id' must start on an https page of its app hosts: $url" }
      return app
    }

    fun fromIntent(intent: Intent): WebApp {
      val extras = requireNotNull(intent.extras) { "The intent has no web app" }
      return WebApp(
        id = requireNotNull(extras.getString(ID)),
        label = requireNotNull(extras.getString(LABEL)),
        url = Uri.parse(requireNotNull(extras.getString(URL))),
        appHosts = requireNotNull(extras.getStringArrayList(APP_HOSTS)).toSet(),
        signInHosts = requireNotNull(extras.getStringArrayList(SIGN_IN_HOSTS)).toSet(),
        themeColor = extras.getInt(THEME_COLOR),
      )
    }
  }
}
