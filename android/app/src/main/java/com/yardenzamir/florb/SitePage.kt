package com.yardenzamir.florb

import java.net.URI

/**
 * A website that shows as a launcher page. [SitePageView] shows it. The person adds sites in the launcher settings.
 *
 * Host lists hold host names or `*.domain` patterns. Pages on [appHosts] load in the page. Pages on [signInHosts] also load in the page, with a visible address
 * bar, so the person sees the real site before typing a password. Every other address opens outside.
 */
data class SitePage(
  val id: String,
  val label: String,
  /** Start page. It must be https and on one of [appHosts]. */
  val url: String,
  val appHosts: Set<String>,
  val signInHosts: Set<String>,
  /** Asks sites for their desktop layout. */
  val desktopMode: Boolean = false,
  /** CSS selectors of parts of the site to hide. */
  val hiddenElements: List<String> = emptyList(),
) {
  init {
    require(destination(url) == Destination.PAGE) { "Site page '$id' must start on an https page of its app hosts" }
  }

  fun destination(url: String): Destination {
    val host = httpsHost(url) ?: return Destination.OUTSIDE
    return when {
      appHosts.any { matches(host, it) } -> Destination.PAGE
      signInHosts.any { matches(host, it) } -> Destination.SIGN_IN
      else -> Destination.OUTSIDE
    }
  }

  /** [pattern] is a host name, or `*.domain` for every subdomain of that domain. */
  private fun matches(host: String, pattern: String): Boolean =
    if (pattern.startsWith("*.")) host.endsWith(pattern.drop(1)) else host == pattern

  enum class Destination { PAGE, SIGN_IN, OUTSIDE }

  companion object {
    fun httpsHost(url: String): String? {
      val uri =
        try {
          URI(url)
        } catch (_: java.net.URISyntaxException) {
          return null
        }
      if (!uri.scheme.equals("https", ignoreCase = true)) {
        return null
      }
      return uri.host?.lowercase()
    }
  }
}
