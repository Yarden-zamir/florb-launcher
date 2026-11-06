package com.yardenzamir.florb

import java.net.URI

/**
 * A pane: the web page in one cell of the page map. [PaneView] shows it. A website, or the bundled app grid or app
 * list (`launcher/` in the assets, on [LAUNCHER_ORIGIN]).
 *
 * Host lists hold host names or `*.domain` patterns. Pages on [appHosts] load in the pane. Pages on [signInHosts] also
 * load in the pane, with a visible address bar, so the person sees the real site before typing a password. Every other
 * address opens outside.
 *
 * With [launcher], the origin of [url] gets the launcher bridge ([LauncherBridge]).
 */
data class Pane(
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
  val launcher: Boolean = false,
) {
  /** The origin that gets the bridge and owns the stored data. */
  val origin: String = requireNotNull(httpsOrigin(url)) { "Pane '$id' must start on an https page" }

  /** True for the bundled app grid and app list. */
  val bundled: Boolean
    get() = origin == LAUNCHER_ORIGIN

  /** `PaneKind` of protocol.ts: "grid", "drawer" and "search" for the bundled pages, else "site". */
  val kind: String
    get() =
      when (url.substringBefore('#').substringBefore('?')) {
        "$LAUNCHER_ORIGIN/launcher/grid.html" -> "grid"
        "$LAUNCHER_ORIGIN/launcher/drawer.html" -> "drawer"
        "$LAUNCHER_ORIGIN/launcher/search.html" -> "search"
        else -> "site"
      }

  init {
    require(destination(url) == Destination.PAGE) { "Pane '$id' must start on an https page of its app hosts" }
    require(!bundled || launcher) { "Pane '$id' is a bundled launcher pane, so launcher must be true" }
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
    /** The origin of the bundled launcher pages. The same value as `LAUNCHER_ORIGIN` in web/launcher/src/protocol.ts. */
    const val LAUNCHER_ORIGIN = "https://appassets.androidplatform.net"
    const val LAUNCHER_HOST = "appassets.androidplatform.net"

    fun httpsHost(url: String): String? {
      val uri = parse(url) ?: return null
      if (!uri.scheme.equals("https", ignoreCase = true)) return null
      return uri.host?.lowercase()
    }

    /** `https://host`, with `:port` when the address names a port other than 443. Same rule as `httpsOrigin` in src/config.ts. */
    fun httpsOrigin(url: String): String? {
      val uri = parse(url) ?: return null
      val host = httpsHost(url) ?: return null
      return if (uri.port == -1 || uri.port == 443) "https://$host" else "https://$host:${uri.port}"
    }

    private fun parse(url: String): URI? =
      try {
        URI(url.trim())
      } catch (_: java.net.URISyntaxException) {
        null
      }
  }
}
