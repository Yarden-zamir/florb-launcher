package com.yardenzamir.florb

import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.security.MessageDigest
import org.json.JSONObject

/**
 * A widget (README R38): HTML from the layout, with no launcher bridge. The same rules as web/launcher/src/widget.ts.
 * - A widget pane: [PaneView] serves it on the pane's own origin ([origin]), so it keeps its own storage.
 * - A widget tile: the bundled grid page frames `TILE_ORIGIN/<pane id>/<item id>` in a sandbox, and [PaneView] serves
 *   the tile's HTML there with the policy as a header. A `data:` frame would take the grid page's own policy, which
 *   allows no inline code.
 */
data class Widget(
  val html: String,
  /** Host names or `*.domain` patterns that the widget can load from over https. Empty: no network. */
  val hosts: List<String>,
) {
  init {
    require(html.length <= HTML_LIMIT) { "A widget has more than $HTML_LIMIT characters of HTML" }
    require(hosts.size <= HOSTS_LIMIT) { "A widget lists more than $HOSTS_LIMIT hosts" }
    hosts.forEach { require(isHost(it)) { "A widget host is not a lower-case host name or *.domain, or it is a host of Florb" } }
  }

  /** The Content Security Policy of the page. The same text as `widgetPolicy` in widget.ts. */
  fun policy(): String {
    val sources = hosts.joinToString("") { " https://$it" }
    return listOf(
        "default-src 'none'",
        "script-src 'unsafe-inline'$sources",
        "style-src 'unsafe-inline'$sources",
        "img-src data: blob:$sources",
        "font-src data:$sources",
        "media-src data: blob:$sources",
        "connect-src${sources.ifEmpty { " 'none'" }}",
        "frame-src 'none'",
        "worker-src 'none'",
        "form-action 'none'",
        "base-uri 'none'",
      )
      .joinToString("; ")
  }

  /** True for an https address on one of [hosts]: the request goes to the network. */
  fun allows(url: String): Boolean {
    val host = Pane.httpsHost(url) ?: return false
    return hosts.any { pattern -> if (pattern.startsWith("*.")) host.endsWith(pattern.drop(1)) else host == pattern }
  }

  /**
   * The answer to a request of the widget pane with the origin [origin]: the page at `/`, nothing for another path of
   * that origin, null (the network) for an address that [allows], and a refusal for every other address.
   */
  fun respond(origin: String, url: String): WebResourceResponse? {
    if (Pane.httpsOrigin(url) == origin) {
      val path = url.removePrefix(origin).substringBefore('#').substringBefore('?')
      return if (path == "/" || path == "") page() else notFound()
    }
    return if (allows(url)) null else empty(403, "Forbidden")
  }

  /** The page, with the policy as a header. */
  fun page(): WebResourceResponse =
    WebResourceResponse(
      "text/html",
      "utf-8",
      200,
      "OK",
      mapOf("Content-Security-Policy" to policy(), "Cache-Control" to "no-store", "Referrer-Policy" to "no-referrer", "X-Content-Type-Options" to "nosniff"),
      ByteArrayInputStream(html.toByteArray(Charsets.UTF_8)),
    )

  companion object {
    /** The same limits as `WIDGET_LIMITS` in widget.ts. */
    const val HTML_LIMIT = 50_000
    const val HOSTS_LIMIT = 20
    /** `WIDGET_DOMAIN` of widget.ts. `.invalid` never resolves, so no request to it leaves the phone. */
    const val DOMAIN = "widget.florb.invalid"

    /** `WIDGET_TILE_ORIGIN` of widget.ts. */
    const val TILE_ORIGIN = "https://tile.$DOMAIN"

    /**
     * The widget of the tile [itemId] on the grid pane [paneId] in the bundled pages' data [launcherData], or null. The
     * server does not check the inside of `appData`, so a tile that breaks a rule gives null; the grid page then shows
     * that its data is broken (model.ts).
     */
    fun tile(launcherData: JSONObject?, paneId: String, itemId: String): Widget? =
      try {
        findTile(launcherData, paneId, itemId)
      } catch (_: IllegalArgumentException) {
        null
      } catch (_: org.json.JSONException) {
        null
      }

    private fun findTile(launcherData: JSONObject?, paneId: String, itemId: String): Widget? {
      val items = (launcherData?.optJSONObject("pane:$paneId") ?: launcherData?.optJSONObject("canvas:$paneId"))?.optJSONArray("items") ?: return null
      for (index in 0 until items.length()) {
        val item = items.optJSONObject(index) ?: continue
        val tile = item.optJSONObject("tile") ?: continue
        if (item.optString("id") != itemId || tile.optString("kind") != "widget") continue
        val widget = tile.getJSONObject("widget")
        val hosts = widget.getJSONArray("hosts")
        return Widget(widget.getString("html"), (0 until hosts.length()).map { hosts.getString(it) })
      }
      return null
    }

    /** The origin of the widget pane [paneId]: one per pane, so each keeps its own storage. */
    fun origin(paneId: String): String {
      val hash = MessageDigest.getInstance("SHA-256").digest(paneId.toByteArray(Charsets.UTF_8))
      return "https://w${hash.take(10).joinToString("") { "%02x".format(it) }}.$DOMAIN"
    }

    /** The same rule as `isWidgetHost` in widget.ts. */
    fun isHost(pattern: String): Boolean {
      val host = pattern.removePrefix("*.")
      val own = listOf(Pane.LAUNCHER_HOST, DOMAIN)
      if (own.any { host == it || host.endsWith(".$it") || it.endsWith(".$host") }) return false
      return host.length <= 253 && host.split('.').all(::isLabel)
    }

    private fun isLabel(label: String): Boolean =
      label.length in 1..63 && label.all { it in 'a'..'z' || it in '0'..'9' || it == '-' } && !label.startsWith('-') && !label.endsWith('-')

    fun notFound(): WebResourceResponse = empty(404, "Not Found")

    private fun empty(status: Int, reason: String) =
      WebResourceResponse("text/plain", "utf-8", status, reason, mapOf("Cache-Control" to "no-store"), ByteArrayInputStream(ByteArray(0)))
  }
}
