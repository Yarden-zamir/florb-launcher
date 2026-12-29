package com.yardenzamir.florb.apps

import java.security.MessageDigest

/**
 * The name of one entry of the app list. The layout, the pages and the sync store it where they always stored a package
 * name:
 * - `com.app`: the main screen of an app of the profile that Florb runs in. Exactly the package name, so every stored
 *   layout keeps its meaning.
 * - `com.app.10`: the same app in the profile with serial number 10 (work, a clone, private space).
 * - `com.app.0.1a2b3c4d`: another launcher screen of the app, named by a hash of its class; `0` is Florb's own profile.
 *
 * Android refuses a package name with a segment that starts with a digit, so a key never equals another app's package
 * name. It has only the characters of a package name, so every older check of the pages, the server and the phone
 * accepts it.
 */
data class AppKey(val packageName: String, val profile: Long = OWN, val screen: String? = null) {
  /** The app in its profile, whichever of its screens this key names. */
  val app: AppKey
    get() = if (screen == null) this else copy(screen = null)

  override fun toString(): String =
    when {
      screen != null -> "$packageName.$profile.$screen"
      profile != OWN -> "$packageName.$profile"
      else -> packageName
    }

  companion object {
    /** The profile that Florb runs in. */
    const val OWN = 0L

    /** Reads any text: one that is no key of another profile or screen is a plain package name. */
    fun parse(text: String): AppKey {
      val parts = text.split('.')
      val at = parts.indexOfFirst { it.firstOrNull()?.isAsciiDigit() == true }
      val profile = parts.getOrNull(at)?.takeIf { part -> part.all { it.isAsciiDigit() } }?.toLongOrNull()
      if (at < 1 || profile == null || parts.size > at + 2) return AppKey(text)
      return AppKey(parts.take(at).joinToString("."), profile, parts.getOrNull(at + 1))
    }

    /** `[0-9][0-9a-f]{7}`: starts with a digit too, so it is never a segment of a package name. */
    fun screenOf(className: String): String {
      val hash = MessageDigest.getInstance("SHA-256").digest(className.toByteArray())
      return hash.take(4).joinToString("") { "%02x".format(it) }.replaceRange(0, 1, ((hash[0].toInt() and 0xff) % 10).toString())
    }

    private fun Char.isAsciiDigit() = this in '0'..'9'
  }
}
