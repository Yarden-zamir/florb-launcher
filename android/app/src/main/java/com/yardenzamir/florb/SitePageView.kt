package com.yardenzamir.florb

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Message
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout
import org.json.JSONArray
import org.json.JSONException

/**
 * One [SitePage] as a launcher page. Android's WebView keeps cookies and site storage on disk, so a sign-in
 * survives restarts.
 *
 * The page reports where its content scrolls ([SCROLL_REPORTER]) after each scroll, resize and DOM change, so
 * [LauncherPager] can leave those swipes to the page without waiting for the page at touch time. The only JavaScript
 * interface is that report and the theme colour: the page cannot call anything else in the launcher.
 */
@SuppressLint("ViewConstructor", "SetJavaScriptEnabled")
class SitePageView(
  context: Context,
  page: SitePage,
  private val onThemeColor: (SitePageView, Int) -> Unit,
  /** The person allowed a host that the start page sent them to: add it to this page's app hosts. */
  private val onAllowHost: (SitePageView, String) -> Unit,
) :
  LinearLayout(context), LauncherPager.SwipeContent {

  var page: SitePage = page
    private set

  private val signInBar = TextView(context)
  private val progress = ProgressBar(context, null, android.R.attr.progressBarStyleHorizontal)
  private val refresh = SwipeRefreshLayout(context)
  private val webView = WebView(context)
  private val errorView = TextView(context)
  private val blockedView = LinearLayout(context)
  private val blockedText = TextView(context)
  private val allowButton = TextView(context)
  private val outsideButton = TextView(context)
  /** True once a page of this site showed. Before that, a jump outside means the start page itself went elsewhere. */
  private var shownPage = false
  private var blockedUri: Uri? = null
  private val popups = mutableListOf<WebView>()
  /** True after a sign-in page. The next app page clears history, so Back does not return to the sign-in form. */
  private var signingIn = false

  /** The page colour behind the status bar, from the site's `theme-color`, else white. */
  var themeColor: Int = Color.WHITE
    private set

  /** Areas that scroll, in WebView pixels. Written on the JavaScript thread, read on the UI thread. */
  @Volatile private var scrollAreas: List<ScrollArea> = emptyList()

  private class ScrollArea(
    val left: Float,
    val top: Float,
    val right: Float,
    val bottom: Float,
    /** Index by [LauncherPager.Direction.ordinal]: the content can still move with a finger in that direction. */
    val takes: BooleanArray,
  )

  init {
    orientation = VERTICAL
    setBackgroundColor(themeColor)

    signInBar.apply {
      setBackgroundColor(Color.parseColor("#1f1e1c"))
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
      setPadding(dp(16), dp(10), dp(16), dp(10))
      visibility = GONE
      setOnClickListener {
        signingIn = false
        webView.loadUrl(this@SitePageView.page.url)
      }
    }
    progress.apply {
      max = 100
      visibility = GONE
    }
    errorView.apply {
      gravity = Gravity.CENTER
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
      setPadding(dp(32), dp(32), dp(32), dp(32))
      setBackgroundColor(Color.WHITE)
      setTextColor(Color.parseColor("#1f1e1c"))
      visibility = GONE
      setOnClickListener {
        visibility = GONE
        webView.reload()
      }
    }
    blockedView.apply {
      orientation = VERTICAL
      gravity = Gravity.CENTER
      setBackgroundColor(Color.WHITE)
      setPadding(dp(32), dp(32), dp(32), dp(32))
      visibility = GONE
      blockedText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
      blockedText.setTextColor(Color.parseColor("#1f1e1c"))
      blockedText.gravity = Gravity.CENTER
      addView(blockedText, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
      for (button in listOf(allowButton, outsideButton)) {
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
        button.gravity = Gravity.CENTER
        button.setPadding(dp(16), dp(14), dp(16), dp(14))
        addView(button, LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(12) })
      }
      allowButton.setTextColor(Color.WHITE)
      allowButton.setBackgroundColor(Color.parseColor("#3a63d6"))
      outsideButton.setTextColor(Color.parseColor("#3a63d6"))
      outsideButton.setBackgroundColor(Color.parseColor("#eef1fb"))
      outsideButton.text = context.getString(R.string.site_page_open_outside)
      allowButton.setOnClickListener {
        val host = blockedUri?.let { SitePage.httpsHost(it.toString()) } ?: return@setOnClickListener
        visibility = GONE
        onAllowHost(this@SitePageView, host)
      }
      outsideButton.setOnClickListener {
        blockedUri?.let(::openOutside)
      }
    }
    refresh.apply {
      addView(webView, LayoutParams(MATCH_PARENT, MATCH_PARENT))
      setOnRefreshListener { webView.reload() }
      // The web page decides whether it is at its top, also when an inner element scrolls.
      setOnChildScrollUpCallback { _, _ -> webView.scrollY > 0 }
      isEnabled = false
    }
    val content =
      FrameLayout(context).apply {
        addView(refresh, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        addView(errorView, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        addView(blockedView, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
      }
    addView(signInBar, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
    addView(progress, LayoutParams(MATCH_PARENT, dp(3)))
    addView(content, LayoutParams(MATCH_PARENT, 0, 1f))

    // Android draws the launcher edge to edge. Keep the page clear of the bars and the keyboard.
    ViewCompat.setOnApplyWindowInsetsListener(this) { view, insets ->
      val bars =
        insets.getInsets(
          WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
        )
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      insets
    }

    CookieManager.getInstance().setAcceptCookie(true)
    webView.settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = true
      allowFileAccess = false
      allowContentAccess = false
      setSupportMultipleWindows(true)
      javaScriptCanOpenWindowsAutomatically = true
    }
    webView.overScrollMode = OVER_SCROLL_NEVER
    webView.addJavascriptInterface(PageBridge(), "FlorbPage")
    webView.webViewClient = PageClient()
    webView.webChromeClient = PageChromeClient()
    webView.setDownloadListener { url, _, _, _, _ -> openOutside(Uri.parse(url)) }
    applyPageSettings()
    webView.loadUrl(page.url)
  }

  /** Applies new site settings. Loads the start page again only when it changed. */
  fun update(newPage: SitePage) {
    val reload = newPage.url != page.url || newPage.desktopMode != page.desktopMode
    page = newPage
    applyPageSettings()
    if (reload) loadStart()
  }

  /** Loads the start page again, for example after the person allowed a host. */
  fun loadStart() {
    shownPage = false
    blockedView.visibility = GONE
    webView.loadUrl(page.url)
  }

  /**
   * The start page sent the person to [uri], outside this page's hosts, before anything showed. Opening it outside
   * would leave a blank page, so ask instead: allow the host here, or open it in the browser.
   */
  private fun showBlocked(uri: Uri) {
    val host = SitePage.httpsHost(uri.toString()) ?: return
    blockedUri = uri
    blockedText.text = context.getString(R.string.site_page_blocked, page.label, host)
    allowButton.text = context.getString(R.string.site_page_allow_host, host)
    blockedView.visibility = VISIBLE
  }

  private fun applyPageSettings() {
    signInBar.contentDescription = context.getString(R.string.site_page_sign_in_bar_hint, page.label)
    webView.settings.apply {
      userAgentString = if (page.desktopMode) DESKTOP_USER_AGENT else null
      useWideViewPort = page.desktopMode
      loadWithOverviewMode = page.desktopMode
    }
  }

  /** Pull to refresh works only when no launcher page is above this one, because pulling down would show it. */
  fun setRefreshEnabled(enabled: Boolean) {
    refresh.isEnabled = enabled
  }

  /** Goes back in the page history. Returns false at the start of the history. */
  fun goBack(): Boolean {
    if (!webView.canGoBack()) return false
    webView.goBack()
    return true
  }

  fun flushCookies() {
    CookieManager.getInstance().flush()
  }

  fun destroy() {
    popups.forEach { it.destroy() }
    popups.clear()
    webView.destroy()
  }

  override fun takesSwipe(x: Float, y: Float, direction: LauncherPager.Direction): Boolean {
    // The WebView sits below the sign-in bar and progress bar, inside this view's padding.
    val webX = x - (refresh.parent as View).left
    val webY = y - (refresh.parent as View).top
    if (webX < 0 || webY < 0 || webX > webView.width || webY > webView.height) return false
    val pageScrolls =
      when (direction) {
        LauncherPager.Direction.FINGER_LEFT -> webView.canScrollHorizontally(1)
        LauncherPager.Direction.FINGER_RIGHT -> webView.canScrollHorizontally(-1)
        LauncherPager.Direction.FINGER_UP -> webView.canScrollVertically(1)
        LauncherPager.Direction.FINGER_DOWN -> webView.canScrollVertically(-1)
      }
    if (pageScrolls) return true
    return scrollAreas.any { area ->
      webX >= area.left && webX <= area.right && webY >= area.top && webY <= area.bottom && area.takes[direction.ordinal]
    }
  }

  private inner class PageBridge {
    /**
     * [areasJson]: `[[left, top, right, bottom, fingerLeft, fingerRight, fingerUp, fingerDown], ...]` in CSS pixels
     * of a viewport [viewportWidth] CSS pixels wide. Malformed input clears the areas.
     */
    @JavascriptInterface
    fun scrollAreas(viewportWidth: Double, areasJson: String) {
      val scale = if (viewportWidth > 0) webView.width / viewportWidth else 0.0
      scrollAreas =
        try {
          val list = JSONArray(areasJson)
          (0 until minOf(list.length(), MAX_AREAS)).map { index ->
            val item = list.getJSONArray(index)
            ScrollArea(
              left = (item.getDouble(0) * scale).toFloat(),
              top = (item.getDouble(1) * scale).toFloat(),
              right = (item.getDouble(2) * scale).toFloat(),
              bottom = (item.getDouble(3) * scale).toFloat(),
              takes = BooleanArray(4) { item.getInt(4 + it) == 1 },
            )
          }
        } catch (_: JSONException) {
          emptyList()
        }
    }

    /** [color]: the CSS colour of `<meta name="theme-color">`, or ''. */
    @JavascriptInterface
    fun themeColor(color: String) {
      val parsed = parseCssColor(color) ?: Color.WHITE
      post {
        if (parsed != themeColor) {
          themeColor = parsed
          setBackgroundColor(parsed)
          onThemeColor(this@SitePageView, parsed)
        }
      }
    }
  }

  private inner class PageClient : WebViewClient() {
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
      if (!request.isForMainFrame) return false
      if (page.destination(request.url.toString()) != SitePage.Destination.OUTSIDE) return false
      refresh.isRefreshing = false
      if (!shownPage && SitePage.httpsHost(request.url.toString()) != null) {
        showBlocked(request.url)
      } else {
        openOutside(request.url)
      }
      return true
    }

    override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
      errorView.visibility = GONE
      scrollAreas = emptyList()
      showAddress(url)
    }

    override fun onPageCommitVisible(view: WebView, url: String) {
      view.evaluateJavascript(SCROLL_REPORTER, null)
    }

    override fun onPageFinished(view: WebView, url: String) {
      refresh.isRefreshing = false
      view.evaluateJavascript(SCROLL_REPORTER, null)
    }

    override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
      if (page.destination(url) != SitePage.Destination.OUTSIDE) shownPage = true
      when (page.destination(url)) {
        SitePage.Destination.SIGN_IN -> signingIn = true
        SitePage.Destination.PAGE ->
          if (signingIn) {
            signingIn = false
            view.clearHistory()
          }
        SitePage.Destination.OUTSIDE -> Unit
      }
      showAddress(url)
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
      if (request.isForMainFrame) {
        refresh.isRefreshing = false
        errorView.text = context.getString(R.string.site_page_load_error, page.label, error.description)
        errorView.visibility = VISIBLE
      }
    }
  }

  private inner class PageChromeClient : WebChromeClient() {
    override fun onProgressChanged(view: WebView, newProgress: Int) {
      progress.progress = newProgress
      progress.visibility = if (newProgress < 100 && !refresh.isRefreshing) VISIBLE else GONE
    }

    /**
     * `target="_blank"` links and `window.open` land here. They open outside. The pop-up gets its address later
     * in some flows (Groceries' pay button sets it after the cart sync), so a hidden WebView waits for it.
     */
    override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
      val popup = WebView(context)
      popup.webViewClient =
        object : WebViewClient() {
          override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            finish(view, request.url)
            return true
          }

          override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
            if (url != "about:blank") finish(view, Uri.parse(url))
          }

          private fun finish(view: WebView, uri: Uri) {
            openOutside(uri)
            popups.remove(view)
            view.post { view.destroy() }
          }
        }
      popups.add(popup)
      (resultMsg.obj as WebView.WebViewTransport).webView = popup
      resultMsg.sendToTarget()
      return true
    }

    override fun onCloseWindow(window: WebView) {
      popups.remove(window)
      window.destroy()
    }
  }

  /** Shows the address bar on sign-in pages, so the person sees the real site before they type a password. */
  private fun showAddress(url: String) {
    if (page.destination(url) == SitePage.Destination.SIGN_IN) {
      signInBar.text = context.getString(R.string.site_page_sign_in_bar, SitePage.httpsHost(url), page.label)
      signInBar.visibility = VISIBLE
    } else {
      signInBar.visibility = GONE
    }
  }

  private fun openOutside(uri: Uri) {
    val intent =
      when (uri.scheme?.lowercase()) {
        "intent" -> browsableIntent(uri) ?: return
        null, "javascript", "file", "content", "data", "about", "blob" -> return
        // Web links, and links of other apps, for example the t3-thread link in Groceries.
        else -> Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)
      }
    try {
      context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: ActivityNotFoundException) {
      Toast.makeText(context, context.getString(R.string.site_page_no_handler, uri.toString()), Toast.LENGTH_LONG).show()
    }
  }

  /** Handles `intent://` links like Chrome: only browsable activities, no fixed component, then `browser_fallback_url`. */
  private fun browsableIntent(uri: Uri): Intent? {
    val parsed =
      try {
        Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME)
      } catch (_: java.net.URISyntaxException) {
        return null
      }
    parsed.addCategory(Intent.CATEGORY_BROWSABLE)
    parsed.component = null
    parsed.selector = null
    if (parsed.resolveActivity(context.packageManager) != null) return parsed
    val fallback = parsed.getStringExtra("browser_fallback_url")
    return if (fallback != null && SitePage.httpsHost(fallback) != null) {
      Intent(Intent.ACTION_VIEW, Uri.parse(fallback)).addCategory(Intent.CATEGORY_BROWSABLE)
    } else {
      null
    }
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()

  companion object {
    private const val MAX_AREAS = 64
    private const val DESKTOP_USER_AGENT =
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36"

    /** `#rgb`, `#rrggbb` or `rgb(r, g, b)`; null for anything else. */
    fun parseCssColor(css: String): Int? {
      val value = css.trim().lowercase()
      try {
        if (value.startsWith("#") && (value.length == 4 || value.length == 7)) {
          val hex = if (value.length == 4) value.drop(1).map { "$it$it" }.joinToString("") else value.drop(1)
          return Color.parseColor("#$hex")
        }
        if (value.startsWith("rgb")) {
          val parts = value.substringAfter("(").substringBefore(")").split(",").map { it.trim() }
          if (parts.size >= 3) return Color.rgb(parts[0].toInt(), parts[1].toInt(), parts[2].toInt())
        }
      } catch (_: IllegalArgumentException) {
        return null
      }
      return null
    }

    /**
     * Reports the areas of the page that scroll, or that handle their own drags (`touch-action: none`), with the
     * swipe directions that they can still take, and the theme colour. It scans for such elements on load and on
     * DOM changes, and measures them again after every scroll and resize, at most once per frame.
     */
    private const val SCROLL_REPORTER = """(function () {
  if (window.__florbPage || !window.FlorbPage) return;
  window.__florbPage = true;
  var candidates = [];
  var frame = 0;
  var scanTimer = 0;
  function scrolls(value) { return value === 'auto' || value === 'scroll'; }
  function scan() {
    var all = document.getElementsByTagName('*');
    candidates = [];
    for (var i = 0; i < all.length; i++) {
      var style = getComputedStyle(all[i]);
      if (scrolls(style.overflowX) || scrolls(style.overflowY) || style.touchAction === 'none') candidates.push(all[i]);
    }
    var meta = document.querySelector('meta[name="theme-color"]');
    window.FlorbPage.themeColor(meta ? meta.getAttribute('content') || '' : '');
    report();
  }
  function report() {
    frame = 0;
    var areas = [];
    for (var i = 0; i < candidates.length && areas.length < 64; i++) {
      var el = candidates[i];
      if (!el.isConnected || el === document.documentElement || el === document.body) continue;
      var r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.bottom < 0 || r.top > innerHeight) continue;
      var style = getComputedStyle(el);
      var left = false, right = false, up = false, down = false;
      if (style.touchAction === 'none') {
        left = right = up = down = true;
      } else {
        // An end counts as reached within 8 pixels, because scroll snapping can leave a few pixels there.
        var maxX = el.scrollWidth - el.clientWidth;
        if (scrolls(style.overflowX) && maxX > 8) {
          var rtl = style.direction === 'rtl';
          var low = rtl ? -maxX : 0, high = rtl ? 0 : maxX;
          // A finger moving left shows more content on the right.
          left = el.scrollLeft < high - 8;
          right = el.scrollLeft > low + 8;
        }
        var maxY = el.scrollHeight - el.clientHeight;
        if (scrolls(style.overflowY) && maxY > 8) {
          up = el.scrollTop < maxY - 8;
          down = el.scrollTop > 8;
        }
      }
      if (left || right || up || down) {
        areas.push([r.left, r.top, r.right, r.bottom, left ? 1 : 0, right ? 1 : 0, up ? 1 : 0, down ? 1 : 0]);
      }
    }
    window.FlorbPage.scrollAreas(innerWidth, JSON.stringify(areas));
  }
  function soon() { if (!frame) frame = requestAnimationFrame(report); }
  function rescan() { clearTimeout(scanTimer); scanTimer = setTimeout(scan, 150); }
  addEventListener('scroll', soon, { capture: true, passive: true });
  addEventListener('resize', rescan);
  new MutationObserver(rescan).observe(document.documentElement, {
    subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'open', 'hidden', 'content']
  });
  scan();
})();"""
  }
}
