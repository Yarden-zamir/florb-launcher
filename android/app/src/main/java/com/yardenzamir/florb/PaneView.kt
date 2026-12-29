package com.yardenzamir.florb

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.media.AudioManager
import android.net.Uri
import android.os.Message
import android.os.SystemClock
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.webkit.ScriptHandler
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import androidx.core.view.WindowInsetsCompat
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout
import org.json.JSONObject

/**
 * One [Pane] on the page map. Android's WebView keeps cookies and site storage on disk, so a sign-in survives
 * restarts.
 *
 * A widget pane ([Pane.widget], README R38) gets its page from [Widget.respond] on its own origin, with no bridge, and
 * draws on the wallpaper between the bars. A navigation away from it opens outside only after a tap.
 *
 * A launcher pane ([Pane.launcher]) also gets the launcher bridge ([LauncherBridge]), loads the bundled pages and the
 * icons through [LauncherAssets], and draws edge to edge on the wallpaper: no padding, a transparent background, and
 * the bar sizes in its state before the first load, so nothing moves after the first paint. It has no progress bar,
 * no pull to refresh, no zoom and no long-press text selection.
 *
 * The page reports where its content scrolls (`assets/pane/report.js`, [PageReport]) after each scroll, resize and DOM
 * change, so [LauncherPager] can leave those swipes to the page without waiting for the page at touch time. That report,
 * the theme colour, the status line and the picker are all that a page can say through `FlorbPage`.
 */
@SuppressLint("ViewConstructor", "SetJavaScriptEnabled")
class PaneView(
  context: Context,
  pane: Pane,
  /** The launcher side of the bridge, for a pane with `launcher: true`. */
  private val launcherHost: LauncherHost,
  private val owner: Owner,
) :
  LinearLayout(context), LauncherPager.SwipeContent {

  /** What a pane tells the screen that shows it. */
  interface Owner {
    fun onThemeColor(view: PaneView) = Unit

    /** The person allowed a host that the start page sent them to: add it to this page's app hosts. */
    fun onAllowHost(view: PaneView, host: String) = Unit

    /** The person picked a part of the page to hide: add the CSS selector to this page's hidden elements. */
    fun onHideElement(view: PaneView, selector: String) = Unit

    /** Picker mode ended. */
    fun onPickerDone() = Unit

    /** The page's renderer ended, so this view shows nothing any more: the owner destroys it and makes a new one. */
    fun onRendererGone(view: PaneView, crashed: Boolean)

    /** The page asks for files. True: [done] gets the answer once, null for a cancel. */
    fun onChooseFiles(view: PaneView, params: WebChromeClient.FileChooserParams, done: ValueCallback<Array<Uri>>): Boolean = false
  }

  /** Read on the WebView's network thread too ([PageClient.shouldInterceptRequest]). */
  @Volatile
  var pane: Pane = pane
    private set

  private val signInBar = label(14f, Color.WHITE, INK)
  private val progress = ProgressBar(context, null, android.R.attr.progressBarStyleHorizontal)
  private val refresh = SwipeRefreshLayout(context)
  private val webView = WebView(context)
  /** The document-start scripts of the pane's own CSS and script ([applyCode]). Declared before `init`, which uses it. */
  private val codeHandlers = mutableListOf<ScriptHandler>()
  private val errorView = label(16f, INK, Color.WHITE)
  private val blockedView = LinearLayout(context)
  private val blockedText = label(16f, INK)
  private val allowButton = label(16f, Color.WHITE, BLUE)
  private val outsideButton = label(16f, BLUE, Color.parseColor("#eef1fb"))
  /** True once a page of this site showed. Before that, a jump outside means the start page itself went elsewhere. */
  private var shownPage = false
  private var blockedUri: Uri? = null
  private val pickerBar = LinearLayout(context)
  private val pickerLabel = label(14f, Color.WHITE)
  private var pickedSelector: String? = null
  var picking = false
    private set
  private val popups = mutableListOf<WebView>()
  /** True after a sign-in page. The next app page clears history, so Back does not return to the sign-in form. */
  private var signingIn = false

  /** The page colour behind the status bar, from the site's `theme-color`, else white. */
  var themeColor: Int = Color.WHITE
    private set

  /** The bridge of a launcher pane, else null. */
  val bridge: LauncherBridge?
  /** The portals of a launcher pane (README R68): a layer behind its WebView. Null for other panes. */
  val portals: PortalLayer? = if (pane.launcher) PortalLayer(context) { done -> whenDrawn(done) } else null
  private val assets = if (pane.launcher) LauncherAssets.loader(context) else null
  /** A launcher pane loads once it knows the bar sizes, so its first paint has them. */
  private var waitingForInsets = pane.launcher

  /**
   * The height that the collapsed page dots cover above the navigation bar, in pixels ([PageDotsView.overlayHeight]).
   * The dots float over the pane: a launcher pane gets it as `insets.dots` to keep clear of it; a website gets nothing.
   */
  var dotsHeight: Int = 0
    set(value) {
      if (field != value) {
        field = value
        ViewCompat.requestApplyInsets(this)
      }
    }

  /** The bar and keyboard sizes in CSS pixels (`Insets` of protocol.ts), for launcher panes. */
  var insets: JSONObject = NO_INSETS
    private set

  /** Areas that scroll, in WebView pixels. */
  private var scrollAreas: List<PageReport.Area> = emptyList()
  private val sound = PageSound()

  init {
    orientation = VERTICAL
    // Transparent before anything loads: a launcher pane or a widget never flashes white over the wallpaper.
    if (pane.onWallpaper) {
      themeColor = Color.TRANSPARENT
      webView.setBackgroundColor(Color.TRANSPARENT)
    }
    setBackgroundColor(themeColor)

    signInBar.apply {
      setPadding(dp(16), dp(10), dp(16), dp(10))
      visibility = GONE
      setOnClickListener {
        signingIn = false
        bridge?.refreshInit()
        webView.loadUrl(this@PaneView.pane.url)
      }
    }
    progress.apply {
      max = 100
      visibility = GONE
    }
    errorView.apply {
      gravity = Gravity.CENTER
      setPadding(dp(32), dp(32), dp(32), dp(32))
      visibility = GONE
      setOnClickListener {
        visibility = GONE
        bridge?.refreshInit()
        webView.reload()
      }
    }
    blockedView.apply {
      orientation = VERTICAL
      gravity = Gravity.CENTER
      setBackgroundColor(Color.WHITE)
      setPadding(dp(32), dp(32), dp(32), dp(32))
      visibility = GONE
      blockedText.gravity = Gravity.CENTER
      addView(blockedText, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
      for (button in listOf(allowButton, outsideButton)) {
        button.gravity = Gravity.CENTER
        button.setPadding(dp(16), dp(14), dp(16), dp(14))
        addView(button, LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(12) })
      }
      outsideButton.text = context.getString(R.string.pane_open_outside)
      allowButton.setOnClickListener {
        val host = blockedUri?.let { Pane.httpsHost(it.toString()) } ?: return@setOnClickListener
        visibility = GONE
        owner.onAllowHost(this@PaneView, host)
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
      PageContent(context).apply {
        portals?.let { addView(it, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT)) }
        addView(refresh, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        addView(errorView, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        addView(blockedView, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
      }
    pickerBar.apply {
      orientation = VERTICAL
      setBackgroundColor(INK)
      setPadding(dp(16), dp(10), dp(16), dp(10))
      visibility = GONE
      addView(pickerLabel, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
      val buttons = LinearLayout(context).apply { orientation = HORIZONTAL }
      fun button(label: Int, primary: Boolean, action: () -> Unit) =
        label(15f, if (primary) Color.parseColor("#10223f") else Color.WHITE, if (primary) Color.parseColor("#8fb8ff") else Color.parseColor("#3a3a3c")).apply {
          text = context.getString(label)
          gravity = Gravity.CENTER
          setPadding(dp(8), dp(12), dp(8), dp(12))
          setOnClickListener { action() }
          buttons.addView(this, LayoutParams(0, WRAP_CONTENT, 1f).apply { setMargins(dp(4), dp(8), dp(4), 0) })
        }
      button(R.string.picker_bigger, false) { webView.evaluateJavascript("window.__florbPicker && window.__florbPicker.parent()", null) }
      button(R.string.picker_hide, true) {
        val selector = pickedSelector ?: return@button
        pickedSelector = null
        owner.onHideElement(this@PaneView, selector)
        webView.evaluateJavascript("window.__florbPicker && window.__florbPicker.clear()", null)
        showPickerHint()
      }
      button(R.string.picker_done, false) { stopPicker() }
      addView(buttons, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
    }
    addView(signInBar, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
    addView(progress, LayoutParams(MATCH_PARENT, dp(3)))
    addView(content, LayoutParams(MATCH_PARENT, 0, 1f))
    addView(pickerBar, LayoutParams(MATCH_PARENT, WRAP_CONTENT))

    // Android draws the launcher edge to edge. A website keeps clear of the bars and the keyboard; a launcher pane
    // draws under them and gets their sizes.
    ViewCompat.setOnApplyWindowInsetsListener(this) { view, windowInsets ->
      if (this.pane.launcher) {
        onLauncherInsets(windowInsets)
      } else {
        // The page ends at the navigation bar, or above the keyboard when that is higher. The dots float over it.
        val bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        val keyboard = windowInsets.getInsets(WindowInsetsCompat.Type.ime())
        view.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, keyboard.bottom))
      }
      windowInsets
    }

    CookieManager.getInstance().setAcceptCookie(true)
    webView.settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = true
      allowFileAccess = false
      allowContentAccess = false
      setSupportMultipleWindows(true)
      // A widget opens a window only from a tap (onCreateWindow).
      javaScriptCanOpenWindowsAutomatically = pane.widget == null
    }
    webView.overScrollMode = OVER_SCROLL_NEVER
    if (pane.launcher) {
      webView.settings.apply {
        setSupportZoom(false)
        builtInZoomControls = false
        displayZoomControls = false
        // A web view takes Android's font size as its zoom. The bundled pages get `--font-scale` instead ([StartScripts]).
        if (pane.bundled) textZoom = 100
      }
      // No text selection, no callout menu, no long-press haptic: the page handles long presses itself.
      webView.isLongClickable = false
      webView.setOnLongClickListener { true }
      webView.isHapticFeedbackEnabled = false
      webView.isVerticalScrollBarEnabled = false
      webView.isHorizontalScrollBarEnabled = false
    }
    listenToPage()
    webView.webViewClient = PageClient()
    webView.webChromeClient = PageChromeClient()
    webView.setDownloadListener { url, _, _, _, _ -> openOutside(Uri.parse(url)) }
    applyPageSettings()
    bridge = if (pane.launcher) LauncherBridge(webView, pane, launcherHost).also { it.attach() } else null
    // After the bridge: a launcher pane's own script finds `window.florb` and `__florbInit`.
    applyCode()
    if (!waitingForInsets) webView.loadUrl(pane.url)
  }

  private fun onLauncherInsets(windowInsets: WindowInsetsCompat) {
    val density = resources.displayMetrics.density
    val bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
    val keyboard = windowInsets.getInsets(WindowInsetsCompat.Type.ime())
    val bottom = bars.bottom
    val next =
      JSONObject()
        .put("top", bars.top / density)
        .put("bottom", bottom / density)
        .put("left", bars.left / density)
        .put("right", bars.right / density)
        .put("ime", maxOf(0, keyboard.bottom - bottom) / density)
        .put("dots", dotsHeight / density)
    if (next.toString() == insets.toString() && !waitingForInsets) return
    insets = next
    val bridge = bridge ?: return
    bridge.send(BridgeMessages.event("insets").put("insets", next))
    bridge.stateChanged()
    if (waitingForInsets) {
      waitingForInsets = false
      bridge.refreshInit()
      webView.loadUrl(pane.url)
    }
  }

  /** Applies new pane settings. Loads the start page again only when it changed. */
  fun update(newPane: Pane) {
    require(newPane.launcher == pane.launcher && newPane.origin == pane.origin) { "Pane '${pane.id}' changed its origin or launcher flag: make a new view" }
    val reload = newPane.url != pane.url || newPane.desktopMode != pane.desktopMode || newPane.widget != pane.widget
    val rehide = newPane.hiddenElements != pane.hiddenElements
    val recode = newPane.css != pane.css || newPane.script != pane.script
    pane = newPane
    applyPageSettings()
    if (recode) applyCode()
    if (reload || recode) loadStart() else if (rehide) applyHiding()
  }

  /**
   * The pane's own CSS and script (README R35), at document start, only for the start page's origin. They take effect
   * with the next load. A WebView without document-start scripts shows a message instead of running them late.
   */
  @SuppressLint("RequiresFeature")
  private fun applyCode() {
    codeHandlers.forEach { it.remove() }
    codeHandlers.clear()
    val scripts = pane.codeScripts()
    if (scripts.isEmpty()) return
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
      context.toast("Update Android System WebView to use the CSS and script of ${pane.label}")
      return
    }
    scripts.forEach { codeHandlers += WebViewCompat.addDocumentStartJavaScript(webView, it, setOf(pane.origin)) }
  }

  /** Hides the picked parts of the page with a style sheet. An invalid selector skips only its own rule. */
  private fun applyHiding() {
    val selectors = org.json.JSONArray(pane.hiddenElements).toString()
    webView.evaluateJavascript(
      "(function(s){var o=document.getElementById('florb-hidden');if(o)o.remove();if(!s.length)return;" +
        "var e=document.createElement('style');e.id='florb-hidden';(document.head||document.documentElement).appendChild(e);" +
        "s.forEach(function(x){try{e.sheet.insertRule(x+'{display:none !important}',e.sheet.cssRules.length)}catch(_){}})})($selectors)",
      null,
    )
  }

  /** Picker mode: taps select parts of the page instead of acting on them. */
  fun startPicker() {
    picking = true
    pickedSelector = null
    showPickerHint()
    pickerBar.visibility = VISIBLE
    runScript("picker")
  }

  fun stopPicker() {
    if (!picking) return
    picking = false
    pickerBar.visibility = GONE
    webView.evaluateJavascript("window.__florbPicker && window.__florbPicker.stop()", null)
    owner.onPickerDone()
  }

  /** The text of `assets/pane/[name].js`. */
  private fun script(name: String): String = scripts.getOrPut(name) { context.assets.open("pane/$name.js").bufferedReader().use { it.readText() } }

  private fun runScript(name: String) {
    webView.evaluateJavascript(script(name), null)
  }

  private fun showPickerHint() {
    pickerLabel.text = context.getString(R.string.picker_hint)
  }

  /** Loads the start page again, for example after the person allowed a host. */
  fun loadStart() {
    shownPage = false
    blockedView.visibility = GONE
    if (waitingForInsets) return
    bridge?.refreshInit()
    webView.loadUrl(pane.url)
  }

  /**
   * The start page sent the person to [uri], outside this page's hosts, before anything showed. Opening it outside
   * would leave a blank page, so ask instead: allow the host here, or open it in the browser.
   */
  private fun showBlocked(uri: Uri) {
    val host = Pane.httpsHost(uri.toString()) ?: return
    blockedUri = uri
    blockedText.text = context.getString(R.string.pane_blocked, pane.label, host)
    allowButton.text = context.getString(R.string.pane_allow_host, host)
    blockedView.visibility = VISIBLE
  }

  private fun applyPageSettings() {
    signInBar.contentDescription = context.getString(R.string.pane_sign_in_bar_hint, pane.label)
    webView.settings.apply {
      userAgentString = if (pane.desktopMode) DESKTOP_USER_AGENT else null
      useWideViewPort = pane.desktopMode
      loadWithOverviewMode = pane.desktopMode
    }
  }

  /** Pull to refresh works only when no launcher page is above this one, because pulling down would show it. */
  fun setRefreshEnabled(enabled: Boolean) {
    refresh.isEnabled = enabled && !pane.onWallpaper
  }

  /** Goes back in the page history. Returns false at the start of the history. */
  fun goBack(): Boolean {
    if (!webView.canGoBack()) return false
    webView.goBack()
    return true
  }

  /**
   * Shows the keyboard for the field of the page that has the focus (a launcher pane's search). A focus from script
   * alone shows no keyboard in a WebView. Posted, so the WebView has its input connection for the field first.
   */
  fun showKeyboard() {
    webView.requestFocus()
    webView.post { WindowCompat.getInsetsController((context as Activity).window, webView).show(WindowInsetsCompat.Type.ime()) }
  }

  private var onScreen = true
  private var launcherOnScreen = true

  /**
   * A website pane that has no pixel on screen pauses (README R37): `onPause` stops its animations and media, and an
   * invisible WebView makes the page hidden for Chromium, which then draws nothing and slows its timers. It runs again
   * when the first pixel comes on screen, at the start of a drag. Launcher panes stay live: they are local, quiet and
   * can answer search. Revisit if a launcher website keeps the phone busy.
   */
  fun setOnScreen(visible: Boolean) {
    if (pane.launcher || visible == onScreen) return
    onScreen = visible
    webView.visibility = if (visible) VISIBLE else INVISIBLE
    applyRunning()
  }

  /** Another app or the lock screen covers the launcher: every page pauses, except a website that plays sound (README R37). */
  fun setLauncherOnScreen(next: Boolean) {
    if (next == launcherOnScreen) return
    launcherOnScreen = next
    applyRunning()
  }

  private fun applyRunning() {
    removeCallbacks(soundCheck)
    val runs = onScreen && (launcherOnScreen || playsSound())
    if (runs) webView.onResume() else webView.onPause()
    if (runs && !launcherOnScreen) postDelayed(soundCheck, PageSound.QUIET_MS)
  }

  /** Behind another app: the pane sleeps once its sound ended. */
  private val soundCheck = Guard.runnable("sound of a pane") { applyRunning() }

  private fun playsSound(): Boolean {
    val audio = context.getSystemService(AudioManager::class.java)
    return sound.keepsAwake(SystemClock.elapsedRealtime(), phonePlays = audio.activePlaybackConfigurations.isNotEmpty(), inCall = audio.mode != AudioManager.MODE_NORMAL)
  }

  /** Runs [done] once the WebView drew a frame with its page as it is now (README R49). */
  fun whenDrawn(done: () -> Unit) {
    webView.postVisualStateCallback(
      0,
      object : WebView.VisualStateCallback() {
        override fun onComplete(requestId: Long) = done()
      },
    )
  }

  fun destroy() {
    removeCallbacks(soundCheck)
    bridge?.destroy()
    popups.forEach { it.destroy() }
    popups.clear()
    webView.destroy()
  }

  /** The page's size in CSS pixels: the boxes of its portals stay inside it (README R68). */
  fun pageSize(): Pair<Float, Float> {
    val density = resources.displayMetrics.density
    return webView.width / density to webView.height / density
  }

  /**
   * The page and its portals (README R68). The page gets every touch. A touch that starts in a shown portal goes to the
   * portal too, while the page has no layer open: the pane takes taps and scrolls, the page keeps the long press.
   */
  private inner class PageContent(context: Context) : FrameLayout(context) {
    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
      if (portals?.endsEditing(event) == true) return true
      val toPortal = portals?.dispatchToPortal(event) ?: false
      return super.dispatchTouchEvent(event) || toPortal
    }
  }

  override fun takesSwipe(x: Float, y: Float, direction: LauncherPager.Direction): Boolean {
    // The WebView sits below the sign-in bar and progress bar, inside this view's padding.
    val webX = x - (refresh.parent as View).left
    val webY = y - (refresh.parent as View).top
    if (webX < 0 || webY < 0 || webX > webView.width || webY > webView.height) return false
    // A portal decides for its own area: its pane scrolls, or the pager turns the page.
    portals?.contentAt(webX, webY)?.let { (view, portalX, portalY) ->
      return if (view is LauncherPager.SwipeContent) view.takesSwipe(portalX, portalY, direction) else LauncherPager.scrollsAt(view, portalX, portalY, direction)
    }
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

  /** Every frame of the page finds `FlorbPage`, but [PageReport.parse] takes only the main frame's messages. */
  @SuppressLint("RequiresFeature")
  private fun listenToPage() {
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
    WebViewCompat.addWebMessageListener(webView, "FlorbPage", setOf("*")) { _, message, _, isMainFrame, _ ->
      Guard.run("report of pane ${pane.id}") {
        val text = if (message.type == WebMessageCompat.TYPE_STRING) message.data else null
        PageReport.parse(text, isMainFrame)?.let(::onReport)
      }
    }
    // Every frame: a player often sits in a frame of another site. The bundled pages play no sound.
    if (!pane.bundled && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) WebViewCompat.addDocumentStartJavaScript(webView, script("sound"), setOf("*"))
  }

  private fun onReport(report: PageReport) {
    when (report) {
      is PageReport.Sound -> sound.report(report.frame, report.playing, SystemClock.elapsedRealtime())
      is PageReport.Scroll -> {
        val scale = if (report.width > 0) webView.width / report.width else 0.0
        scrollAreas = report.areas.map { it.copy(left = it.left * scale, top = it.top * scale, right = it.right * scale, bottom = it.bottom * scale) }
      }
      is PageReport.Picked -> {
        if (!picking) return
        pickedSelector = report.selector
        pickerLabel.text = context.getString(R.string.picker_selected, report.label, report.size)
      }
      is PageReport.Glance -> {
        val url = webView.url ?: return
        if (pane.destination(url) == Pane.Destination.PAGE) launcherHost.glanceLine(pane, report.text.take(GlanceLines.TEXT_LIMIT * 4))
      }
      is PageReport.Theme -> {
        // A launcher pane or a widget stays transparent; the bars follow the wallpaper.
        val color = parseCssColor(report.color) ?: Color.WHITE
        if (pane.onWallpaper || color == themeColor) return
        themeColor = color
        setBackgroundColor(color)
        owner.onThemeColor(this)
      }
    }
  }

  private inner class PageClient : WebViewClient() {
    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
      val current = pane
      val url = request.url.toString()
      current.widget?.let { return it.respond(current.origin, url) }
      if (current.bundled && Pane.httpsOrigin(url) == Widget.TILE_ORIGIN) return widgetTile(request.url)
      val segments = request.url.pathSegments
      if (PrivateImages.isPrivate(request.url.host, segments)) {
        // Shortcut icons and contact photos (README R46): only for the bundled pages.
        val image = if (current.bundled) PrivateImages.parse(request.url.host, segments) else null
        return if (image == null) PrivateImages.notFound() else PrivateImages.respond(context, image)
      }
      return assets?.shouldInterceptRequest(request.url)
    }

    /** `TILE_ORIGIN/<pane id>/<item id>`: the page of a widget tile of the bundled grid, else nothing. */
    private fun widgetTile(uri: Uri): WebResourceResponse? {
      val segments = uri.pathSegments
      val widget = if (segments.size == 2) launcherHost.widgetTile(segments[0], segments[1]) else null
      return widget?.page() ?: Widget.notFound()
    }

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
      if (!request.isForMainFrame) return false
      if (pane.destination(request.url.toString()) != Pane.Destination.OUTSIDE) return false
      if (pane.widget != null) {
        // A widget never leaves its page, and opens a link outside only from a tap.
        if (request.hasGesture()) openOutside(request.url)
        return true
      }
      refresh.isRefreshing = false
      if (!shownPage && Pane.httpsHost(request.url.toString()) != null) {
        showBlocked(request.url)
      } else {
        openOutside(request.url)
      }
      return true
    }

    override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
      bridge?.forgetPage()
      errorView.visibility = GONE
      scrollAreas = emptyList()
      sound.pageGone()
      showAddress(url)
    }

    override fun onPageCommitVisible(view: WebView, url: String) {
      runScript("report")
      applyHiding()
    }

    override fun onPageFinished(view: WebView, url: String) {
      refresh.isRefreshing = false
      runScript("report")
      applyHiding()
      if (picking) runScript("picker")
    }

    override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
      if (pane.destination(url) != Pane.Destination.OUTSIDE) shownPage = true
      when (pane.destination(url)) {
        Pane.Destination.SIGN_IN -> signingIn = true
        Pane.Destination.PAGE ->
          if (signingIn) {
            signingIn = false
            view.clearHistory()
          }
        Pane.Destination.OUTSIDE -> Unit
      }
      showAddress(url)
    }

    /**
     * The page's renderer ended: a crash, or Android took its memory. Without a true answer, Android ends the whole
     * Home process, and a page that kills its renderer at each load makes Home restart in a loop (README R79).
     */
    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
      Diagnostics.record(Diagnostics.Tag.PANE, "pane ${pane.id}: its renderer ${if (detail.didCrash()) "crashed" else "was stopped by Android"}; a new view loads it")
      owner.onRendererGone(this@PaneView, detail.didCrash())
      return true
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
      if (request.isForMainFrame) {
        // The host only: the path and the query can hold private data.
        Diagnostics.record(Diagnostics.Tag.PANE, "pane ${pane.id}: ${request.url.host} did not load, error ${error.errorCode}")
        refresh.isRefreshing = false
        errorView.text = context.getString(R.string.pane_load_error, pane.label, error.description)
        errorView.visibility = VISIBLE
      }
    }
  }

  private inner class PageChromeClient : WebChromeClient() {
    override fun onProgressChanged(view: WebView, newProgress: Int) {
      progress.progress = newProgress
      progress.visibility = if (newProgress < 100 && !refresh.isRefreshing && !pane.onWallpaper) VISIBLE else GONE
    }

    /**
     * `target="_blank"` links and `window.open` land here. They open outside. The pop-up gets its address later
     * in some flows (Groceries' pay button sets it after the cart sync), so a hidden WebView waits for it.
     */
    override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
      if (pane.widget != null && !isUserGesture) return false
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

          /** The hidden pop-up only waits for an address: without a renderer it goes, and Home stays. */
          override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            popups.remove(view)
            view.post { view.destroy() }
            return true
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

    override fun onShowFileChooser(view: WebView, done: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean = owner.onChooseFiles(this@PaneView, params, done)

    override fun onCloseWindow(window: WebView) {
      popups.remove(window)
      window.destroy()
    }
  }

  /** Shows the address bar on sign-in pages, so the person sees the real site before they type a password. */
  private fun showAddress(url: String) {
    if (pane.destination(url) == Pane.Destination.SIGN_IN) {
      signInBar.text = context.getString(R.string.pane_sign_in_bar, Pane.httpsHost(url), pane.label)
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
      context.toast(R.string.pane_no_handler, uri.toString())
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
    // The page writes these too: no grant of a file of Florb, and no task tricks.
    parsed.flags = 0
    if (parsed.resolveActivity(context.packageManager) != null) return parsed
    val fallback = parsed.getStringExtra("browser_fallback_url")
    return if (fallback != null && Pane.httpsHost(fallback) != null) {
      Intent(Intent.ACTION_VIEW, Uri.parse(fallback)).addCategory(Intent.CATEGORY_BROWSABLE)
    } else {
      null
    }
  }

  private fun label(sizeSp: Float, ink: Int, background: Int = Color.TRANSPARENT) =
    TextView(context).apply {
      setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
      setTextColor(ink)
      setBackgroundColor(background)
    }

  companion object {
    /** `Insets` of protocol.ts before the window gave any. */
    val NO_INSETS: JSONObject = JSONObject().put("top", 0).put("bottom", 0).put("left", 0).put("right", 0).put("ime", 0).put("dots", 0)
    private const val INK = 0xFF1F1E1C.toInt()
    private const val BLUE = 0xFF3A63D6.toInt()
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

    private val scripts = mutableMapOf<String, String>()
  }
}
