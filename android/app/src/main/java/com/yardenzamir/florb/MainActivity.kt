package com.yardenzamir.florb

import android.app.WallpaperManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.LauncherApps
import android.graphics.Color
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.CookieManager
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.core.graphics.ColorUtils
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.Arguments
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.yardenzamir.florb.BridgeMessages.Refused
import com.yardenzamir.florb.BridgeMessages.Request
import com.yardenzamir.florb.apps.AppPlatform
import java.lang.ref.WeakReference
import java.util.concurrent.Executors
import kotlin.system.exitProcess
import org.json.JSONArray
import org.json.JSONObject

/**
 * The launcher. Its content is a native [LauncherPager] with one [PaneView] per pane of the configuration. The app
 * grids and the app list are panes of the bundled web app.
 *
 * This class owns the views, which layout shows, and what the person sees of it. [LauncherRequests] answers the launcher
 * pages, [PhoneActions] opens what they ask for, [LauncherActions] runs Florb actions, [PortalBoard] places portals and
 * [Carries] owns a drag from the app list.
 */
class MainActivity : ReactActivity(), LauncherPager.Listener, LauncherHost, MiniPane.Listener, PaneView.Owner {

  private var pager: LauncherPager? = null
  private var dots: PageDotsView? = null
  /** Where each pane's one view shows: its map cell, the park (off-map panes) or the mini pane (README R56, R57). */
  private var host: PaneHost? = null
  private var mini: MiniPane? = null
  private var undoBar: UndoBar? = null
  /** The card with the way to the settings, while it shows ([showWaysOut]). */
  private var waysOut: NoticeCard? = null
  /**
   * True when [onPause] closed a mini pane. Android pauses the launcher before it delivers the Home button
   * ([onNewIntent]), so Home finds the card closed already; this tells it that Home closed a card.
   */
  private var miniClosedOnPause = false
  /**
   * The pane in the card that just started a screen of its own (Android's bind dialog, a widget's setup screen, a
   * permission dialog): the card stays open over that screen and shows again on the return (README R72).
   */
  private var miniScreenOf: String? = null
  /** The map cells with a pixel on screen ([onPagesOnScreen]). */
  private var onScreenCells: Set<Pair<Int, Int>> = emptySet()
  /** Replaced, never changed in place. Read on WebView network threads too ([widgetTile]). */
  @Volatile
  var config = LauncherConfig.FALLBACK
    private set
  /** The stored layout; [config] is this layout in the focus mode that is on (README R81, [FocusModes]). */
  var storedConfig = LauncherConfig.FALLBACK
    private set
  private var stopFocus: (() -> Unit)? = null
  private var focusProblem: String? = null
  private var applyingModes = false
  /** The views of panes that the phone cannot read (README R67). */
  private val problemViews = mutableMapOf<String, PaneProblemView>()
  private val views = mutableMapOf<String, PaneView>()
  /** A picture of the window for the return from another app (README R49). */
  private val cover by lazy { ReturnCover(window, checkNotNull(pager?.parent as? View) { "The cover needs the launcher views" }) }
  /** Android widget panes (README R44). Made on first use: [setContentView] runs inside `super.onCreate`. */
  private val appWidgets by lazy { AppWidgets(this, ::storeAppWidgetGrid, ::screenOfPane).also { lifecycle.addObserver(it) } }
  private val phone by lazy { PhoneActions(this, ::searchPolicy) }
  private val requests by lazy { LauncherRequests(this, phone) }
  private val actions = LauncherActions(this)
  private val files = FileChooser(this)
  val carries = Carries(this)
  private var portals: PortalBoard? = null
  private val locks = PageLocks()
  private var picking = false
  private var shownPane: String? = null
  /** False while another app or the lock screen covers the launcher: no page runs then (README R37). */
  private var started = false
  /** True from the resume until the stop. After [onNewIntent], so a page that Home leaves never hears that it shows. */
  private var inFront = false
  private val rendererCrashes = RendererCrashes()
  /** A website ended the renderer again and again: the websites stay closed until the person opens them (README R79). */
  private var websitesClosed = false
  /** Panes lost their views with the renderer, and [applyConfig] must make new ones. */
  private var viewsMissing = false
  private val homePresses = HomePresses()
  /** Home's page did not start: without it, nothing on the screen leads to the settings (README R67). */
  private val homeCheck =
    Guard.runnable("Home check") {
      val home = config.paneAt(0, 0) ?: return@runnable
      if (home.id == currentPane()?.id && bridge(home.id)?.answered == false) {
        Diagnostics.record(Diagnostics.Tag.PANE, "Home's page did not start in ${HOME_START_MS / 1000} s")
        showWaysOut()
      }
    }

  /** `theme` of protocol.ts ([WallpaperTheme]). */
  private var theme: JSONObject = JSONObject().put("lightWallpaper", false).put("palette", JSONObject.NULL)
  private val lightWallpaper: Boolean
    get() = theme.getBoolean("lightWallpaper")
  private val wallpaperColorsChanged =
    WallpaperManager.OnColorsChangedListener { _, which -> Guard.run("wallpaper colours") { if (which and WallpaperManager.FLAG_SYSTEM != 0) refreshTheme() } }
  /** `Recents` of protocol.ts: the last [RecentApps.read], for launcher panes only. */
  private var recents: JSONObject = RecentApps.NO_ACCESS
  private val glanceLines = GlanceLines()
  /** The last value of each part of the state that [tell] sent, as text. */
  private val told = mutableMapOf<String, String>()
  /** Reads the recent apps, makes portal pictures and counts pane shows off the UI thread, one at a time. */
  private val background = Executors.newSingleThreadExecutor()

  /**
   * Back closes a layer of a launcher pane, goes back in a website, else goes to Home. On Home it does nothing, so it is
   * always on: Android's predictive back then never shows a way out of the Home app.
   */
  private val back =
    object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        if (closeWaysOut()) return
        val card = mini?.paneId
        val id = card ?: currentPane()?.id ?: return
        // A resize in the pane, or in an Android widget pane that a portal of the grid shows (README R59, R68).
        val editing = appWidgets.paneViews.filter { it.pane.id == id || portalHost(it.pane.id) == id }
        if (editing.map { it.endEditing() }.any { it }) return
        val view = views[id]
        when {
          view?.picking == true -> view.stopPicker()
          locks.hasLayer(id) -> view?.bridge?.send(BridgeMessages.event("back"))
          card != null -> mini?.close(animate = true)
          view != null && view.bridge == null && view.goBack() -> Unit
          else -> pager?.showPage(0, 0, animate = true)
        }
      }
    }

  // --- The activity -----------------------------------------------------------------------------------------------

  override fun getMainComponentName(): String = "FlorbRoot"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    instance = WeakReference(this)
    Notifications.onChange = ::notificationsChanged
    if (BuildConfig.WEB_DEBUG) android.webkit.WebView.setWebContentsDebuggingEnabled(true)
    LauncherAppList.restore(this)
    background.execute(Guard.runnable("earlier exits") { Diagnostics.recordExits(applicationContext) })
    theme = WallpaperTheme.read(this)
    // No scrim behind three-button navigation: the panes and the page dots draw up to the navigation bar on the
    // wallpaper, and the scrim showed as a dark band at the bottom.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.isNavigationBarContrastEnforced = false
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      WallpaperManager.getInstance(this).addOnColorsChangedListener(wallpaperColorsChanged, Handler(Looper.getMainLooper()))
    }
    // Added after React Native's own callback, so it runs first.
    onBackPressedDispatcher.addCallback(this, back)
    // Android made the activity again (a fold to another density, a new font size, new system colours).
    savedInstanceState?.getIntArray(PAGE)?.let { (x, y) -> pager?.showPage(x, y, animate = false) }
    actions.take(intent)
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    pager?.let { outState.putIntArray(PAGE, intArrayOf(it.currentX, it.currentY)) }
  }

  /**
   * React Native sets the root view of "FlorbRoot" as the content. It renders nothing; keep it in the window at
   * zero size, and show the pager instead.
   */
  override fun setContentView(view: View) {
    val existing = pager
    if (existing != null) {
      (view.parent as? ViewGroup)?.removeView(view)
      (existing.parent as ViewGroup).addView(view, 0, FrameLayout.LayoutParams(0, 0))
      return
    }
    val launcher = LauncherPager(this, this)
    val pageDots = PageDotsView(this) { x, y -> launcher.showPage(x, y, animate = false) }
    ViewCompat.setOnApplyWindowInsetsListener(pageDots) { _, insets ->
      pageDots.bottomInset = insets.getInsets(WindowInsetsCompat.Type.systemBars()).bottom
      pageDots.keyboardOpen = insets.isVisible(WindowInsetsCompat.Type.ime())
      insets
    }
    // Off-map panes stay loaded in the park, which never shows.
    val park = FrameLayout(this).apply { visibility = View.INVISIBLE }
    val paneHost = PaneHost(this, park)
    val miniPane = MiniPane(this, window, paneHost, this)
    val undo = UndoBar(this)
    pager = launcher
    dots = pageDots
    host = paneHost
    mini = miniPane
    undoBar = undo
    portals = PortalBoard(this, paneHost, background, views, ::whenDrawn)
    val root =
      FrameLayout(this).apply {
        addView(view, FrameLayout.LayoutParams(0, 0))
        for (layer in listOf(park, launcher, pageDots, miniPane)) addView(layer, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        addView(undo, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, android.view.Gravity.BOTTOM).apply { setMargins(dp(16), 0, dp(16), 0) })
        if (SafeMode.active) addView(NoticeCard(context, R.string.safe_mode_notice, listOf(R.string.safe_mode_retry to ::leaveSafeMode)))
      }
    super.setContentView(root)
    applyConfig(LauncherConfig.load(this))
    stopFocus = Focus.listen { focusChanged() }
  }

  /** "Try normal start": the signed bundle and the panes come at the start of a process (MainApplication). */
  private fun leaveSafeMode() {
    SafeMode.leave(this)
    startActivity(Intent.makeRestartActivityTask(ComponentName(this, MainActivity::class.java)))
    exitProcess(0)
  }

  override fun onStart() {
    super.onStart()
    Guard.run("start") {
      started = true
      views.values.forEach { it.setLauncherOnScreen(true) }
      if (viewsMissing) restoreViews()
      // Before the first frame: the rules pick the mode (README R82), and an access from Android's settings counts.
      FocusContext.refresh()
      tell("focus", focusJson())
      // An automation action that waited for the launcher (README R83).
      FocusContext.runPending()
      val launcher = pager ?: return@run
      val view = currentPane()?.let { views[it.id] }
      // A new view (its renderer ended behind another app) first loads its page.
      cover.show(launcher.currentX to launcher.currentY, view?.let { pane -> { done -> pane.bridge?.whenAnswered { pane.whenDrawn(done) } ?: pane.whenDrawn(done) } })
    }
  }

  override fun onResume() {
    super.onResume()
    Guard.run("resume") { resumed() }
  }

  private fun resumed() {
    AppPlatform.get(this).shown()
    miniClosedOnPause = false
    inFront = true
    applyVisibility()
    // After the first layout: a mini pane needs the window's size.
    actions.takePending()?.let { action -> pager?.post(Guard.runnable("action ${action::class.simpleName}") { actions.run(action) }) }
    LayoutStore.undo?.takeIf { it.fresh }?.let { undo ->
      LayoutStore.undo = null
      val bar = undoBar ?: return@let
      val bottom = (dots?.bottomInset ?: 0) + (dots?.overlayHeight() ?: 0) + bar.dp(12)
      bar.show(undo, lightWallpaper, bottom) { if (!LayoutStore.takeBack(this, it)) toast(R.string.sheet_undo_changed) }
    }
    refreshTheme()
    applyHold()
    updateBars()
    refreshRecents()
    notificationsChanged()
    tell("access", phone.access())
    Focus.refresh(this)
    pager?.postDelayed(homeCheck, HOME_START_MS)
  }

  /** The Home button opens the launcher again: show Home, and tell the launcher panes so they close menus and folders. */
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    Guard.run("new intent") {
      actions.take(intent)
      if (intent.getBooleanExtra(EXTRA_SEARCH_SETTINGS, false)) openSearchSettings()
      else if (intent.hasCategory(Intent.CATEGORY_HOME)) homePressed(intent)
    }
  }

  private fun homePressed(intent: Intent) {
    closeWaysOut()
    if (homePresses.press(SystemClock.uptimeMillis())) showWaysOut()
    // Like Launcher3: the window has focus and the intent did not bring the launcher to the front.
    val onScreen = hasWindowFocus() && (intent.flags and Intent.FLAG_ACTIVITY_BROUGHT_TO_FRONT) == 0
    // The widget list, a widget's menu and a resize are native: no page closes them.
    appWidgets.closeAll()
    // Home closes an open mini pane first; on screen, that is all that it does.
    val miniOpen = mini?.paneId != null || miniClosedOnPause
    mini?.close(animate = onScreen)
    if (miniOpen && onScreen) return
    val again = onScreen && pager?.let { it.currentX == 0 && it.currentY == 0 } == true
    // Slide only while the launcher is on screen; coming back from another app shows Home at once.
    showPage(0, 0)
    launcherViews().forEach { it.bridge?.send(BridgeMessages.event("home").put("again", again)) }
  }

  /** The card with the way to the settings and to another launcher (README R67): over any pane, whatever state it is in. */
  private fun showWaysOut() {
    if (waysOut != null || SafeMode.active) return
    val root = pager?.parent as? ViewGroup ?: return
    waysOut = NoticeCard(this, R.string.ways_out_notice, listOf(android.R.string.cancel to { closeWaysOut() })).also(root::addView)
  }

  private fun closeWaysOut(): Boolean {
    val card = waysOut ?: return false
    waysOut = null
    (card.parent as? ViewGroup)?.removeView(card)
    return true
  }

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_DOWN || event.actionMasked == MotionEvent.ACTION_CANCEL) {
      if (locks.fingerGone(views.values.filter { it.pane.bundled }.map { it.pane.id }.toSet())) applyHold()
    }
    if (carries.takes(event)) return true
    if (event.actionMasked == MotionEvent.ACTION_DOWN) {
      // A finger acts on the live panes, never on the copy.
      cover.hide()
      // A screen of the pane in the card did not start (for example a permission that Android grants at once): an app
      // that a widget opens next closes the card as usual.
      miniScreenOf = null
    }
    return super.dispatchTouchEvent(event)
  }

  /** [event] for the views alone ([Carries]). */
  fun dispatchToViews(event: MotionEvent) = super.dispatchTouchEvent(event)

  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    Guard.run("activity result $requestCode") { files.onActivityResult(requestCode, resultCode, data) || appWidgets.onActivityResult(requestCode, resultCode, data) }
  }

  override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, grantResults: IntArray) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    Guard.run("permission result") {
      if (requestCode == PhoneActions.PERMISSION_REQUEST) {
        tell("access", phone.access())
        FocusContext.refresh()
        tell("focus", focusJson())
      }
    }
  }

  override fun onPause() {
    Guard.run("pause") {
      pager?.removeCallbacks(homeCheck)
      // Another screen covers the launcher: the mini pane closes, and the copy of R49 shows the launcher without it. A
      // screen that the pane in the card started keeps the card: it shows again on the return (README R72).
      val keep = mini?.paneId?.let { it == miniScreenOf } == true
      miniScreenOf = null
      miniClosedOnPause = mini?.paneId != null && !keep
      if (!keep) mini?.close(animate = false)
      pager?.let { cover.capture(it.currentX to it.currentY) }
      views.values.forEach { it.stopPicker() }
      // A drag that an app switch or the screen turning off interrupts must not stay between two pages.
      pager?.settleNow()
      carries.cancel()
      // It writes a file, so not on the UI thread.
      background.execute(Guard.runnable("cookies") { CookieManager.getInstance().flush() })
    }
    super.onPause()
  }

  override fun onStop() {
    super.onStop()
    Guard.run("stop") {
      started = false
      inFront = false
      // The pages stop their clocks and their reads, then the web views pause.
      applyVisibility()
      views.values.forEach { it.setLauncherOnScreen(false) }
      swapBundleIfHidden()
      val shown = config
      background.execute(Guard.runnable("pane shortcuts") { PaneShortcuts.publish(applicationContext, shown) })
    }
  }

  /**
   * A new signed bundle (README R39) takes over only while the launcher is not on screen, so no page changes in front
   * of the person: the bundled launcher panes load again from it.
   */
  fun swapBundleIfHidden() {
    // Safe mode shows the APK's pages only (README R80).
    if (SafeMode.active || started || !LauncherBundles.takeSwap()) return
    views.values.filter { it.pane.bundled }.forEach { it.loadStart() }
  }

  override fun onDestroy() {
    stopFocus?.invoke()
    stopFocus = null
    views.values.forEach { it.destroy() }
    views.clear()
    background.shutdown()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) WallpaperManager.getInstance(this).removeOnColorsChangedListener(wallpaperColorsChanged)
    if (Notifications.onChange == ::notificationsChanged) Notifications.onChange = null
    pager = null
    if (instance?.get() === this) instance = null
    super.onDestroy()
  }

  /** True while the launcher shows, also under a translucent screen. */
  fun isStartedNow(): Boolean = lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)

  // --- The layout -------------------------------------------------------------------------------------------------

  /**
   * [LayoutStore] stored [stored] (README R88). A write of one key of a page's data keeps every pane as it is: the shown
   * layout takes the new data, and the page that wrote tells the other panes ([dataWritten]). Any other change, also the
   * `focus` key (README R81), applies the whole layout.
   */
  fun storedChanged(stored: LauncherConfig, how: LayoutOwner.How) {
    if (how is LayoutOwner.How.Data && !(how.origin == Pane.LAUNCHER_ORIGIN && how.key == FocusModes.KEY)) {
      storedConfig = stored
      config = config.copy(appData = stored.appData)
    } else {
      applyConfig(stored)
    }
  }

  /** Another focus mode is on, or its hidden apps show for a while: the panes and the launcher pages follow. */
  private fun focusChanged() {
    // During applyConfig, the rules may pick another mode: applyConfig applies it itself.
    if (!applyingModes) applyConfig(storedConfig)
    tell("focus", focusJson())
    // React Native applies the icon pack of the mode (src/focus.ts).
    (application as ReactApplication).reactHost?.currentReactContext?.emitDeviceEvent("florbFocusChanged", Arguments.createMap())
  }

  /** The focus modes or the automations of the layout do not read: one line per problem. */
  private fun focusFails(problem: String) {
    if (problem != focusProblem) Diagnostics.record(Diagnostics.Tag.FOCUS, problem)
    focusProblem = problem
  }

  /** The rules of the modes (README R82) pick the mode before the panes show. */
  private fun applyFocusRules(stored: LauncherConfig) {
    val automations =
      try {
        FocusModes.automations(stored)
      } catch (error: FocusModes.Broken) {
        focusFails("The automations do not read: ${error.message}")
        emptyList()
      }
    applyingModes = true
    try {
      FocusContext.setRules(this, runCatching { FocusModes.modes(stored) }.getOrDefault(emptyList()), automations)
    } finally {
      applyingModes = false
    }
  }

  /**
   * Shows exactly the panes of [stored] in the focus mode that is on (in safe mode, [LauncherConfig.safe]). Panes that
   * stay keep their state, for example a site's session. Launcher panes get the stored data that changed and the new
   * page map.
   */
  private fun applyConfig(stored: LauncherConfig) {
    val launcher = pager ?: return
    val paneHost = host ?: return
    storedConfig = stored
    applyFocusRules(stored)
    // Safe mode (README R80) shows only Home, so no focus mode applies (README R81).
    val display = if (SafeMode.active) stored.safe() else FocusModes.display(stored, Focus.mode(this), ::focusFails)
    val newConfig = if (websitesClosed) display.withoutWebsites(getString(R.string.pane_problem_renderer)) else display
    val old = config
    config = newConfig
    val byId = newConfig.allPanes.associateBy { it.id }
    mini?.paneId?.let { if (it !in byId) closeMiniPane() }
    for ((id, view) in views.toMap()) {
      val next = byId[id] as? Pane
      if (next == null || next.launcher != view.pane.launcher || next.origin != view.pane.origin) dropView(id)
    }
    // Panes that leave the layout, or whose grid left it, go home before the views change (README R68).
    applyPortals()
    // A layout that could not be read never deletes widgets, and a widget pane that could not be read keeps its own.
    val widgetPanes = newConfig.allPanes.filter { it is AppWidgetPane || (it is ProblemPane && it.kind == "appWidgets") }
    appWidgets.retain(widgetPanes.map { it.id }.toSet(), deleteGone = newConfig.complete)
    problemViews.keys.retainAll(newConfig.allPanes.filterIsInstance<ProblemPane>().map { it.id }.toSet())
    val slots = paneHost.arrange(newConfig.allPanes.associate { it.id to viewOf(it) }, newConfig.panes.map { it.id }.toSet())
    launcher.setPages(newConfig.panes.map { Triple(checkNotNull(slots[it.id]) { "Pane ${it.id} has no slot" }, it.x, it.y) })
    applyPortals()
    dots?.setMap(newConfig.panes.map { PageDotsView.Cell(it.x, it.y, it.pane.launcher) }, newConfig.pageDots.shown, newConfig.pageDots.holdMs)
    applyDotsHeight()
    applyOnScreen()
    val mapChanged = paneList(old) != paneList(newConfig)
    for (view in launcherViews()) {
      val origin = view.pane.origin
      for ((key, value) in BridgeMessages.changedKeys(old.appData[origin], newConfig.appData[origin])) view.bridge?.send(dataEvent(key, value))
      if (mapChanged) view.bridge?.send(BridgeMessages.event("panes").put("panes", panesFor(view.pane)).put("offMap", offMapFor(view.pane)))
      view.bridge?.stateChanged()
    }
    onPageShown(launcher.currentX, launcher.currentY)
  }

  /** The one view of [pane], made on the first call. */
  private fun viewOf(pane: MapPane): View =
    when (pane) {
      is AppWidgetPane -> appWidgets.view(pane).also { it.lightWallpaper = lightWallpaper }
      is ProblemPane -> problemViews.getOrPut(pane.id) { PaneProblemView(this, ::openWebsites) }.also { it.show(pane) }
      is Pane -> {
        val view =
          views[pane.id]?.also { it.update(pane) }
            ?: PaneView(this, pane, this, this).also { views[pane.id] = it }
        val entry = config.entry(pane.id)
        view.setRefreshEnabled(entry != null && config.paneAt(entry.x, entry.y + 1) == null)
        view.setLauncherOnScreen(started)
        view
      }
    }

  /** Destroys the view of [paneId] and forgets what its page told the launcher. */
  private fun dropView(paneId: String) {
    val view = views.remove(paneId) ?: return
    if (mini?.paneId == paneId) closeMiniPane()
    (view.parent as? ViewGroup)?.removeView(view)
    view.destroy()
    locks.forget(paneId)
    requests.forget(paneId)
    portals?.forget(paneId)
  }

  /**
   * The renderer of a pane's page ended (README R79): its view goes, and [applyConfig] makes a new one that loads the
   * page again, at once or on the return to the launcher. All pages share one renderer, so a page that crashes it at each
   * load takes Home with it: then the websites stay closed ([RendererCrashes]).
   */
  override fun onRendererGone(view: PaneView, crashed: Boolean) {
    val id = view.pane.id
    if (views[id] !== view) return
    dropView(id)
    if (crashed && rendererCrashes.crashed(SystemClock.uptimeMillis())) {
      websitesClosed = true
      Diagnostics.record(Diagnostics.Tag.PANE, "The web renderer crashed ${RendererCrashes.LIMIT} times in a minute: the websites stay closed")
    }
    if (viewsMissing) return
    viewsMissing = true
    // Not inside the WebView's own callback.
    if (started) pager?.post(Guard.runnable("new views") { restoreViews() })
  }

  private fun restoreViews() {
    if (!viewsMissing || isDestroyed) return
    viewsMissing = false
    applyConfig(storedConfig)
  }

  /** The person opens the websites that [onRendererGone] closed. */
  private fun openWebsites() {
    websitesClosed = false
    applyConfig(storedConfig)
  }

  // --- What shows -------------------------------------------------------------------------------------------------

  fun currentPane(): LauncherConfig.PaneEntry? = pager?.let { config.paneAt(it.currentX, it.currentY) }

  private fun launcherViews(): List<PaneView> = views.values.filter { it.bridge != null }

  fun bridgedView(paneId: String): PaneView? = views[paneId]?.takeIf { it.bridge != null }

  fun bridge(paneId: String): LauncherBridge? = views[paneId]?.bridge

  fun send(paneId: String, event: JSONObject) {
    bridge(paneId)?.send(event)
  }

  /** Every launcher pane hears that the part [name] of `LauncherState` is [value] now, when it is new. */
  private fun tell(name: String, value: Any) {
    val text = value.toString()
    if (told.put(name, text) == text) return
    val event = BridgeMessages.event(name).put(name, value)
    for (view in launcherViews()) {
      view.bridge?.send(event)
      view.bridge?.stateChanged()
    }
  }

  fun showPage(x: Int, y: Int) {
    pager?.showPage(x, y, animate = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
  }

  /** The page dots cover the bottom of a pane in its map cell; a pane in the mini pane, a portal or the park keeps no room for them. */
  private fun applyDotsHeight() {
    val height = dots?.overlayHeight() ?: 0
    fun of(paneId: String) = if (config.entry(paneId) != null && mini?.paneId != paneId && portalHost(paneId) == null) height else 0
    views.values.forEach { it.dotsHeight = of(it.pane.id) }
    appWidgets.paneViews.forEach { it.dotsHeight = of(it.pane.id) }
  }

  /** Website panes run while a pixel of them is on screen: in a map cell on screen, in the mini pane, or in a portal of a pane on screen (README R37, R68). */
  private fun applyOnScreen() {
    for ((id, view) in views) view.setOnScreen(onScreen(id))
  }

  private fun onScreen(paneId: String, depth: Int = 0): Boolean {
    if (paneId == mini?.paneId) return true
    portalHost(paneId)?.let { return depth < PaneVisibility.PORTAL_DEPTH && onScreen(it, depth + 1) }
    val entry = config.entry(paneId) ?: return false
    return (entry.x to entry.y) in onScreenCells
  }

  /** True when the person sees the launcher pane [paneId] (`visible` of protocol.ts). */
  private fun shownToPerson(paneId: String): Boolean = PaneVisibility.shown(paneId, currentPane()?.id, mini?.paneId, portals?.hosts.orEmpty(), inFront)

  /** Each launcher pane hears a change of its `visible`, and loads again with it. */
  private fun applyVisibility() {
    for (view in launcherViews()) view.bridge?.setVisible(shownToPerson(view.pane.id))
  }

  private fun applyHold() {
    pager?.hold = picking || locks.holdsPager(currentPane()?.id)
  }

  /** A page changes its hold of the pager or its Back layer. */
  fun lock(paneId: String, change: (PageLocks) -> Unit) {
    change(locks)
    applyHold()
    // A long press or a drag of the page takes the touch from its portal (README R68).
    views[paneId]?.portals?.pageBusy = locks.busy(paneId)
  }

  override fun onPageChanged(x: Int, y: Int) {
    // The copy shows the page that left the screen: another page must show as it is.
    cover.hide()
    // At once: the pane in the card may be the one that slides in, and its view must be in its cell.
    closeMiniPane()
    val from = shownPane
    onPageShown(x, y)
    Diagnostics.watchFrames("page $from to $shownPane")
  }

  /**
   * The page [x], [y] shows. A page change does no avoidable UI-thread work: launcher panes hear only `visible`
   * ([applyVisibility]), and the count for the pane shortcuts runs in the background.
   */
  private fun onPageShown(x: Int, y: Int) {
    val entry = config.paneAt(x, y)
    if (entry?.id != shownPane) {
      shownPane = entry?.id
      if (entry != null && (x != 0 || y != 0)) background.execute(Guard.runnable("pane show count") { PaneShortcuts.shown(applicationContext, entry.id) })
    }
    // TalkBack says the name of the pane.
    pager?.let { ViewCompat.setAccessibilityPaneTitle(it, entry?.pane?.label) }
    // Also without a change of page: a new launcher pane of [applyConfig] hears its `visible` here.
    applyVisibility()
    dots?.setCurrent(x, y)
    applyHold()
    updateBars()
  }

  /** A launcher pane decides what a swipe off the map does (its gestures). A website uses the pull for refreshing. */
  override fun onSwipeWithoutPage(x: Int, y: Int, direction: LauncherPager.Direction) {
    val entry = config.paneAt(x, y) ?: return
    send(entry.id, BridgeMessages.event("swipe").put("direction", direction.finger.name.lowercase()))
  }

  /** Website panes off screen pause; the ones that come on screen run again (README R37). */
  override fun onPagesOnScreen(cells: Set<Pair<Int, Int>>) {
    onScreenCells = cells
    applyOnScreen()
  }

  /** Dark bar icons on light websites, light icons on dark ones. Launcher panes and widgets follow the wallpaper. */
  private fun updateBars() {
    val entry = currentPane()
    val light =
      if (entry == null || entry.pane.onWallpaper) lightWallpaper
      else ColorUtils.calculateLuminance(views[entry.id]?.themeColor ?: Color.WHITE) > 0.5
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = light
      isAppearanceLightNavigationBars = light
    }
    dots?.lightBackground = light
  }

  override fun whenDrawn(view: View, done: () -> Unit) {
    when (view) {
      is PaneView -> view.whenDrawn(done)
      else -> whenSettled(view, done, quietFrames = 0, framesLeft = SETTLE_FRAMES)
    }
  }

  /**
   * Runs [done] once a native pane had no layout pass for [QUIET_FRAMES] frames, or after [framesLeft] frames. An
   * Android widget pane lays out its widgets again at a new size, and the widgets can send new views after that.
   */
  private fun whenSettled(view: View, done: () -> Unit, quietFrames: Int, framesLeft: Int) {
    view.postOnAnimation {
      val quiet = if (view.isLayoutRequested) 0 else quietFrames + 1
      if (quiet >= QUIET_FRAMES || framesLeft <= 0) done() else whenSettled(view, done, quiet, framesLeft - 1)
    }
  }

  // --- Portals (README R68) ---------------------------------------------------------------------------------------

  /** Each pane goes into its portal or to its home; then the inner widget panes and the pause rules follow, and each grid hears what its portals show. */
  private fun applyPortals() {
    val board = portals ?: return
    board.apply(config.allPanes.map { it.id }, locks::busy)
    appWidgets.paneViews.forEach { it.inPortal = portalHost(it.pane.id) != null && host?.isLent(it.pane.id) != true }
    applyDotsHeight()
    applyOnScreen()
    applyVisibility()
    board.sendStates()
  }

  /** The grid pane whose portal shows [paneId], or null. */
  fun portalHost(paneId: String): String? = portals?.hosts?.get(paneId)

  /** The reason when the report does not count, else null. */
  fun portalReport(paneId: String, report: Request.Portals): String? = portals?.report(paneId, report).also { if (it == null) applyPortals() }

  fun portalsRestarted(paneId: String) {
    if (portals?.forget(paneId) == true) applyPortals()
  }

  fun portalSnapshot(paneId: String, itemId: String) = portals?.snapshot(paneId, itemId)

  // --- Mini pane ([MiniPane.Listener], README R57) ----------------------------------------------------------------

  /** Opens [paneId] in the mini pane. [anchor] is in CSS pixels of [sender]'s view. */
  fun openMiniPane(requestId: Int, sender: Pane?, paneId: String, widthDp: Int, heightDp: Int, anchor: BridgeMessages.Bounds?) {
    if (config.pane(paneId) == null) throw Refused(requestId, "The layout has no pane $paneId")
    if (paneId == sender?.id) throw Refused(requestId, "A pane cannot open itself as a mini pane")
    if (paneId == currentPane()?.id) throw Refused(requestId, "That pane is on screen already")
    val card = mini ?: throw Refused(requestId, "The launcher has no window yet")
    val origin = IntArray(2).also { at -> sender?.let { views[it.id] }?.getLocationInWindow(at) }
    if (!card.open(paneId, card.dp(widthDp), card.dp(heightDp), anchor?.let { pixels(it, origin) }, lightWallpaper)) throw Refused(requestId, "That pane has no view")
  }

  /** [bounds] in the CSS pixels of a page whose view starts at [origin], in pixels. */
  private fun pixels(bounds: BridgeMessages.Bounds, origin: IntArray): Box {
    val density = resources.displayMetrics.density
    val left = origin[0] + (bounds.x * density).toInt()
    val top = origin[1] + (bounds.y * density).toInt()
    return Box(left, top, left + (bounds.width * density).toInt(), top + (bounds.height * density).toInt())
  }

  /** Where [bounds] of the page of [paneId] is on the screen. */
  fun onScreenRect(paneId: String, bounds: BridgeMessages.Bounds): Rect =
    pixels(bounds, IntArray(2).also { views[paneId]?.getLocationOnScreen(it) }).let { Rect(it.left, it.top, it.right, it.bottom) }

  fun closeMiniPane() {
    mini?.close(animate = false)
  }

  override fun onMiniPaneOpened(paneId: String) = miniPaneChanged(paneId, open = true)

  override fun onMiniPaneClosed(paneId: String) = miniPaneChanged(paneId, open = false)

  private fun miniPaneChanged(paneId: String, open: Boolean) {
    appWidgets.paneViews.firstOrNull { it.pane.id == paneId }?.inMiniPane = open
    applyPortals()
  }

  override fun expandMiniPane(paneId: String): Boolean {
    val entry = config.entry(paneId) ?: return false
    // A portal holds the view of a pane on the map (README R68): its map cell is empty, so it shows full screen here.
    if (host?.portalOf(paneId) != null) return false
    closeMiniPane()
    pager?.showPage(entry.x, entry.y, animate = false)
    return true
  }

  /**
   * Pane [paneId] starts a screen of its own now, for example Android's bind dialog; null: the start failed. When the
   * pane is in the mini pane, the card stays open over that screen ([onPause]). The next pause or touch ends the wait.
   */
  fun screenOfPane(paneId: String?) {
    miniScreenOf = paneId?.takeIf { it == mini?.paneId }
  }

  // --- The state of the launcher panes ([LauncherHost]) -----------------------------------------------------------

  override fun handle(pane: Pane, request: Request): Any = requests.handle(pane, request)

  override fun widgetTile(paneId: String, itemId: String): Widget? = Widget.tile(config.appData[Pane.LAUNCHER_ORIGIN], paneId, itemId)

  /** `PaneRef` of protocol.ts: [other] as [pane] sees it. */
  private fun paneRef(pane: Pane, other: MapPane): JSONObject =
    JSONObject()
      .put("id", other.id)
      .put("label", other.label)
      .put("sameOrigin", (other as? Pane)?.let { it.launcher && it.origin == pane.origin } == true)
      .put("kind", other.kind)

  private fun panesFor(pane: Pane): JSONArray = JSONArray(config.panes.map { paneRef(pane, it.pane).put("x", it.x).put("y", it.y) })

  private fun offMapFor(pane: Pane): JSONArray = JSONArray(config.offMap.map { paneRef(pane, it) })

  /** What `panes` and `offMap` of the state hold: a change sends the `panes` event. */
  private fun paneList(of: LauncherConfig): List<String> =
    of.panes.map { "${it.id}@${it.x},${it.y}:${it.pane.kind}:${it.pane.label}" } + of.offMap.map { "${it.id}:${it.kind}:${it.label}" }

  override fun stateFor(pane: Pane): JSONObject =
    JSONObject()
      .put("protocol", BridgeMessages.PROTOCOL)
      .put("paneId", pane.id)
      .put("panes", panesFor(pane))
      .put("offMap", offMapFor(pane))
      .put("apps", LauncherAppList.apps)
      .put("data", config.appData[pane.origin] ?: JSONObject())
      .put("insets", views[pane.id]?.insets ?: PaneView.NO_INSETS)
      .put("visible", shownToPerson(pane.id))
      .put("theme", theme)
      .put("recents", recents)
      .put("notifications", Notifications.state(this))
      .put("access", phone.access())
      .put("glance", glanceJson())
      .put("focus", focusJson())
      .also { if (pane.bundled) ProfileApps.addTo(it) }

  private fun glanceJson() = glanceLines.json(config.allPanes.map { it.id }.toSet())

  /** `FocusState`: the mode, and the access that the rules need (README R82). */
  private fun focusJson(): JSONObject = Focus.state(this).pageJson(System.currentTimeMillis(), FocusContext.missing(this))

  override fun glanceLine(pane: Pane, text: String) {
    if (!SafeMode.active && glanceLines.set(pane.id, text)) tell("glance", glanceJson())
  }

  /** JavaScript sent a new app list ([LauncherAppList]). */
  fun appsChanged() {
    tell("apps", LauncherAppList.apps)
    refreshRecents()
  }

  /** A profile paused, locked or came back, or the private apps changed ([ProfileApps]): only the bundled pages hear it. */
  fun profilesChanged() {
    cover.forget()
    for (view in launcherViews().filter { it.pane.bundled }) {
      view.bridge?.send(ProfileApps.addTo(BridgeMessages.event("profiles")))
      view.bridge?.stateChanged()
    }
  }

  /** The dot counts or the access changed. Behind another app nobody sees the dots: [resumed] reads them again. */
  private fun notificationsChanged() {
    if (inFront) tell("notifications", Notifications.state(this))
  }

  /** Reads the recent apps again (on resume: the person may have used an app or allowed usage access). */
  private fun refreshRecents() {
    val installed = LauncherAppList.packages
    background.execute(Guard.runnable("recent apps") {
      val next = RecentApps.read(applicationContext, installed)
      runOnUiThread(
        Guard.runnable("recent apps") {
          if (isDestroyed) return@runnable
          recents = next
          tell("recents", next)
        }
      )
    })
  }

  /** The wallpaper or its colours changed (or the launcher came back): launcher panes get the new theme. */
  private fun refreshTheme() {
    theme = WallpaperTheme.read(this)
    appWidgets.paneViews.forEach { it.lightWallpaper = lightWallpaper }
    tell("theme", theme)
    updateBars()
  }

  private fun dataEvent(key: String, value: Any) = BridgeMessages.event("data").put("key", key).put("value", value)

  /** The page of [pane] stored [value] at [key]: the other panes of its origin get it at once. */
  fun dataWritten(pane: Pane, key: String, value: Any) {
    for (view in launcherViews().filter { it.pane.origin == pane.origin }) {
      if (view.pane.id != pane.id) view.bridge?.send(dataEvent(key, value))
      view.bridge?.stateChanged()
    }
  }

  fun showKeyboard(paneId: String) {
    if (currentPane()?.id == paneId || mini?.paneId == paneId) views[paneId]?.showKeyboard()
  }

  // --- Search settings --------------------------------------------------------------------------------------------

  /**
   * Launcher settings > Search settings (README R64): the search pane of the map with its settings open, else Home,
   * whose grid opens its search with the settings. Known limit: when Android had closed this activity, the link only
   * opens the launcher; revisit if that happens often.
   */
  private fun openSearchSettings() {
    val target = config.panes.firstOrNull { it.pane.kind == "search" } ?: config.paneAt(0, 0) ?: return
    showPage(target.x, target.y)
    send(target.id, BridgeMessages.event("searchSettings"))
  }

  /** The search settings that the phone applies ([SearchPolicy]). Broken settings count as the defaults: search works on. */
  fun searchPolicy(): SearchPolicy.Settings =
    try {
      SearchPolicy.parse(config.appData[Pane.LAUNCHER_ORIGIN]?.opt(SearchPolicy.KEY))
    } catch (error: IllegalArgumentException) {
      Log.w(TAG, "The search settings are broken: ${error.message}")
      SearchPolicy.DEFAULTS
    }

  // --- Panes that change the layout themselves ---------------------------------------------------------------------

  /** The mini pane of the page stays open under the chooser, as for its other screens (README R72). */
  override fun onChooseFiles(view: PaneView, params: WebChromeClient.FileChooserParams, done: ValueCallback<Array<Uri>>): Boolean {
    screenOfPane(view.pane.id)
    return files.open(params, done)
  }

  /** Adds [host] to the app hosts of the pane in the stored configuration, tells JavaScript, and loads it again. */
  override fun onAllowHost(view: PaneView, host: String) {
    addToPaneList(view, "appHosts", host)
    view.loadStart()
  }

  /** Adds [selector] to the hidden elements of the pane; it hides it at once. */
  override fun onHideElement(view: PaneView, selector: String) = addToPaneList(view, "hiddenElements", selector)

  /** Adds [value] to the list [field] of the pane in the stored configuration, and tells JavaScript. */
  private fun addToPaneList(view: PaneView, field: String, value: String) {
    changePane(view.pane.id) { pane ->
      val list = pane.getJSONArray(field)
      if ((0 until list.length()).none { list.getString(it) == value }) list.put(value)
    }
  }

  /** Writes the grid of an Android widget pane to the stored configuration, and tells JavaScript (README R59). */
  private fun storeAppWidgetGrid(paneId: String, grid: AppWidgetGrid) = changePane(paneId) { pane -> pane.put("appWidgets", grid.toJson()) }

  /**
   * Changes the pane [paneId] in the stored configuration through [LayoutStore] (README R88), which applies the result
   * and tells JavaScript. A result that does not read is not stored, and leaves a diagnostic line.
   */
  private fun changePane(paneId: String, change: (JSONObject) -> Unit) {
    val outcome =
      LayoutStore.owner(this).edit { root ->
        val panes = root.getJSONArray("panes")
        val pane = (0 until panes.length()).map { panes.getJSONObject(it) }.firstOrNull { it.getString("id") == paneId }
        pane?.let(change) != null
      }
    if (outcome is LayoutOwner.Outcome.Refused) Diagnostics.record(Diagnostics.Tag.PANE, "A change of pane $paneId does not read, so it was not stored")
  }

  /** The Android widgets of the launcher, made on the UI thread, for the widget report (README R73). */
  fun widgetReporter(): AppWidgets = appWidgets

  /** An app's request to add a widget ([PinItemActivity]). Returns what to tell the person. */
  fun acceptPinnedWidget(request: LauncherApps.PinItemRequest): String =
    appWidgets.acceptPin(request, config.panes.mapNotNull { it.pane as? AppWidgetPane })

  /** Shows a website pane in picker mode. The pager holds still until the person taps Done. */
  fun pickElements(paneId: String) {
    val entry = config.entry(paneId) ?: return
    val view = views[paneId] ?: return
    pager?.showPage(entry.x, entry.y, animate = false)
    picking = true
    applyHold()
    view.startPicker()
  }

  override fun onPickerDone() {
    picking = false
    applyHold()
  }

  override fun onThemeColor(view: PaneView) {
    if (currentPane()?.id == view.pane.id) updateBars()
  }

  companion object {
    /** Opens Search settings ([openSearchSettings]). */
    const val EXTRA_SEARCH_SETTINGS = "com.yardenzamir.florb.SEARCH_SETTINGS"
    /** A `florb://` address of [FlorbActionActivity] (README R60). */
    const val EXTRA_ACTION = "florbAction"
    private const val TAG = "Florb"
    /** The page of the map in the saved state. */
    private const val PAGE = "page"
    /** A page that says nothing for this long after the launcher shows did not start. */
    private const val HOME_START_MS = 15_000L
    /** [whenSettled]: frames without a layout pass, and the most frames to wait. */
    private const val QUIET_FRAMES = 3
    private const val SETTLE_FRAMES = 30
    private var instance: WeakReference<MainActivity>? = null

    /** The launcher on screen, for [FlorbModule]. */
    val current: MainActivity?
      get() = instance?.get()
  }
}
