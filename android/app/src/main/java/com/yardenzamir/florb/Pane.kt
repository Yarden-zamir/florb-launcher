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
 *
 * With [widget], the pane shows that widget (README R38) on its own origin ([widgetPane] makes such a pane).
 */
data class Pane(
  override val id: String,
  override val label: String,
  /** Start page. It must be https and on one of [appHosts]. */
  val url: String,
  val appHosts: Set<String>,
  val signInHosts: Set<String>,
  /** Asks sites for their desktop layout. */
  val desktopMode: Boolean = false,
  /** CSS selectors of parts of the site to hide. */
  val hiddenElements: List<String> = emptyList(),
  override val launcher: Boolean = false,
  /** The person's own CSS (README R35), "" for none. */
  val css: String = "",
  /** The person's own script (README R35), "" for none. It runs with the site's rights. */
  val script: String = "",
  /** The widget that this pane shows, or null for a website or a bundled launcher page. */
  val widget: Widget? = null,
) : MapPane {
  /** The origin that gets the bridge and owns the stored data. */
  val origin: String = requireNotNull(httpsOrigin(url)) { "Pane '$id' must start on an https page" }

  /** True for the bundled app grid and app list. */
  val bundled: Boolean
    get() = origin == LAUNCHER_ORIGIN

  /** True for a pane that draws on the wallpaper: a launcher pane or a widget. */
  override val onWallpaper: Boolean
    get() = launcher || widget != null

  /** `PaneKind` of protocol.ts: "grid", "drawer", "search" and "canvas" for the bundled pages, "widget", else "site". */
  override val kind: String
    get() =
      if (widget != null) "widget"
      else when (url.substringBefore('#').substringBefore('?')) {
        "$LAUNCHER_ORIGIN/launcher/grid.html" -> "grid"
        "$LAUNCHER_ORIGIN/launcher/drawer.html" -> "drawer"
        "$LAUNCHER_ORIGIN/launcher/search.html" -> "search"
        "$LAUNCHER_ORIGIN/launcher/canvas.html" -> "canvas"
        else -> "site"
      }

  init {
    require(destination(url) == Destination.PAGE) { "Pane '$id' must start on an https page of its app hosts" }
    require(!bundled || launcher) { "Pane '$id' is a bundled launcher pane, so launcher must be true" }
    require(css.length <= CODE_LIMIT && script.length <= CODE_LIMIT) { "Pane '$id' has CSS or a script longer than $CODE_LIMIT characters" }
    require(widget == null || (url == "${Widget.origin(id)}/" && !launcher && css.isEmpty() && script.isEmpty() && hiddenElements.isEmpty())) {
      "Pane '$id' is a widget pane, so it must come from widgetPane"
    }
    require(widget != null || httpsHost(url)?.endsWith(".${Widget.DOMAIN}") != true) { "Pane '$id' starts on a widget address but has no widget" }
  }

  /**
   * The document-start scripts for [css] and [script], in that order: one each, so a mistake in the script never stops
   * the CSS. The CSS goes in as a constructed style sheet, which a site's Content Security Policy does not block.
   */
  fun codeScripts(): List<String> =
    listOfNotNull(
      css.takeIf { it.isNotEmpty() }?.let {
        "(function(c){try{var s=new CSSStyleSheet();s.replaceSync(c);document.adoptedStyleSheets=document.adoptedStyleSheets.concat([s])}" +
          "catch(e){console.error('Florb pane CSS: '+e)}})(${org.json.JSONObject.quote(it)});"
      },
      script.takeIf { it.isNotEmpty() },
    )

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
    /** Characters of [css] and of [script]. The same as `PANE_CODE_LIMIT` in src/config.ts. */
    const val CODE_LIMIT = 50_000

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

    /** A pane that shows [widget] on its own origin, with no bridge. */
    fun widgetPane(id: String, label: String, widget: Widget): Pane {
      val origin = Widget.origin(id)
      return Pane(id, label, "$origin/", setOf(origin.removePrefix("https://")), emptySet(), widget = widget)
    }

    private fun parse(url: String): URI? =
      try {
        URI(url.trim())
      } catch (_: java.net.URISyntaxException) {
        null
      }
  }
}
