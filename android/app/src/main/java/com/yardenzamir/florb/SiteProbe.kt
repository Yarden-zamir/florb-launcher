package com.yardenzamir.florb

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.net.http.SslError
import android.os.Handler
import android.os.Looper
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.util.concurrent.Executors
import javax.net.ssl.HttpsURLConnection
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The live preview of the add sheet (README R61): the site in a WebView like a pane (mobile layout, the cookies of the
 * panes), with no bridge and no JavaScript interface. It follows redirects in the main frame and reports each step as
 * `SitePreview` of web/launcher/src/protocol.ts: the hosts that the start page went through, errors, the title, the
 * theme colour and the best icon. It never opens another app: an address that is not https stops the load.
 */
@SuppressLint("SetJavaScriptEnabled", "ViewConstructor")
class SiteProbe(context: Context, private val onChange: (JSONObject) -> Unit) {
  val view = WebView(context)
  private val main = Handler(Looper.getMainLooper())
  private var state = Probe(null)

  /** What the probe knows so far. Replaced, never changed in place. */
  private data class Probe(
    val start: String?,
    val finalUrl: String? = null,
    val hosts: List<String> = emptyList(),
    val title: String? = null,
    val themeColor: String? = null,
    val icon: String? = null,
    val manifestName: String? = null,
    val error: String? = null,
    val done: Boolean = false,
  )

  init {
    view.setBackgroundColor(Color.WHITE)
    view.settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = true
      allowFileAccess = false
      allowContentAccess = false
      setSupportMultipleWindows(false)
      javaScriptCanOpenWindowsAutomatically = false
    }
    view.isFocusable = false
    view.webViewClient = Client()
    view.webChromeClient =
      object : WebChromeClient() {
        override fun onReceivedTitle(view: WebView, title: String?) = update { it.copy(title = SiteMeta.cleanTitle(title)) }
      }
  }

  fun load(url: String) {
    state = Probe(url, hosts = listOfNotNull(Pane.httpsHost(url)))
    publish()
    view.stopLoading()
    view.loadUrl(url)
  }

  fun destroy() {
    view.stopLoading()
    view.destroy()
  }

  private fun update(change: (Probe) -> Probe) {
    val next = change(state)
    if (next != state) {
      state = next
      publish()
    }
  }

  private fun publish() {
    val probe = state
    val start = probe.start ?: return
    onChange(
      JSONObject()
        .put("url", start)
        .put("finalUrl", probe.finalUrl ?: JSONObject.NULL)
        .put("hosts", JSONArray(probe.hosts))
        .put("title", probe.title ?: JSONObject.NULL)
        .put("name", probe.manifestName ?: JSONObject.NULL)
        .put("themeColor", probe.themeColor ?: JSONObject.NULL)
        .put("icon", probe.icon ?: JSONObject.NULL)
        .put("error", probe.error ?: JSONObject.NULL)
        .put("done", probe.done)
    )
  }

  private inner class Client : WebViewClient() {
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
      if (!request.isForMainFrame) return false
      val url = request.url.toString()
      val host = Pane.httpsHost(url)
      if (host == null) {
        update { it.copy(error = "The site sent you to ${request.url.scheme}: addresses, which a pane does not load", done = true) }
        return true
      }
      return false
    }

    override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
      val host = Pane.httpsHost(url) ?: return
      update { it.copy(finalUrl = url, hosts = if (it.hosts.lastOrNull() == host) it.hosts else (it.hosts + host).takeLast(HOSTS_KEPT), done = false) }
    }

    override fun onPageFinished(view: WebView, url: String) {
      val start = state.start ?: return
      if (Pane.httpsHost(url) == null) return
      view.evaluateJavascript(META_SCRIPT) { result -> onMeta(start, url, result) }
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
      if (request.isForMainFrame) update { it.copy(error = "The page did not load: ${error.description}", done = true) }
    }

    override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
      if (request.isForMainFrame && response.statusCode >= 400) update { it.copy(error = "The site answered ${response.statusCode} ${response.reasonPhrase.orEmpty()}".trim()) }
    }

    @SuppressLint("WebViewClientOnReceivedSslError")
    override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
      handler.cancel()
      update { it.copy(error = "The site's certificate is not valid", done = true) }
    }

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
      update { it.copy(error = "The page stopped", done = true) }
      return true
    }
  }

  /** The page's own data from [META_SCRIPT], then its manifest off the main thread. */
  private fun onMeta(start: String, url: String, result: String?) {
    val meta =
      try {
        JSONObject(JSONTokener(result ?: "null").nextValue() as? String ?: return)
      } catch (_: JSONException) {
        return
      }
    val icons = SiteMeta.pageIcons(meta.optJSONArray("icons"))
    val manifest = (meta.opt("manifest") as? String)?.takeIf(BridgeMessages::isHttpsAddress)
    val pageColor = SiteMeta.color(meta.opt("themeColor") as? String)
    update { it.copy(title = SiteMeta.cleanTitle(meta.opt("title") as? String) ?: it.title, themeColor = pageColor ?: it.themeColor) }
    network.execute {
      val fromManifest = manifest?.let { fetchManifest(it) }
      val best = SiteMeta.bestIcon((fromManifest?.icons ?: emptyList()) + icons) ?: SiteMeta.favicon(url)
      main.post {
        if (state.start != start) return@post
        update {
          it.copy(
            icon = best,
            themeColor = it.themeColor ?: fromManifest?.themeColor,
            manifestName = fromManifest?.name,
            done = true,
          )
        }
      }
    }
  }

  private fun fetchManifest(address: String): SiteMeta.Manifest? {
    return try {
      val connection = URL(address).openConnection() as? HttpsURLConnection ?: return null
      connection.connectTimeout = TIMEOUT_MS
      connection.readTimeout = TIMEOUT_MS
      connection.instanceFollowRedirects = true
      connection.setRequestProperty("Accept", "application/manifest+json, application/json")
      try {
        if (connection.responseCode != HttpURLConnection.HTTP_OK || connection.url.protocol != "https") return null
        val text = connection.inputStream.use { stream -> String(stream.readUpTo(MANIFEST_LIMIT), Charsets.UTF_8) }
        SiteMeta.manifest(text, URI(connection.url.toString()))
      } finally {
        connection.disconnect()
      }
    } catch (_: Exception) {
      // No manifest, or one that does not read: the page's own icons serve.
      null
    }
  }

  companion object {
    private const val TIMEOUT_MS = 5000
    private const val MANIFEST_LIMIT = 200_000
    private const val HOSTS_KEPT = 10
    private val network = Executors.newSingleThreadExecutor()

    /** Reads the page: no change to it. A site can put anything here, so [SiteMeta] checks every value. */
    private const val META_SCRIPT =
      "(function(){var q=function(s){return Array.prototype.slice.call(document.querySelectorAll(s))};" +
        "var icons=q('link[rel~=\"icon\"],link[rel~=\"apple-touch-icon\"],link[rel~=\"apple-touch-icon-precomposed\"]').slice(0,30)" +
        ".map(function(l){return {href:l.href,sizes:l.getAttribute('sizes')||'',rel:l.rel}});" +
        "var m=document.querySelector('link[rel=\"manifest\"]');var t=document.querySelector('meta[name=\"theme-color\"]');" +
        "return JSON.stringify({title:document.title,icons:icons,manifest:m?m.href:null,themeColor:t?t.getAttribute('content'):null})})()"
  }
}

/** The checks and choices of [SiteProbe]. No Android types, so JVM tests cover it (SheetMessagesTest.kt). */
object SiteMeta {
  data class Icon(val url: String, val size: Int, val source: Source)

  /** Where an icon came from. A manifest icon and an apple-touch-icon are made for a home screen; a favicon is not. */
  enum class Source { MANIFEST, TOUCH, PAGE }

  data class Manifest(val name: String?, val themeColor: String?, val icons: List<Icon>)

  /** A title for the name field: one line of at most [BridgeMessages.LABEL_LIMIT] characters, or null. */
  fun cleanTitle(title: String?): String? =
    title?.filter { it >= ' ' }?.trim()?.take(BridgeMessages.LABEL_LIMIT)?.trim()?.takeIf { it.isNotEmpty() }

  /** `#rgb` or `#rrggbb`, lower-case, or null. */
  fun color(value: String?): String? {
    val text = value?.trim()?.lowercase() ?: return null
    val hex = text.removePrefix("#")
    return if (text.startsWith("#") && (hex.length == 3 || hex.length == 6) && hex.all { it in '0'..'9' || it in 'a'..'f' }) text else null
  }

  /** The largest size of a `sizes` value ("48x48 96x96", "any"), or 0. */
  fun size(sizes: String): Int =
    sizes.split(' ').mapNotNull { part ->
      if (part.equals("any", ignoreCase = true)) 512 else part.lowercase().split('x').takeIf { it.size == 2 }?.let { (w, h) -> minOf(w.toIntOrNull() ?: 0, h.toIntOrNull() ?: 0) }
    }.maxOrNull() ?: 0

  /** The icons of the page's `<link>` elements, https only. */
  fun pageIcons(list: JSONArray?): List<Icon> =
    (0 until (list?.length() ?: 0)).mapNotNull { index ->
      val item = list?.optJSONObject(index) ?: return@mapNotNull null
      val href = item.opt("href") as? String ?: return@mapNotNull null
      if (!BridgeMessages.isHttpsAddress(href)) return@mapNotNull null
      val touch = (item.opt("rel") as? String).orEmpty().contains("apple-touch-icon")
      Icon(href, size(item.optString("sizes")).takeIf { it > 0 } ?: if (touch) 180 else 16, if (touch) Source.TOUCH else Source.PAGE)
    }

  /** The parts of a web app manifest that the sheet uses. Icon addresses resolve against [base]; only https stays. */
  fun manifest(text: String, base: URI): Manifest? {
    val json =
      try {
        JSONTokener(text).nextValue() as? JSONObject ?: return null
      } catch (_: JSONException) {
        return null
      }
    val icons = json.optJSONArray("icons")
    val list =
      (0 until (icons?.length() ?: 0)).mapNotNull { index ->
        val icon = icons?.optJSONObject(index) ?: return@mapNotNull null
        val purpose = icon.optString("purpose", "any").split(' ')
        if ("any" !in purpose) return@mapNotNull null
        val src = icon.opt("src") as? String ?: return@mapNotNull null
        val url =
          try {
            base.resolve(src.trim()).toString()
          } catch (_: IllegalArgumentException) {
            return@mapNotNull null
          }
        if (!BridgeMessages.isHttpsAddress(url)) return@mapNotNull null
        Icon(url, size(icon.optString("sizes")), Source.MANIFEST)
      }
    val name = cleanTitle((json.opt("short_name") as? String) ?: (json.opt("name") as? String))
    return Manifest(name, color(json.opt("theme_color") as? String), list)
  }

  /**
   * The best icon for a home screen: the largest icon of 96 px or more from the manifest or an apple-touch-icon, else
   * the largest of the rest. Null when there is none.
   */
  fun bestIcon(icons: List<Icon>): String? {
    val made = icons.filter { it.source != Source.PAGE && it.size >= 96 }
    return (made.ifEmpty { icons }).maxByOrNull { it.size }?.url
  }

  /** `/favicon.ico` of the page's origin, the address that browsers try last. */
  fun favicon(url: String): String? = Pane.httpsOrigin(url)?.let { "$it/favicon.ico" }
}
