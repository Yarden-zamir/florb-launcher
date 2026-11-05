package com.yardenzamir.quietlauncher

import java.net.URI

/**
 * A website that shows as a launcher page to the left of Home, like a feed page. [SitePageView] shows it.
 *
 * Pages on [appHosts] load in the page. Pages on [signInHosts] also load in the page, with a visible address
 * bar, so the person sees the real site before typing a password. Every other address opens outside.
 */
data class SitePage(
  val id: String,
  val label: String,
  /** Start page. It must be https and on one of [appHosts]. */
  val url: String,
  val appHosts: Set<String>,
  val signInHosts: Set<String>,
  /** Colour behind the status and navigation bars. The bar icons are light, so use a dark colour. */
  val themeColor: Int,
) {
  init {
    require(destination(url) == Destination.PAGE) { "Site page '$id' must start on an https page of its app hosts" }
  }

  fun destination(url: String): Destination {
    val host = httpsHost(url) ?: return Destination.OUTSIDE
    return when (host) {
      in appHosts -> Destination.PAGE
      in signInHosts -> Destination.SIGN_IN
      else -> Destination.OUTSIDE
    }
  }

  enum class Destination { PAGE, SIGN_IN, OUTSIDE }

  companion object {
    /** Left to right. Home is to the right of the last page. */
    val ALL: List<SitePage> =
      listOf(
        SitePage(
          id = "groceries",
          label = "Groceries",
          // The live address still has the old spelling. The renamed app moves to groceries.yarden-zamir.com and
          // sends visits from the old address there. Change `url` to the new address when that address is live.
          url = "https://grocries.yarden-zamir.com/",
          appHosts = setOf("grocries.yarden-zamir.com", "groceries.yarden-zamir.com"),
          // Groceries signs in with GitHub (OAuth).
          signInHosts = setOf("github.com"),
          themeColor = 0xFF6C5CE7.toInt(),
        )
      )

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
