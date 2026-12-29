package com.yardenzamir.florb

import android.Manifest
import android.app.WallpaperManager
import android.app.role.RoleManager
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.LauncherApps
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.provider.ContactsContract
import android.provider.Settings
import android.util.Base64
import android.util.Log
import android.view.Choreographer
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.core.graphics.ColorUtils
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.drawToBitmap
import androidx.lifecycle.Lifecycle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.Arguments
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.yardenzamir.florb.BridgeMessages.Refused
import com.yardenzamir.florb.BridgeMessages.Request
import com.yardenzamir.florb.PortalRules.State
import com.yardenzamir.florb.apps.AppActions
import com.yardenzamir.florb.apps.AppPlatform
import java.io.ByteArrayOutputStream
import java.lang.ref.WeakReference
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import kotlin.system.exitProcess

/**
 * The launcher. Its content is a native [LauncherPager] with one [PaneView] per pane of the configuration. The app
 * grids and the app list are panes of the bundled web app; launcher panes reach the launcher through
 * [LauncherBridge], and this activity answers them ([LauncherHost]).
 */
class MainActivity : ReactActivity(), LauncherPager.Listener, LauncherHost, MiniPane.Listener {

  private var pager: LauncherPager? = null
  private var dots: PageDotsView? = null
  /** Where each pane's one view shows: its map cell, the park (off-map panes) or the mini pane (README R56, R57). */
  private var host: PaneHost? = null
  private var mini: MiniPane? = null
  private var undoBar: UndoBar? = null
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
  @Volatile private var config = LauncherConfig.FALLBACK
  /** The stored layout; [config] is this layout in the focus mode that is on (README R81, [FocusModes]). */
  private var storedConfig = LauncherConfig.FALLBACK
  private var stopFocus: (() -> Unit)? = null
  private var focusProblem: String? = null
  /** The views of panes that the phone cannot read (README R67). */
  private val problemViews = mutableMapOf<String, PaneProblemView>()
  private val views = mutableMapOf<String, PaneView>()
  /** A picture of the window for the return from another app (README R49). */
  private val cover by lazy { ReturnCover(window, checkNotNull(pager?.parent as? View) { "The cover needs the launcher views" }) }
  /** Android widget panes (README R44). Made on first use: [setContentView] runs inside `super.onCreate`. */
  private val appWidgets by lazy { AppWidgets(this, ::storeAppWidgetGrid, ::screenOfPane).also { lifecycle.addObserver(it) } }
  /** Launcher panes that hold the pager (a drag, an open folder) and that have a layer open for Back, by pane id. */
  private val holds = mutableSetOf<String>()
  private val layers = mutableSetOf<String>()
  private var picking = false
  /** `theme` of protocol.ts ([WallpaperTheme]). */
  private var theme: JSONObject = JSONObject().put("lightWallpaper", false).put("palette", JSONObject.NULL)
  private val lightWallpaper: Boolean
    get() = theme.getBoolean("lightWallpaper")
  private val wallpaperColorsChanged =
    WallpaperManager.OnColorsChangedListener { _, which -> Guard.run("wallpaper colours") { if (which and WallpaperManager.FLAG_SYSTEM != 0) refreshTheme() } }
  /** `Recents` of protocol.ts: the last [RecentApps.read], for launcher panes only. */
  private var recents: JSONObject = RecentApps.NO_ACCESS
  /** Search providers ([Request.SearchProvider]): their names and icons by pane id, until the page says hello again. */
  private val providers = mutableMapOf<String, Request.SearchProvider>()
  /** Open searches ([Request.AskProviders]): the pane that asked, by query id. Only the newest [OPEN_SEARCHES] stay. */
  private val searches =
    object : LinkedHashMap<Int, String>() {
      override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Int, String>?): Boolean = size > OPEN_SEARCHES
    }
  private var nextQueryId = 1
  /** Reads the recent apps, makes portal pictures and counts pane shows off the UI thread, one at a time. */
  private val background = Executors.newSingleThreadExecutor()
  /** The last `portals` report of each grid pane (README R68), by pane id. */
  private val portalReports = mutableMapOf<String, Request.Portals>()
  /** The grid pane whose portal shows each pane now, by pane id. */
  private var portalHosts: Map<String, String> = emptyMap()
  /** The `portalStates` that each grid got last, so it hears only changes. */
  private val portalSent = mutableMapOf<String, String>()
  /** Counts the state reports of each grid, so a late draw of an older layout sends nothing. */
  private val portalRounds = mutableMapOf<String, Int>()

  /** Back closes a layer of a launcher pane, goes back in a website, else goes to Home. On Home it does nothing. */
  private val back =
    object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        // A mini pane: an open layer of its launcher page closes first, else the card.
        mini?.paneId?.let { id ->
          if (endWidgetEditing(id) || endPortalEditing(id)) return
          if (id in layers) views[id]?.bridge?.send(BridgeMessages.event("back")) else mini?.close(animate = true)
          return
        }
        val current = pager ?: return
        val entry = config.paneAt(current.currentX, current.currentY) ?: return
        if (endWidgetEditing(entry.id) || endPortalEditing(entry.id)) return
        // No PaneView: an Android widget pane, which goes to Home.
        val view = views[entry.id]
        when {
          view?.picking == true -> view.stopPicker()
          entry.id in layers -> view?.bridge?.send(BridgeMessages.event("back"))
          view != null && view.bridge == null && view.goBack() -> Unit
          else -> current.showPage(0, 0, animate = true)
        }
      }
    }

  override fun getMainComponentName(): String = "FlorbRoot"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    instance = WeakReference(this)
    Notifications.onChange = ::notificationsChanged
    if (BuildConfig.WEB_DEBUG) android.webkit.WebView.setWebContentsDebuggingEnabled(true)
    LauncherAppList.restore(this)
    Diagnostics.recordExits(this)
    theme = WallpaperTheme.read(this)
    // No scrim behind three-button navigation: the panes and the page dots draw up to the navigation bar on the
    // wallpaper, and the scrim showed as a dark band at the bottom.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.isNavigationBarContrastEnforced = false
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      WallpaperManager.getInstance(this).addOnColorsChangedListener(wallpaperColorsChanged, Handler(Looper.getMainLooper()))
    }
    // Added after React Native's own callback, so it runs first.
    onBackPressedDispatcher.addCallback(this, back)
    takeAction(intent)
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
    pager = launcher
    val pageDots = PageDotsView(this) { x, y -> launcher.showPage(x, y, animate = false) }
    dots = pageDots
    ViewCompat.setOnApplyWindowInsetsListener(pageDots) { _, insets ->
      pageDots.bottomInset = insets.getInsets(WindowInsetsCompat.Type.systemBars()).bottom
      pageDots.keyboardOpen = insets.isVisible(WindowInsetsCompat.Type.ime())
      insets
    }
    // Off-map panes stay loaded in the park, which never shows.
    val park = FrameLayout(this).apply { visibility = View.INVISIBLE }
    val paneHost = PaneHost(this, park)
    host = paneHost
    val miniPane = MiniPane(this, window, paneHost, this)
    mini = miniPane
    val undo = UndoBar(this)
    undoBar = undo
    val fill = { FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT) }
    val root =
      FrameLayout(this).apply {
        addView(view, FrameLayout.LayoutParams(0, 0))
        addView(park, fill())
        addView(launcher, fill())
        addView(pageDots, fill())
        addView(miniPane, fill())
        val side = (16 * resources.displayMetrics.density).toInt()
        addView(undo, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, android.view.Gravity.BOTTOM).apply { setMargins(side, 0, side, 0) })
        if (SafeMode.active) addView(safeModeNotice(side), FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, android.view.Gravity.TOP))
      }
    super.setContentView(root)
    applyConfig(LauncherConfig.load(this))
    stopFocus = Focus.listen { focusChanged() }
  }

  /** Another focus mode is on, or its hidden apps show for a while: the panes and the launcher pages follow. */
  private fun focusChanged() {
    // During applyConfig, the rules may pick another mode: applyConfig applies it itself.
    if (!applyingModes) applyConfig(storedConfig)
    sendFocus()
    // React Native applies the icon pack of the mode (src/focus.ts).
    emit("florbFocusChanged")
  }

  private var applyingModes = false
  private var sentFocus = ""

  /** `FocusState` for the launcher pages, after a change of the mode or of the access that the rules need (README R82). */
  private fun focusJson(): JSONObject = Focus.state(this).pageJson(System.currentTimeMillis(), FocusContext.missing(this))

  private fun sendFocus() {
    val focus = focusJson()
    if (focus.toString() == sentFocus) return
    sentFocus = focus.toString()
    val event = BridgeMessages.event("focus").put("focus", focus)
    for (view in launcherViews()) {
      view.bridge?.send(event)
      view.bridge?.stateChanged()
    }
  }

  /** The notice of safe mode (README R80), below the status bar. "Try normal start" starts a new process. */
  private fun safeModeNotice(side: Int): View {
    val notice =
      SafeModeNotice(this) {
        SafeMode.leave(this)
        startActivity(Intent.makeRestartActivityTask(ComponentName(this, MainActivity::class.java)))
        // The signed bundle and the panes come at the start of a process (MainApplication).
        exitProcess(0)
      }
    ViewCompat.setOnApplyWindowInsetsListener(notice) { view, insets ->
      val top = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()).top
      (view.layoutParams as? FrameLayout.LayoutParams)?.let { view.layoutParams = it.apply { setMargins(side, top + side / 2, side, 0) } }
      insets
    }
    return notice
  }

  /**
   * [LayoutStore] stored [stored] (README R88). A write of one key of a page's data keeps every pane as it is: the shown
   * layout takes the new data, and the page that wrote tells the other panes ([writeData]). Any other change, also the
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

  /**
   * Shows exactly the panes of [stored] in the focus mode that is on (in safe mode, [LauncherConfig.safe]). Panes that stay keep their state, for
   * example a site's session. Launcher panes get the stored data that changed and the new page map.
   */
  private fun applyConfig(stored: LauncherConfig) {
    val launcher = pager ?: return
    val paneHost = host ?: return
    storedConfig = stored
    applyingModes = true
    try {
      // The rules of the modes (README R82) pick the mode before the panes show.
      val automations =
        try {
          FocusModes.automations(stored)
        } catch (error: FocusModes.Broken) {
          val problem = "The automations do not read: ${error.message}"
          if (problem != focusProblem) Diagnostics.record(Diagnostics.Tag.FOCUS, problem)
          focusProblem = problem
          emptyList()
        }
      FocusContext.setRules(this, runCatching { FocusModes.modes(stored) }.getOrDefault(emptyList()), automations)
    } finally {
      applyingModes = false
    }
    // Safe mode (README R80) shows only Home, so no focus mode applies (README R81).
    val newConfig =
      if (SafeMode.active) stored.safe()
      else
        FocusModes.display(stored, Focus.mode(this)) { problem ->
          if (problem != focusProblem) Diagnostics.record(Diagnostics.Tag.FOCUS, problem)
          focusProblem = problem
        }
    val old = config
    config = newConfig
    val byId = newConfig.allPanes.associateBy { it.id }
    mini?.paneId?.let { if (it !in byId) mini?.close(animate = false) }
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
    val all =
      newConfig.allPanes.associate { pane ->
        pane.id to
          when (pane) {
            is AppWidgetPane -> appWidgets.view(pane).also { it.lightWallpaper = lightWallpaper }
            is ProblemPane -> problemViews.getOrPut(pane.id) { PaneProblemView(this) }.also { it.show(pane) }
            is Pane -> {
              val view =
                views[pane.id]?.also { it.update(pane) }
                  ?: PaneView(this, pane, this, ::onThemeColor, ::onAllowHost, ::onHideElement, ::onPickerDone, ::onRendererGone)
              views[pane.id] = view
              val entry = newConfig.entry(pane.id)
              view.setRefreshEnabled(entry != null && newConfig.paneAt(entry.x, entry.y + 1) == null)
              view
            }
          }
      }
    val slots = paneHost.arrange(all, newConfig.panes.map { it.id }.toSet())
    launcher.setPages(newConfig.panes.map { Triple(checkNotNull(slots[it.id]) { "Pane ${it.id} has no slot" }, it.x, it.y) })
    applyPortals()
    dots?.setMap(newConfig.panes.map { PageDotsView.Cell(it.x, it.y, it.pane.launcher) }, newConfig.pageDots.shown, newConfig.pageDots.holdMs)
    applyDotsHeight()
    applyOnScreen()
    val mapChanged = paneList(old) != paneList(newConfig)
    for (view in launcherViews()) {
      val origin = view.pane.origin
      for ((key, value) in BridgeMessages.changedKeys(old.appData[origin], newConfig.appData[origin])) {
        view.bridge?.send(BridgeMessages.event("data").put("key", key).put("value", value))
      }
      if (mapChanged) view.bridge?.send(BridgeMessages.event("panes").put("panes", panesFor(view.pane)).put("offMap", offMapFor(view.pane)))
      view.bridge?.stateChanged()
    }
    onPageShown(launcher.currentX, launcher.currentY)
  }

  /** Destroys the view of [paneId] and forgets what its page told the launcher. */
  private fun dropView(paneId: String) {
    val view = views.remove(paneId) ?: return
    if (mini?.paneId == paneId) mini?.close(animate = false)
    (view.parent as? ViewGroup)?.removeView(view)
    view.destroy()
    holds.remove(paneId)
    layers.remove(paneId)
    providers.remove(paneId)
    portalReports.remove(paneId)
    portalSent.remove(paneId)
  }

  /**
   * The renderer of a pane's page ended (README R79): its view goes, and [applyConfig] makes a new one that loads the
   * page again. Limit: a page that ends its renderer at each load loads again in a loop; Home keeps running, and each
   * end is a diagnostic line. Revisit if the log shows such a loop.
   */
  private fun onRendererGone(view: PaneView) {
    val id = view.pane.id
    if (views[id] !== view) return
    dropView(id)
    // Not inside the WebView's own callback.
    pager?.post(Guard.runnable("new view of pane $id") { if (!isDestroyed) applyConfig(storedConfig) })
  }

  /** What `panes` and `offMap` of the state hold: a change sends the `panes` event. */
  private fun paneList(of: LauncherConfig): List<String> =
    of.panes.map { "${it.id}@${it.x},${it.y}:${it.pane.kind}:${it.pane.label}" } + of.offMap.map { "${it.id}:${it.kind}:${it.label}" }

  /** The page dots cover the bottom of a pane in its map cell; a pane in the mini pane, a portal or the park keeps no room for them. */
  private fun applyDotsHeight() {
    val height = dots?.overlayHeight() ?: 0
    fun of(paneId: String) = if (config.entry(paneId) != null && mini?.paneId != paneId && paneId !in portalHosts) height else 0
    views.values.forEach { it.dotsHeight = of(it.pane.id) }
    appWidgets.paneViews.forEach { it.dotsHeight = of(it.pane.id) }
  }

  /** Website panes run while a pixel of them is on screen: in a map cell on screen, in the mini pane, or in a portal of a pane on screen (README R37, R68). */
  private fun applyOnScreen() {
    for ((id, view) in views) view.setOnScreen(onScreen(id))
  }

  private fun onScreen(paneId: String, depth: Int = 0): Boolean {
    if (paneId == mini?.paneId) return true
    portalHosts[paneId]?.let { return depth < PaneVisibility.PORTAL_DEPTH && onScreen(it, depth + 1) }
    val entry = config.entry(paneId) ?: return false
    return (entry.x to entry.y) in onScreenCells
  }

  // --- Portals (README R68) -----------------------------------------------------------------------------------

  /**
   * Puts each pane that a portal shows into its portal's frame, and every other pane at its home. Then the inner
   * Android widget panes leave their long press to the grid, the pause rules follow, and each grid hears what its
   * portals show ([sendPortalStates]).
   */
  private fun applyPortals() {
    val paneHost = host ?: return
    portalReports.keys.retainAll(views.filterValues { it.portals != null }.keys)
    val density = resources.displayMetrics.density
    val order = config.allPanes.map { it.id }
    // A box outside its page never takes a pane: the page is wrong there.
    val pixels = mutableMapOf<PortalRules.Claim, Box>()
    val refused = mutableSetOf<PortalRules.Claim>()
    for ((hostId, report) in portalReports) {
      val (width, height) = views[hostId]?.pageSize() ?: continue
      for (box in report.items) {
        val claim = PortalRules.Claim(hostId, box.itemId, box.paneId)
        val place = PortalRules.pixels(box, density, width, height)
        if (place == null) refused += claim else pixels[claim] = place
      }
    }
    val states = PortalRules.assign(pixels.keys.toList(), order.toSet(), order) + refused.associateWith { State.UNAVAILABLE }
    val shown = states.filterValues { it == State.SHOWN }.keys.associateBy { it.paneId }
    portalHosts = shown.mapValues { it.value.hostId }
    // Panes that leave their portal go home first, before their frame goes.
    for (paneId in paneHost.portalPanes - shown.keys) paneHost.setPortal(paneId, null)
    for ((hostId, view) in views) {
      val layer = view.portals ?: continue
      val boxes = portalReports[hostId]?.items.orEmpty().mapNotNull { box ->
        val claim = shown[box.paneId]?.takeIf { it.hostId == hostId && it.itemId == box.itemId } ?: return@mapNotNull null
        Triple(box.itemId, checkNotNull(pixels[claim]) to (box.radius * density).toFloat(), box.live)
      }
      val frames = layer.show(boxes, ::whenDrawn)
      for ((itemId, _, _) in boxes) {
        val box = portalReports[hostId]?.items?.first { it.itemId == itemId } ?: continue
        frames[itemId]?.let { paneHost.setPortal(box.paneId, it) }
      }
      layer.pageBusy = hostId in holds || hostId in layers
    }
    appWidgets.paneViews.forEach { it.inPortal = it.pane.id in portalHosts && !paneHost.isLent(it.pane.id) }
    applyDotsHeight()
    applyOnScreen()
    applyVisibility()
    for ((hostId, report) in portalReports) {
      sendPortalStates(hostId, report, report.items.associate { box -> box.itemId to (states[PortalRules.Claim(hostId, box.itemId, box.paneId)] ?: State.UNAVAILABLE) })
    }
  }

  /**
   * Tells the grid [hostId] what its portals show for [report]. A shown portal counts as `shown` only once its pane drew
   * at its box, so the page keeps a picture until then; a pane that a mini pane borrows is `elsewhere`.
   */
  private fun sendPortalStates(hostId: String, report: Request.Portals, states: Map<String, State>) {
    val paneHost = host ?: return
    val final = states.mapValues { (itemId, state) -> if (state == State.SHOWN && paneHost.isLent(report.items.first { it.itemId == itemId }.paneId)) State.ELSEWHERE else state }
    val text = "${report.seq}:" + final.entries.joinToString { "${it.key}=${it.value}" }
    if (portalSent[hostId] == text) return
    portalSent[hostId] = text
    val round = (portalRounds[hostId] ?: 0) + 1
    portalRounds[hostId] = round
    val waits = report.items.filter { it.live && final[it.itemId] == State.SHOWN }.mapNotNull { box -> views[hostId]?.portals?.frame(box.itemId)?.getChildAt(0) }
    var left = waits.size
    var sent = false
    val send = {
      if (!sent && portalRounds[hostId] == round) {
        sent = true
        val json = JSONObject()
        final.forEach { (itemId, state) -> json.put(itemId, state.json) }
        views[hostId]?.bridge?.send(BridgeMessages.event("portalStates").put("seq", report.seq).put("states", json))
      }
    }
    if (left == 0) {
      send()
      return
    }
    // A pane that does not draw (paused off screen) still answers in time.
    pager?.postDelayed(Guard.runnable("portal states of $hostId") { send() }, PORTAL_DRAW_MS)
    for (view in waits) whenDrawn(view) { if (--left == 0) send() }
  }

  /** A picture of the portal [itemId] of [pane], as a `portalSnapshot` event: compressed off the UI thread. */
  private fun portalSnapshot(pane: Pane, itemId: String) {
    fun answer(url: String?) {
      views[pane.id]?.bridge?.send(BridgeMessages.event("portalSnapshot").put("itemId", itemId).put("url", url ?: JSONObject.NULL))
    }
    val layer = views[pane.id]?.portals
    val frame = layer?.frame(itemId)
    val content = frame?.getChildAt(0)
    if (frame == null || content == null || frame.width == 0 || frame.height == 0) {
      answer(null)
      return
    }
    // The page asks at its long press: the pane must not show the press of that finger (a website darkens a held
    // link), so its touch ends first and the picture waits for the pane's next frame. A native pane redraws in the
    // next frame; a web page reports its own frame.
    layer.cancelTouch()
    if (content is PaneView) content.whenDrawn { drawPicture(frame, ::answer) } else content.postOnAnimation { drawPicture(frame, ::answer) }
  }

  private fun drawPicture(frame: View, answer: (String?) -> Unit) {
    if (isDestroyed || frame.width == 0 || frame.height == 0) {
      answer(null)
      return
    }
    val bitmap =
      try {
        frame.drawToBitmap()
      } catch (_: IllegalStateException) {
        answer(null)
        return
      }
    background.execute(Guard.runnable("portal picture") {
      val bytes = ByteArrayOutputStream()
      @Suppress("DEPRECATION")
      val format = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Bitmap.CompressFormat.WEBP_LOSSY else Bitmap.CompressFormat.WEBP
      bitmap.compress(format, PICTURE_QUALITY, bytes)
      bitmap.recycle()
      val url = "data:image/webp;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)
      runOnUiThread { if (!isDestroyed) answer(url) }
    })
  }

  /**
   * A new off-map pane from the grid (README R68, `addPane`). The phone stores it only when the layout reads with it,
   * the id is new, and it is not a launcher pane: a page never adds a pane that gets the bridge.
   */
  private fun addPane(request: Request.AddPane) {
    val id = request.pane.getString("id")
    if (storedConfig.pane(id) != null) throw Refused(request.id, "The layout has a pane $id already")
    val outcome =
      LayoutStore.owner(this).edit(
        accept = { parsed ->
          val added = parsed.offMap.firstOrNull { it.id == id } ?: throw Refused(request.id, "A page adds off-map panes only")
          if (added.launcher) throw Refused(request.id, "A page cannot add a launcher pane")
        }
      ) { root ->
        root.getJSONArray("panes").put(JSONObject(request.pane.toString()))
        true
      }
    when (outcome) {
      is LayoutOwner.Outcome.Stored -> Unit
      is LayoutOwner.Outcome.Refused -> throw Refused(request.id, "That pane cannot be added: ${outcome.message}")
      else -> throw Refused(request.id, "The launcher has no layout yet")
    }
  }

  private fun launcherViews(): List<PaneView> = views.values.filter { it.bridge != null }

  private fun currentPane(): LauncherConfig.PaneEntry? = pager?.let { config.paneAt(it.currentX, it.currentY) }

  /** Ends a resize in the Android widget pane [paneId] (README R59). True when one was open. */
  private fun endWidgetEditing(paneId: String): Boolean = appWidgets.paneViews.firstOrNull { it.pane.id == paneId }?.endEditing() == true

  /** Ends a resize in each Android widget pane that a portal of the grid [hostId] shows (README R68). True when one was open. */
  private fun endPortalEditing(hostId: String): Boolean = portalHosts.filterValues { it == hostId }.keys.map { endWidgetEditing(it) }.any { it }

  fun showPage(x: Int, y: Int) {
    pager?.showPage(x, y, animate = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
  }

  private fun applyHold() {
    pager?.hold = picking || currentPane()?.id in holds
  }

  override fun onPageChanged(x: Int, y: Int) {
    // The copy shows the page that left the screen: another page must show as it is.
    cover.hide()
    // At once: the pane in the card may be the one that slides in, and its view must be in its cell.
    mini?.close(animate = false)
    val from = shownPane
    onPageShown(x, y)
    watchSwitch(from, shownPane)
  }

  /**
   * Watches the frames of a page switch for [SWITCH_WATCH_MS] and records the longest frame when it is longer than
   * [Diagnostics.SLOW_FRAME_MS], with the slow UI-thread work of that time (README R69).
   */
  private fun watchSwitch(from: String?, to: String?) {
    val started = System.currentTimeMillis()
    val choreographer = Choreographer.getInstance()
    var last = 0L
    var longest = 0L
    choreographer.postFrameCallback(
      object : Choreographer.FrameCallback {
        override fun doFrame(frameTimeNanos: Long) {
          val now = frameTimeNanos / 1_000_000
          if (last != 0L) longest = maxOf(longest, now - last)
          last = now
          if (System.currentTimeMillis() - started < SWITCH_WATCH_MS) {
            choreographer.postFrameCallback(this)
          } else if (longest > Diagnostics.SLOW_FRAME_MS) {
            val work = Diagnostics.workSince(started - SWITCH_WATCH_MS).joinToString(", ").ifEmpty { "none noted" }
            Diagnostics.record(Diagnostics.Tag.SLOW, "page $from to $to: a frame of $longest ms; slow UI-thread work: $work")
          }
        }
      }
    )
  }

  private var shownPane: String? = null

  /**
   * The page [x], [y] shows. A page change does no avoidable UI-thread work: launcher panes hear only `visible`
   * ([applyVisibility]), and the count for the pane shortcuts runs in the background.
   */
  private fun onPageShown(x: Int, y: Int) {
    val id = config.paneAt(x, y)?.id
    if (id != shownPane) {
      shownPane = id
      if (id != null && (x != 0 || y != 0)) background.execute(Guard.runnable("pane show count") { PaneShortcuts.shown(applicationContext, id) })
    }
    // Also without a change of page: a new launcher pane of [applyConfig] hears its `visible` here.
    applyVisibility()
    dots?.setCurrent(x, y)
    applyHold()
    updateBars()
  }

  /** A launcher pane decides what a swipe off the map does (its gestures). A website uses the pull for refreshing. */
  override fun onSwipeWithoutPage(x: Int, y: Int, direction: LauncherPager.Direction) {
    val entry = config.paneAt(x, y) ?: return
    val name =
      when (direction) {
        LauncherPager.Direction.FINGER_UP -> "up"
        LauncherPager.Direction.FINGER_DOWN -> "down"
        LauncherPager.Direction.FINGER_LEFT -> "left"
        LauncherPager.Direction.FINGER_RIGHT -> "right"
      }
    views[entry.id]?.bridge?.send(BridgeMessages.event("swipe").put("direction", name))
  }

  /** Website panes off screen pause; the ones that come on screen run again (README R37). */
  override fun onPagesOnScreen(cells: Set<Pair<Int, Int>>) {
    onScreenCells = cells
    applyOnScreen()
  }

  // --- Mini pane ([MiniPane.Listener], README R57) ---------------------------------------------------------------

  override fun onMiniPaneOpened(paneId: String) {
    appWidgets.paneViews.firstOrNull { it.pane.id == paneId }?.inMiniPane = true
    applyPortals()
    applyDotsHeight()
    applyOnScreen()
    applyVisibility()
  }

  override fun onMiniPaneClosed(paneId: String) {
    appWidgets.paneViews.firstOrNull { it.pane.id == paneId }?.inMiniPane = false
    applyPortals()
    applyDotsHeight()
    applyOnScreen()
    applyVisibility()
  }

  /** True when the person sees the launcher pane [paneId] (`visible` of protocol.ts). */
  private fun shownToPerson(paneId: String): Boolean = PaneVisibility.shown(paneId, currentPane()?.id, mini?.paneId, portalHosts)

  /** Each launcher pane hears a change of its `visible`, and loads again with it. */
  private fun applyVisibility() {
    for (view in launcherViews()) view.bridge?.setVisible(shownToPerson(view.pane.id))
  }

  override fun expandMiniPane(paneId: String): Boolean {
    val entry = config.entry(paneId) ?: return false
    // A portal holds the view of a pane on the map (README R68): its map cell is empty, so it shows full screen here.
    if (host?.portalOf(paneId) != null) return false
    mini?.close(animate = false)
    pager?.showPage(entry.x, entry.y, animate = false)
    return true
  }

  /**
   * Pane [paneId] starts a screen of its own now, for example Android's bind dialog; null: the start failed. When the
   * pane is in the mini pane, the card stays open over that screen ([onPause]). The next pause or touch ends the wait.
   */
  private fun screenOfPane(paneId: String?) {
    miniScreenOf = paneId?.takeIf { it == mini?.paneId }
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

  /** The Android widgets of the launcher, made on the UI thread, for the widget report (README R73). */
  fun widgetReporter(): AppWidgets = appWidgets

  /** Opens [paneId] in the mini pane. [anchor] is in CSS pixels of [sender]'s view. */
  private fun openMiniPane(requestId: Int, sender: Pane?, paneId: String, widthDp: Int, heightDp: Int, anchor: BridgeMessages.Bounds?) {
    val target = config.pane(paneId) ?: throw Refused(requestId, "The layout has no pane $paneId")
    if (target.id == sender?.id) throw Refused(requestId, "A pane cannot open itself as a mini pane")
    if (target.id == currentPane()?.id) throw Refused(requestId, "That pane is on screen already")
    val density = resources.displayMetrics.density
    val box =
      anchor?.let { bounds ->
        val origin = IntArray(2).also { at -> sender?.let { views[it.id] }?.getLocationInWindow(at) }
        val left = origin[0] + (bounds.x * density).toInt()
        val top = origin[1] + (bounds.y * density).toInt()
        Box(left, top, left + (bounds.width * density).toInt(), top + (bounds.height * density).toInt())
      }
    val card = mini ?: throw Refused(requestId, "The launcher has no window yet")
    if (!card.open(target.id, (widthDp * density).toInt(), (heightDp * density).toInt(), box, lightWallpaper)) {
      throw Refused(requestId, "That pane has no view")
    }
  }

  // --- Launcher panes ([LauncherHost]) ------------------------------------------------------------------------

  /** `PaneRef` of protocol.ts: [other] as [pane] sees it. */
  private fun paneRef(pane: Pane, other: MapPane): JSONObject =
    JSONObject()
      .put("id", other.id)
      .put("label", other.label)
      .put("sameOrigin", (other as? Pane)?.let { it.launcher && it.origin == pane.origin } == true)
      .put("kind", other.kind)

  private fun panesFor(pane: Pane): JSONArray = JSONArray(config.panes.map { paneRef(pane, it.pane).put("x", it.x).put("y", it.y) })

  private fun offMapFor(pane: Pane): JSONArray = JSONArray(config.offMap.map { paneRef(pane, it) })

  override fun stateFor(pane: Pane): JSONObject =
    JSONObject()
      .put("protocol", BridgeMessages.PROTOCOL)
      .put("paneId", pane.id)
      .put("panes", panesFor(pane))
      .put("offMap", offMapFor(pane))
      .put("apps", LauncherAppList.apps)
      .put("data", config.appData[pane.origin] ?: JSONObject())
      .put("insets", views[pane.id]?.insets ?: JSONObject().put("top", 0).put("bottom", 0).put("left", 0).put("right", 0).put("ime", 0).put("dots", 0))
      .put("visible", shownToPerson(pane.id))
      .put("theme", theme)
      .put("recents", recents)
      .put("notifications", Notifications.state(this))
      .put("access", access())
      .put("glance", glanceLines.json(paneIds()))
      .put("focus", focusJson())
      .also { if (pane.bundled) ProfileApps.addTo(it) }

  private val glanceLines = GlanceLines()

  private fun paneIds(): Set<String> = config.allPanes.map { it.id }.toSet()

  override fun glanceLine(pane: Pane, text: String) {
    if (SafeMode.active || !glanceLines.set(pane.id, text)) return
    val lines = glanceLines.json(paneIds())
    for (view in launcherViews()) {
      view.bridge?.send(BridgeMessages.event("glance").put("glance", lines))
      view.bridge?.stateChanged()
    }
  }

  /** JavaScript sent a new app list ([LauncherAppList]). */
  fun appsChanged() {
    for (view in launcherViews()) {
      view.bridge?.send(BridgeMessages.event("apps").put("apps", LauncherAppList.apps))
      view.bridge?.stateChanged()
    }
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

  private var sentNotifications = ""

  /** The dot counts or the access changed: launcher panes get the new `NotificationState`. */
  private fun notificationsChanged() {
    val state = Notifications.state(this)
    val text = state.toString()
    if (text == sentNotifications) return
    sentNotifications = text
    for (view in launcherViews()) {
      view.bridge?.send(BridgeMessages.event("notifications").put("notifications", state))
      view.bridge?.stateChanged()
    }
  }

  /** Reads the recent apps again (on resume: the person may have used an app or allowed usage access). */
  private fun refreshRecents() {
    val installed = LauncherAppList.packages
    background.execute(Guard.runnable("recent apps") {
      val next = RecentApps.read(applicationContext, installed)
      runOnUiThread(
        Guard.runnable("recent apps") {
          if (isDestroyed || next.toString() == recents.toString()) return@runnable
          recents = next
          for (view in launcherViews()) {
            view.bridge?.send(BridgeMessages.event("recents").put("recents", next))
            view.bridge?.stateChanged()
          }
        }
      )
    })
  }

  override fun handle(pane: Pane, request: Request): Any {
    fun stored(packageName: String) {
      if (packageName !in LauncherAppList.packages) throw Refused(request.id, "$packageName is not an installed app")
    }
    // An app of the private space opens and shows its info, but nothing about it is stored (README R90).
    fun installed(packageName: String) {
      if (!pane.bundled || !ProfileApps.has(packageName)) stored(packageName)
    }
    if (BridgeMessages.bundledOnly(request) && !pane.bundled) throw Refused(request.id, "Only the bundled launcher pages may search contacts, shortcuts and providers")
    // Safe mode (README R80) skips the phone reads of At a Glance: the calendar, the location and the network.
    if (SafeMode.active && BridgeMessages.glanceReads(request)) throw Refused(request.id, "Safe mode: Florb skips the At a Glance data")
    when (request) {
      is Request.Hello -> {
        // A page that loads again registers its search again, and reports its portals again from seq 1.
        providers.remove(pane.id)
        if (portalReports.remove(pane.id) != null) {
          portalSent.remove(pane.id)
          applyPortals()
        }
        return stateFor(pane)
      }
      is Request.Launch -> {
        installed(request.packageName)
        launch(pane, request)
      }
      is Request.Shortcuts -> {
        installed(request.packageName)
        return shortcuts(request.packageName)
      }
      is Request.StartShortcut -> {
        installed(request.packageName)
        return startShortcut(request)
      }
      is Request.OpenHomeSettings -> start(Intent(Settings.ACTION_HOME_SETTINGS))
      is Request.SearchHandlers -> return searchHandlers()
      is Request.AppInfo -> {
        installed(request.packageName)
        app(request.id) { AppActions.info(this, request.packageName) }
      }
      is Request.Uninstall -> {
        installed(request.packageName)
        app(request.id) { AppActions.uninstall(this, request.packageName) }
      }
      is Request.ChangeIcon -> {
        stored(request.packageName)
        start(Intent(this, SettingsActivity::class.java).putExtra(SettingsActivity.EXTRA_ICON_FOR, request.packageName))
      }
      is Request.SetAppHidden -> {
        stored(request.packageName)
        setAppHidden(request)
      }
      is Request.OpenSettings -> start(Intent(this, SettingsActivity::class.java))
      is Request.PickWallpaper -> start(Intent.createChooser(Intent(Intent.ACTION_SET_WALLPAPER), null))
      is Request.OpenAccessibilitySettings -> start(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
      is Request.OpenUsageAccess -> openUsageAccess()
      is Request.Notifications -> return Notifications.forApp(request.packageName)
      is Request.OpenNotification -> {
        val entry = Notifications.find(request.key) ?: throw Refused(request.id, "That notification is gone")
        if (!Notifications.open(entry)) throw Refused(request.id, "That notification has nothing to open")
      }
      is Request.DismissNotification -> {
        val entry = Notifications.find(request.key) ?: throw Refused(request.id, "That notification is gone")
        if (!entry.clearable) throw Refused(request.id, "That notification cannot be dismissed")
        if (!Notifications.dismiss(entry)) throw Refused(request.id, "Notification access is off")
      }
      is Request.OpenNotificationAccess -> openNotificationAccess()
      is Request.HoldPager -> {
        if (request.hold) holds.add(pane.id) else holds.remove(pane.id)
        applyHold()
        // A long press or a drag of the page takes the touch from its portal (README R68).
        views[pane.id]?.portals?.pageBusy = pane.id in holds || pane.id in layers
      }
      is Request.BackLayer -> {
        if (request.open) layers.add(pane.id) else layers.remove(pane.id)
        views[pane.id]?.portals?.pageBusy = pane.id in holds || pane.id in layers
      }
      is Request.Haptic ->
        window.decorView.performHapticFeedback(
          when (request.kind) {
            "pick" -> HapticFeedbackConstants.LONG_PRESS
            "drop" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
            else -> HapticFeedbackConstants.CLOCK_TICK
          }
        )
      is Request.ExpandNotifications -> expandNotifications(this)
      is Request.LockScreen -> return LockService.lock()
      is Request.SetFocus -> {
        val modes = runCatching { FocusModes.modes(storedConfig) }.getOrElse { throw Refused(request.id, "The focus modes of the layout do not read") }
        if (request.mode != null && modes.none { it.id == request.mode }) throw Refused(request.id, "The layout has no focus mode ${request.mode}")
        Focus.choose(this, request.mode, request.minutes)
      }
      is Request.AllowHiddenApps -> Focus.allowHiddenApps(this)
      is Request.FocusAuto -> Focus.auto(this)
      is Request.OpenLastApp -> FlorbActionActivity.run(this, FlorbAction.LastApp)
      is Request.ShowPane -> {
        if (config.paneAt(request.x, request.y) == null) throw Refused(request.id, "No pane at ${request.x}, ${request.y}")
        showPage(request.x, request.y)
      }
      is Request.PauseProfile -> {
        try {
          return AppPlatform.get(this).pause(request.profile, request.paused)
        } catch (error: RuntimeException) {
          throw Refused(request.id, "Android did not do that. Florb must be the default Home app. ${error.message.orEmpty()}")
        }
      }
      is Request.CarryToHome -> {
        stored(request.packageName)
        return carryToHome(pane, request.packageName)
      }
      is Request.ClaimPress -> portalHosts[pane.id]?.let { host -> views[host]?.bridge?.send(BridgeMessages.event("portalClaim").put("paneId", pane.id)) }
      is Request.OpenMiniPane -> openMiniPane(request.id, pane, request.paneId, request.widthDp, request.heightDp, request.anchor)
      is Request.SetData -> writeData(pane, request)
      is Request.ShowKeyboard -> if (currentPane()?.id == pane.id || mini?.paneId == pane.id) views[pane.id]?.showKeyboard()
      is Request.WebSearch ->
        startFor(SearchPolicy.Kind.WEB, SearchIntents.browse(SearchPolicy.webAddress(searchPolicy().webTemplate, request.query, Uri::encode)))
      is Request.AllShortcuts -> return allShortcuts()
      is Request.SearchContacts -> {
        if (!granted(BridgeMessages.Permission.CONTACTS)) throw Refused(request.id, "Contacts access is off")
        return contactSearch.search(request.query, CONTACTS_SHOWN)
      }
      is Request.OpenContact -> {
        if (!granted(BridgeMessages.Permission.CONTACTS)) throw Refused(request.id, "Contacts access is off")
        val target = request.target
        if (target == null) start(contactSearch.card(request.key))
        else {
          val intent = contactSearch.intentFor(request.key, target.ref, target.action, LauncherAppList.packages) ?: throw Refused(request.id, "That contact detail is gone")
          val kind = SearchPolicy.kindOf(target.ref.kind, target.action)
          if (kind == null) start(intent) else startFor(kind, intent)
        }
      }
      is Request.SearchEvents -> {
        if (!granted(BridgeMessages.Permission.CALENDAR)) throw Refused(request.id, "Calendar access is off")
        return CalendarSearch.search(this, request.query, System.currentTimeMillis())
      }
      is Request.OpenEvent -> {
        if (!granted(BridgeMessages.Permission.CALENDAR)) throw Refused(request.id, "Calendar access is off")
        start(CalendarSearch.intentFor(this, request.eventId, request.begin, request.end) ?: throw Refused(request.id, "That event is gone"))
      }
      is Request.QuickAction -> {
        val handlers = searchPolicy().handlers
        val kind = SearchPolicy.kindOf(request.action)
        // A default or a block for directions goes through the maps intent that every maps app takes.
        val generic = request.action == SearchRules.QuickAction.NAVIGATE && (handlers.defaults[kind] != null || !handlers.allows(kind, SearchIntents.MAPS_PACKAGE))
        startFor(kind, if (generic) SearchIntents.maps(request.value) else SearchIntents.quick(request.action, request.value, LauncherAppList.packages))
      }
      is Request.OpenSystemSettings -> start(SearchIntents.settings(request.page))
      is Request.RequestPermission -> requestPermission(request.permission, pane.id)
      is Request.UpcomingEvents -> {
        if (!granted(BridgeMessages.Permission.CALENDAR)) throw Refused(request.id, "Calendar access is off")
        return Glance.upcomingEvents(this, System.currentTimeMillis())
      }
      is Request.OpenCalendar -> start(Glance.calendarIntent(System.currentTimeMillis()))
      is Request.Weather ->
        return try {
          Glance.weather(this, request.city, request.fahrenheit, granted(BridgeMessages.Permission.LOCATION), System.currentTimeMillis())
        } catch (problem: IllegalStateException) {
          throw Refused(request.id, problem.message ?: "No weather")
        } catch (problem: java.io.IOException) {
          throw Refused(request.id, "No connection to Open-Meteo")
        } catch (problem: JSONException) {
          throw Refused(request.id, "Open-Meteo sent an answer that Florb cannot read")
        }
      is Request.AskProviders -> return askProviders(pane, request)
      is Request.SearchProvider -> providers[pane.id] = request
      is Request.SearchResults -> {
        val provider = providers[pane.id] ?: throw Refused(request.id, "This pane is not a search provider: send searchProvider first")
        val asker = searches[request.queryId] ?: throw Refused(request.id, "That search is over")
        views[asker]?.bridge?.send(
          BridgeMessages.event("providerResults")
            .put("queryId", request.queryId)
            .put("paneId", pane.id)
            .put("name", provider.name)
            .also { event -> provider.icon?.let { event.put("icon", it) } }
            .put("items", JSONArray(request.items.map { it.toJson() }))
        )
      }
      is Request.Portals -> {
        if (views[pane.id]?.portals == null) throw Refused(request.id, "This pane has no portals")
        val previous = portalReports[pane.id]
        if (previous != null && request.seq <= previous.seq) throw Refused(request.id, "seq ${request.seq} is not newer than ${previous.seq}")
        portalReports[pane.id] = request
        views[pane.id]?.portals?.covers = request.covers.map { PortalRules.coverPixels(it, resources.displayMetrics.density) }
        applyPortals()
      }
      is Request.PortalSnapshot -> portalSnapshot(pane, request.itemId)
      is Request.AddPane -> {
        addPane(request)
        return true
      }
      is Request.OpenLinkTile -> {
        val address =
          BridgeMessages.linkTileAddress(config.appData[Pane.LAUNCHER_ORIGIN], pane.id, request.itemId)
            ?: throw Refused(request.id, "This grid has no link tile ${request.itemId}")
        start(Intent(Intent.ACTION_VIEW, Uri.parse(address)).addCategory(Intent.CATEGORY_BROWSABLE))
      }
      is Request.OpenAddSite -> start(SheetActivity.intent(this, SheetActivity.Mode.ADD_SITE, request.url))
      is Request.Diagnostic -> Diagnostics.record(Diagnostics.Tag.PAGE, "pane ${pane.id}: ${request.text}")
      is Request.PreviewSite,
      is Request.PreviewFrame,
      is Request.AddSite,
      is Request.CopyText,
      is Request.RunFlorbAction,
      is Request.ShortcutDone,
      is Request.CloseSheet -> throw Refused(request.id, "Only the Florb sheet sends this request")
      is Request.OpenProviderItem -> {
        if (request.paneId !in providers) throw Refused(request.id, "That pane is not a search provider")
        val target = config.pane(request.paneId) ?: throw Refused(request.id, "That pane is gone")
        val entry = config.entry(target.id)
        // An off-map provider shows as a mini pane, as large as the screen allows.
        if (entry != null) showPage(entry.x, entry.y)
        else openMiniPane(request.id, null, target.id, BridgeMessages.MINI_PANE_SIZE.last, BridgeMessages.MINI_PANE_SIZE.last, null)
        views[target.id]?.bridge?.send(BridgeMessages.event("searchOpen").put("itemId", request.itemId))
      }
    }
    return JSONObject.NULL
  }

  // --- Search -------------------------------------------------------------------------------------------------

  /** Sends the query to every search provider; their answers go to [pane] as `providerResults` events. */
  private fun askProviders(pane: Pane, request: Request.AskProviders): JSONObject {
    val queryId = nextQueryId++
    searches[queryId] = pane.id
    for (paneId in providers.keys) {
      views[paneId]?.bridge?.send(BridgeMessages.event("searchQuery").put("queryId", queryId).put("query", request.query))
    }
    return JSONObject().put("queryId", queryId)
  }

  /** The Android permissions of [permission]; the first one decides whether it is granted. */
  private fun androidPermissions(permission: BridgeMessages.Permission): Array<String> =
    when (permission) {
      BridgeMessages.Permission.CONTACTS -> arrayOf(Manifest.permission.READ_CONTACTS)
      BridgeMessages.Permission.CALENDAR -> arrayOf(Manifest.permission.READ_CALENDAR)
      BridgeMessages.Permission.LOCATION -> arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION)
      // Android 12 and later grant fine location only with coarse location in the same request.
      BridgeMessages.Permission.WIFI -> arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
      BridgeMessages.Permission.BLUETOOTH -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) arrayOf(Manifest.permission.BLUETOOTH_CONNECT) else emptyArray()
    }

  private fun granted(permission: BridgeMessages.Permission): Boolean =
    androidPermissions(permission).firstOrNull()?.let { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED } ?: true

  /** `SearchAccess` of protocol.ts: the permissions of search and At a Glance. Focus rules have their own (`FocusState.missing`). */
  private fun access(): JSONObject =
    JSONObject().also { json ->
      listOf(BridgeMessages.Permission.CONTACTS, BridgeMessages.Permission.CALENDAR, BridgeMessages.Permission.LOCATION).forEach { json.put(it.json, granted(it)) }
    }

  private val contactSearch by lazy { ContactSearch(this) }

  /**
   * Android's permission dialog. After a second refusal Android shows no dialog any more: then Florb's app settings
   * open, where the person can allow it.
   */
  private fun requestPermission(permission: BridgeMessages.Permission, paneId: String) {
    if (granted(permission)) return
    screenOfPane(paneId)
    val names = androidPermissions(permission)
    val name = names.first()
    val prefs = getSharedPreferences(PERMISSION_PREFS, Context.MODE_PRIVATE)
    val asked = "${permission.json}Asked"
    if (prefs.getBoolean(asked, false) && !shouldShowRequestPermissionRationale(name)) {
      start(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
      return
    }
    prefs.edit().putBoolean(asked, true).apply()
    requestPermissions(names, PERMISSION_REQUEST)
  }

  override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, grantResults: IntArray) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    Guard.run("permission result") {
      if (requestCode == PERMISSION_REQUEST) {
        accessChanged()
        FocusContext.refresh()
        sendFocus()
      }
    }
  }

  private var sentAccess = ""

  /** A permission of search changed (the dialog, or Android's settings): launcher panes get it. */
  private fun accessChanged() {
    val access = access()
    if (access.toString() == sentAccess) return
    sentAccess = access.toString()
    for (view in launcherViews()) {
      view.bridge?.send(BridgeMessages.event("access").put("access", access))
      view.bridge?.stateChanged()
    }
  }

  /** The shortcuts of every installed app, `[{packageName, id, label, person?}]`, at most [SHORTCUTS_SHOWN]. Empty unless Florb is the default Home app. */
  private fun allShortcuts(): JSONArray {
    val result = JSONArray()
    val installed = LauncherAppList.packages
    try {
      val apps = launcherApps()
      if (!apps.hasShortcutHostPermission()) return result
      val contacts = granted(BridgeMessages.Permission.CONTACTS)
      val query =
        LauncherApps.ShortcutQuery()
          .setQueryFlags(
            LauncherApps.ShortcutQuery.FLAG_MATCH_DYNAMIC or
              LauncherApps.ShortcutQuery.FLAG_MATCH_MANIFEST or
              LauncherApps.ShortcutQuery.FLAG_MATCH_PINNED
          )
      apps.getShortcuts(query, Process.myUserHandle())
        ?.filter { it.`package` in installed && it.isEnabled }
        ?.sortedWith(compareBy({ it.`package` }, { it.rank }))
        ?.take(SHORTCUTS_SHOWN)
        ?.forEach { shortcut ->
          result.put(
            JSONObject()
              .put("packageName", shortcut.`package`)
              .put("id", shortcut.id)
              .put("label", (shortcut.shortLabel ?: shortcut.longLabel ?: shortcut.id).toString())
              .also { if (shortcut.categories?.contains(CONVERSATION_CATEGORY) == true) it.put("person", true) }
              .also { json ->
                // Only a contact that the address book has: Add to Home then gives a contact tile (README R63).
                if (contacts) ShortcutStart.contactKey(shortcut.id, contactSearch::exists, false)?.let { json.put("contactKey", it) }
              }
          )
        }
    } catch (_: SecurityException) {
      // Only the default Home app may read shortcuts: none.
    } catch (_: IllegalStateException) {
      // The user is locked: none.
    }
    return result
  }

  /** Florb's own switch in Usage access where Android offers it (Android 10 and later), else the list of apps. */
  private fun openUsageAccess() {
    try {
      startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS, Uri.parse("package:$packageName")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: ActivityNotFoundException) {
      start(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
    }
  }

  /** Florb's own switch in Notification access where Android offers it (Android 11 and later), else the list. */
  private fun openNotificationAccess() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      try {
        startActivity(
          Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
            .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, Notifications.component(this).flattenToString())
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        )
        return
      } catch (_: ActivityNotFoundException) {
        // Some phones have only the list.
      }
    }
    start(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
  }

  private fun launcherApps() = getSystemService(Context.LAUNCHER_APPS_SERVICE) as LauncherApps

  /** True when Florb may read and start the shortcuts of other apps: only the default Home app may. */
  private fun shortcutHost(): Boolean =
    try {
      launcherApps().hasShortcutHostPermission()
    } catch (_: SecurityException) {
      false
    } catch (_: IllegalStateException) {
      // The user is locked.
      false
    }

  private fun isDefaultHome(): Boolean =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) getSystemService(RoleManager::class.java).isRoleHeld(RoleManager.ROLE_HOME)
    else packageManager.resolveActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName == packageName

  /** True when [app] shows a contact card (Google Contacts and other contacts apps). */
  private fun opensContacts(app: String): Boolean =
    packageManager.resolveActivity(Intent(Intent.ACTION_VIEW).setDataAndType(ContactSearch.lookupUri("x"), ContactsContract.Contacts.CONTENT_ITEM_TYPE).setPackage(app), 0) != null

  /** The contact that a shortcut of [app] stands for ([ShortcutStart.contactKey]). */
  private fun shortcutContact(app: String, shortcutId: String, appOpensContacts: Boolean): String? =
    ShortcutStart.contactKey(shortcutId, if (granted(BridgeMessages.Permission.CONTACTS)) contactSearch::exists else null, appOpensContacts)

  /**
   * Starts a shortcut, or what it stands for (README R63, [ShortcutStart]). The reply says what opened and whether
   * Florb is not the default Home app, so the page can say why the shortcut itself did not start.
   */
  private fun startShortcut(request: Request.StartShortcut): JSONObject {
    val host = shortcutHost()
    val opensContacts = opensContacts(request.packageName)
    val facts = ShortcutStart.Facts(request.packageName, host, shortcutContact(request.packageName, request.shortcutId, opensContacts), opensContacts)
    for (way in ShortcutStart.ways(facts)) {
      try {
        when (way) {
          ShortcutStart.Way.Shortcut -> AppActions.startShortcut(this, request.packageName, request.shortcutId)
          is ShortcutStart.Way.Contact -> startActivity(contactSearch.card(way.lookupKey).apply { way.packageName?.let(::setPackage) }.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
          ShortcutStart.Way.App -> AppActions.launch(this, request.packageName)
        }
        return JSONObject().put("opened", ShortcutStart.name(way)).put("notHome", !host && !isDefaultHome())
      } catch (error: RuntimeException) {
        // ActivityNotFoundException, SecurityException, IllegalStateException: the next way.
        Log.w(TAG, "Shortcut ${request.shortcutId} of ${request.packageName}: ${ShortcutStart.name(way)} did not open", error)
      }
    }
    throw Refused(request.id, "Android did not open the shortcut or its app.")
  }

  /**
   * Launcher settings > Search settings (README R64): the search pane of the map with its settings open, else Home,
   * whose grid opens its search with the settings. Known limit: when Android had closed this activity, the link only
   * opens the launcher; revisit if that happens often.
   */
  private fun openSearchSettings() {
    val target = config.panes.firstOrNull { it.pane.kind == "search" } ?: config.paneAt(0, 0) ?: return
    showPage(target.x, target.y)
    views[target.id]?.bridge?.send(BridgeMessages.event("searchSettings"))
  }

  /** The search settings that the phone applies ([SearchPolicy]). Broken settings count as the defaults: search works on. */
  private fun searchPolicy(): SearchPolicy.Settings =
    try {
      SearchPolicy.parse(config.appData[Pane.LAUNCHER_ORIGIN]?.opt(SearchPolicy.KEY))
    } catch (error: IllegalArgumentException) {
      Log.w(TAG, "The search settings are broken: ${error.message}")
      SearchPolicy.DEFAULTS
    }

  /**
   * Starts a search intent of [kind] in the app that the search settings pick (README R64): the person's default, else
   * Android's default, never a hidden or blocked app. An intent for one app ([Intent.getPackage]) only checks that app.
   */
  private fun startFor(kind: SearchPolicy.Kind, intent: Intent) {
    val handlers = searchPolicy().handlers
    val explicit = intent.`package`
    if (explicit != null) {
      if (!handlers.allows(kind, explicit)) throw Refused(null, "${appName(explicit)} is blocked for ${kind.json} in Search settings.")
      start(intent)
      return
    }
    val matches = packageManager.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)
    val candidates = matches.map { it.activityInfo.packageName }
    val resolved = packageManager.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName
    when (val choice = SearchPolicy.choose(kind, candidates, resolved?.takeIf { it in candidates }, handlers)) {
      is SearchPolicy.Choice.App -> start(intent.setPackage(choice.packageName))
      SearchPolicy.Choice.AndroidDefault -> start(intent)
      is SearchPolicy.Choice.Chooser -> {
        val excluded = matches.filter { it.activityInfo.packageName !in choice.allowed }.map { ComponentName(it.activityInfo.packageName, it.activityInfo.name) }
        start(Intent.createChooser(intent, null).putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, excluded.toTypedArray()))
      }
      SearchPolicy.Choice.Nobody -> throw Refused(null, "Search settings block every app that can do this.")
    }
  }

  /** The installed apps that can do each kind of search action, for Search settings (`SearchHandlerApps` of protocol.ts). */
  private fun searchHandlers(): JSONObject {
    val samples =
      mapOf(
        SearchPolicy.Kind.CALL to SearchIntents.dial("0"),
        SearchPolicy.Kind.MESSAGE to SearchIntents.message("0"),
        SearchPolicy.Kind.EMAIL to SearchIntents.email("a@example.com"),
        SearchPolicy.Kind.NAVIGATE to SearchIntents.maps("x"),
        SearchPolicy.Kind.LINK to SearchIntents.browse("https://example.com"),
        SearchPolicy.Kind.WEB to SearchIntents.browse("https://example.com"),
      )
    val installed = LauncherAppList.packages
    return JSONObject().also { json ->
      for ((kind, intent) in samples) {
        val apps = packageManager.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY).map { it.activityInfo.packageName }.distinct().filter { it in installed }
        json.put(kind.json, JSONArray(apps))
      }
    }
  }

  private fun appName(packageName: String): String =
    try {
      packageManager.getApplicationLabel(packageManager.getApplicationInfo(packageName, 0)).toString()
    } catch (_: PackageManager.NameNotFoundException) {
      packageName
    }

  private fun start(intent: Intent) {
    try {
      startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (error: ActivityNotFoundException) {
      throw Refused(null, "Nothing on this phone opens that: ${error.message}")
    }
  }

  /** Opens the app's main activity, growing out of the icon ([Request.Launch.bounds], CSS pixels of the pane). */
  private fun launch(pane: Pane, request: Request.Launch) {
    val view = views[pane.id]
    val bounds =
      request.bounds?.let { box ->
        val origin = IntArray(2).also { view?.getLocationOnScreen(it) }
        val density = resources.displayMetrics.density
        Rect(
          origin[0] + (box.x * density).toInt(),
          origin[1] + (box.y * density).toInt(),
          origin[0] + ((box.x + box.width) * density).toInt(),
          origin[1] + ((box.y + box.height) * density).toInt(),
        )
      }
    app(request.id) { AppActions.launch(this, request.packageName, bounds, view) }
  }

  /** Runs a call of [AppActions]; the page hears why it failed. */
  private fun app(id: Int, call: () -> Unit) {
    try {
      call()
    } catch (error: RuntimeException) {
      throw Refused(id, "Android did not do that: ${error.message}")
    }
  }

  /** App shortcuts `[{id, label}]`. Empty unless Florb is the default Home app. */
  private fun shortcuts(packageName: String): JSONArray =
    JSONArray(
      AppActions.shortcuts(this, packageName).map { JSONObject().put("id", it.id).put("label", (it.shortLabel ?: it.longLabel ?: it.id).toString()) }
    )

  /** Changes the stored layout through [LayoutStore] (README R88). Refused when there is none, or the result does not read. */
  private fun changeStored(id: Int, how: LayoutOwner.How, change: (JSONObject) -> Unit) {
    when (val outcome = LayoutStore.owner(this).edit(how) { root -> change(root).let { true } }) {
      is LayoutOwner.Outcome.Stored -> Unit
      is LayoutOwner.Outcome.Refused -> throw Refused(id, outcome.message)
      else -> throw Refused(id, "The launcher has no layout yet")
    }
  }

  override fun widgetTile(paneId: String, itemId: String): Widget? = Widget.tile(config.appData[Pane.LAUNCHER_ORIGIN], paneId, itemId)

  /** Stores one key of the pane's origin. Other panes of the origin get the new value at once. */
  private fun writeData(pane: Pane, request: Request.SetData) {
    changeStored(request.id, LayoutOwner.How.Data(pane.origin, request.key)) { root ->
      val all = root.getJSONObject("appData")
      val before = all.optJSONObject(pane.origin)?.opt(request.key)
      if (ProfileApps.added(before, request.value, AppPlatform.get(this).privateProfiles).isNotEmpty()) {
        throw Refused(request.id, "Apps of the private space show only in the app list and search")
      }
      all.put(pane.origin, BridgeMessages.applyWrite(all.optJSONObject(pane.origin), request, all.length()))
    }
    for (view in launcherViews().filter { it.pane.origin == pane.origin }) {
      if (view.pane.id != pane.id) {
        view.bridge?.send(BridgeMessages.event("data").put("key", request.key).put("value", request.value ?: JSONObject.NULL))
      }
      view.bridge?.stateChanged()
    }
  }

  /** The app list of JavaScript follows: it sends the apps again with the new `hidden`. */
  private fun setAppHidden(request: Request.SetAppHidden) {
    changeStored(request.id, LayoutOwner.How.Layout) { root ->
      val list = root.getJSONObject("settings").getJSONArray("hiddenApps")
      val names = (0 until list.length()).map { list.getString(it) }.filter { it != request.packageName }
      root.getJSONObject("settings").put("hiddenApps", JSONArray(if (request.hidden) names + request.packageName else names))
    }
  }

  // --- Website panes --------------------------------------------------------------------------------------------

  /** Adds [host] to the app hosts of the pane in the stored configuration, tells JavaScript, and loads it again. */
  private fun onAllowHost(view: PaneView, host: String) {
    addToPaneList(view, "appHosts", host)
    view.loadStart()
  }

  /** Adds [selector] to the hidden elements of the pane; it hides it at once. */
  private fun onHideElement(view: PaneView, selector: String) {
    addToPaneList(view, "hiddenElements", selector)
  }

  /** Adds [value] to the list [field] of the pane in the stored configuration, and tells JavaScript. */
  private fun addToPaneList(view: PaneView, field: String, value: String) {
    changePane(view.pane.id) { pane ->
      val list = pane.getJSONArray(field)
      if ((0 until list.length()).none { list.getString(it) == value }) list.put(value)
    }
  }

  /** Writes the grid of an Android widget pane to the stored configuration, and tells JavaScript (README R59). */
  private fun storeAppWidgetGrid(paneId: String, grid: AppWidgetGrid) {
    changePane(paneId) { pane -> pane.put("appWidgets", grid.toJson()) }
  }

  /** An app's request to add a widget ([PinItemActivity]). Returns what to tell the person. */
  @androidx.annotation.RequiresApi(Build.VERSION_CODES.O)
  fun acceptPinnedWidget(request: LauncherApps.PinItemRequest): String =
    appWidgets.acceptPin(request, config.panes.mapNotNull { it.pane as? AppWidgetPane })

  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    Guard.run("activity result $requestCode") { appWidgets.onActivityResult(requestCode, resultCode, data) }
  }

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

  /** Shows a website pane in picker mode. The pager holds still until the person taps Done. */
  fun pickElements(paneId: String) {
    val entry = config.panes.firstOrNull { it.id == paneId } ?: return
    val view = views[paneId] ?: return
    pager?.showPage(entry.x, entry.y, animate = false)
    picking = true
    applyHold()
    view.startPicker()
  }

  private fun onPickerDone(view: PaneView) {
    picking = false
    applyHold()
  }

  private fun onThemeColor(view: PaneView, color: Int) {
    if (currentPane()?.id == view.pane.id) updateBars()
  }

  /** Dark bar icons on light websites, light icons on dark ones. Launcher panes and widgets follow the wallpaper. */
  private fun updateBars() {
    val entry = currentPane()
    val light =
      if (entry == null || entry.pane.onWallpaper) {
        lightWallpaper
      } else {
        ColorUtils.calculateLuminance(views[entry.id]?.themeColor ?: Color.WHITE) > 0.5
      }
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = light
      isAppearanceLightNavigationBars = light
    }
    dots?.lightBackground = light
  }

  /** The wallpaper or its colours changed (or the launcher came back): launcher panes get the new theme. */
  private fun refreshTheme() {
    val next = WallpaperTheme.read(this)
    if (next.toString() == theme.toString()) return
    theme = next
    appWidgets.paneViews.forEach { it.lightWallpaper = lightWallpaper }
    launcherViews().forEach {
      it.bridge?.send(BridgeMessages.event("theme").put("theme", next))
      it.bridge?.stateChanged()
    }
    updateBars()
  }

  /** The Home button opens the launcher again: show Home, and tell the launcher panes so they close menus and folders. */
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    Guard.run("new intent") { onIntent(intent) }
  }

  private fun onIntent(intent: Intent) {
    takeAction(intent)
    if (intent.getBooleanExtra(EXTRA_SEARCH_SETTINGS, false)) {
      openSearchSettings()
      return
    }
    if (intent.hasCategory(Intent.CATEGORY_HOME)) {
      // Like Launcher3: the window has focus and the intent did not bring the launcher to the front.
      val inFront = hasWindowFocus() && (intent.flags and Intent.FLAG_ACTIVITY_BROUGHT_TO_FRONT) == 0
      // Home closes an open mini pane first; on screen, that is all that it does.
      val miniOpen = mini?.paneId != null || miniClosedOnPause
      mini?.close(animate = inFront)
      if (miniOpen && inFront) return
      val again = inFront && pager?.let { it.currentX == 0 && it.currentY == 0 } == true
      // Slide only while the launcher is on screen; coming back from another app shows Home at once.
      showPage(0, 0)
      launcherViews().forEach { it.bridge?.send(BridgeMessages.event("home").put("again", again)) }
    }
  }

  // --- Florb actions of other apps (README R60) --------------------------------------------------------------------

  /** An action of [FlorbActionActivity] that runs once the launcher is in front. */
  private var pendingAction: FlorbAction? = null

  /** True while the launcher shows, also under a translucent screen. */
  fun isStartedNow(): Boolean = lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)

  /** Reads [EXTRA_ACTION]. This activity is exported (Home), so the address gets the same checks as from outside. */
  private fun takeAction(intent: Intent?) {
    val text = intent?.getStringExtra(EXTRA_ACTION) ?: return
    intent.removeExtra(EXTRA_ACTION)
    pendingAction =
      try {
        FlorbActions.parse(text)
      } catch (error: FlorbActions.Refused) {
        toast(getString(R.string.action_refused, error.message))
        null
      }
  }

  private fun toast(text: String) = android.widget.Toast.makeText(this, text, android.widget.Toast.LENGTH_LONG).show()

  /** Runs an action that needs the launcher on screen. The others run in [FlorbActionActivity.run]. */
  private fun runAction(action: FlorbAction) {
    val current = pager ?: return
    when (action) {
      FlorbAction.Home -> showPage(0, 0)
      FlorbAction.NextPane, FlorbAction.PreviousPane -> {
        val order = FlorbActions.readingOrder(config.panes.map { it.x to it.y })
        val at = order.indexOf(current.currentX to current.currentY)
        if (order.isEmpty()) return
        val step = if (action == FlorbAction.NextPane) 1 else -1
        val (x, y) = order[Math.floorMod((if (at == -1) 0 else at) + step, order.size)]
        showPage(x, y)
      }
      is FlorbAction.Pane -> {
        val entry = config.entry(action.paneId)
        if (entry == null) toast(getString(R.string.action_no_pane_on_map, action.paneId)) else showPage(entry.x, entry.y)
      }
      FlorbAction.Drawer -> {
        val drawer = config.panes.firstOrNull { it.pane.kind == "drawer" }
        if (drawer == null) toast(getString(R.string.action_no_drawer)) else showPage(drawer.x, drawer.y)
      }
      is FlorbAction.MiniPane -> {
        val target = config.pane(action.paneId)
        when {
          target == null -> toast(getString(R.string.action_no_pane, action.paneId))
          target.id == currentPane()?.id -> Unit
          else ->
            try {
              openMiniPane(0, null, target.id, action.size.width, action.size.height, null)
            } catch (error: Refused) {
              toast(error.message ?: "")
            }
        }
      }
      FlorbAction.Search -> pageAction(JSONObject().put("kind", "search"), launcherPageInFront(setOf("grid", "drawer", "search")))
      FlorbAction.Recents -> pageAction(JSONObject().put("kind", "recents"), launcherPageInFront(setOf("grid")))
      FlorbAction.GridMenu -> pageAction(JSONObject().put("kind", "gridMenu"), launcherPageInFront(setOf("grid")))
      is FlorbAction.Folder -> {
        val entry = config.entry(action.paneId)
        if (entry == null || entry.pane.kind != "grid") toast(getString(R.string.action_no_grid, action.paneId))
        else pageAction(JSONObject().put("kind", "folder").put("itemId", action.itemId), entry)
      }
      // Not launcher actions: FlorbActionActivity runs them.
      FlorbAction.Notifications, FlorbAction.Lock, FlorbAction.Settings, FlorbAction.Editor, FlorbAction.ActionList, FlorbAction.LastApp, is FlorbAction.App, is FlorbAction.AddSite,
      is FlorbAction.Focus, FlorbAction.FocusOff, FlorbAction.NextFocus ->
        FlorbActionActivity.run(this, action)
    }
  }

  /** The bundled page in front when it is of one of [kinds], else Home. Null when Home is not a bundled page. */
  private fun launcherPageInFront(kinds: Set<String>): LauncherConfig.PaneEntry? =
    currentPane()?.takeIf { it.pane.kind in kinds } ?: config.paneAt(0, 0)?.takeIf { it.pane.kind in kinds }

  /** Shows [entry] and has its page run [action] (`Action` of web/launcher/src/actions.ts), also a page that still loads. */
  private fun pageAction(action: JSONObject, entry: LauncherConfig.PaneEntry?) {
    val bridge = entry?.let { views[it.id]?.bridge }
    if (entry == null || bridge == null) {
      toast(getString(R.string.action_no_launcher_page))
      return
    }
    showPage(entry.x, entry.y)
    bridge.sendWhenReady(BridgeMessages.event("action").put("action", action))
  }

  private fun emit(event: String) {
    (application as ReactApplication).reactHost?.currentReactContext?.emitDeviceEvent(event, Arguments.createMap())
  }

  override fun onResume() {
    super.onResume()
    AppPlatform.get(this).shown()
    Guard.run("resume") { resumed() }
  }

  private fun resumed() {
    miniClosedOnPause = false
    // After the first layout: a mini pane needs the window's size.
    pendingAction?.let { action -> pager?.post(Guard.runnable("action ${action::class.simpleName}") { runAction(action) }) }
    pendingAction = null
    LayoutStore.undo?.takeIf { it.fresh }?.let { undo ->
      LayoutStore.undo = null
      val bottom = (dots?.bottomInset ?: 0) + (dots?.overlayHeight() ?: 0) + (12 * resources.displayMetrics.density).toInt()
      undoBar?.show(undo, lightWallpaper, bottom) { if (!LayoutStore.takeBack(this, it)) toast(getString(R.string.sheet_undo_changed)) }
    }
    refreshTheme()
    applyHold()
    updateBars()
    refreshRecents()
    notificationsChanged()
    accessChanged()
    Focus.refresh(this)
  }

  override fun onStart() {
    super.onStart()
    Guard.run("start") {
      // Before the first frame: the rules pick the mode (README R82), and an access from Android's settings counts.
      FocusContext.refresh()
      sendFocus()
      // An automation action that waited for the launcher (README R83).
      FocusContext.runPending()
      val launcher = pager ?: return@run
      val view = config.paneAt(launcher.currentX, launcher.currentY)?.let { views[it.id] }
      cover.show(launcher.currentX to launcher.currentY, view?.let { pane -> { done -> pane.whenDrawn(done) } })
    }
  }

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    touchAt = event.x to event.y
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> fingerDown = true
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> fingerDown = false
    }
    val carrying = carry
    if (carrying != null) {
      when (event.actionMasked) {
        MotionEvent.ACTION_MOVE -> carrying.touch(Carry.Touch.MOVE, event.x, event.y)
        MotionEvent.ACTION_UP -> carrying.touch(Carry.Touch.UP, event.x, event.y)
        MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_DOWN -> carrying.cancel()
      }
      if (carrying.ended) carry = null
      // A new finger down after a lost lift starts a touch of its own.
      if (event.actionMasked != MotionEvent.ACTION_DOWN) return true
    }
    // A finger acts on the live panes, never on the copy.
    // A touch after a screen of the pane in the card did not start (for example a permission that Android grants at
    // once) ends the wait for it: an app that a widget opens next closes the card as usual.
    if (event.actionMasked == MotionEvent.ACTION_DOWN) {
      cover.hide()
      miniScreenOf = null
    }
    return super.dispatchTouchEvent(event)
  }

  // --- A drag of an app from the app list onto Home (README R87) --------------------------------------------------

  /** The drag that a page handed to Home, from `carryToHome` until the finger lifts. */
  private var carry: Carry? = null
  /** True from a finger down in the window until it lifts: a hand-over after the lift starts no drag. */
  private var fingerDown = false
  /** The newest finger point, in window pixels. */
  private var touchAt = 0f to 0f

  /**
   * Hands the touch of [source]'s page to Home's page: the views get ACTION_CANCEL (the press in the app list ends, the
   * pager does not swipe), a mini pane closes, the pager shows Home, and the finger goes to Home's page from now on.
   * Answers false when no drag starts.
   */
  private fun carryToHome(source: Pane, packageName: String): Boolean {
    val home = config.paneAt(0, 0)?.pane as? Pane
    val homeView = home?.let { views[it.id] }
    if (!fingerDown || carry != null || home == null || homeView?.bridge == null || home.kind != "grid" || !home.bundled || home.id == source.id) {
      return false
    }
    val now = SystemClock.uptimeMillis()
    val cancel = MotionEvent.obtain(now, now, MotionEvent.ACTION_CANCEL, touchAt.first, touchAt.second, 0)
    super.dispatchTouchEvent(cancel)
    cancel.recycle()
    mini?.close(animate = false)
    val density = resources.displayMetrics.density
    val carrying =
      Carry(home.id, packageName, { x, y ->
        val origin = IntArray(2)
        homeView.getLocationInWindow(origin)
        ((x - origin[0]) / density).toDouble() to ((y - origin[1]) / density).toDouble()
      }) { event -> views[home.id]?.bridge?.send(event) }
    carry = carrying
    showPage(0, 0)
    carrying.start(touchAt.first, touchAt.second)
    followSlide(carrying, homeView)
    return true
  }

  /** While the pager slides Home in, the finger's point on Home's page changes each frame, also when it rests. */
  private fun followSlide(carrying: Carry, homeView: View, frames: Int = 30) {
    if (frames == 0 || carrying.ended || carry !== carrying) return
    homeView.postOnAnimation {
      carrying.moved()
      followSlide(carrying, homeView, frames - 1)
    }
  }

  override fun onPause() {
    Guard.run("pause") {
      // Another screen covers the launcher: the mini pane closes, and the copy of R49 shows the launcher without it. A
      // screen that the pane in the card started keeps the card: it shows again on the return (README R72).
      val keep = mini?.paneId?.let { it == miniScreenOf } == true
      miniScreenOf = null
      miniClosedOnPause = mini?.paneId != null && !keep
      if (!keep) mini?.close(animate = false)
      pager?.let { cover.capture(it.currentX to it.currentY) }
      views.values.filter { it.picking }.forEach { it.stopPicker() }
      // A drag that an app switch or the screen turning off interrupts must not stay between two pages.
      pager?.settleNow()
      carry?.cancel()
      carry = null
      views.values.forEach { it.flushCookies() }
    }
    super.onPause()
  }

  override fun onStop() {
    super.onStop()
    Guard.run("stop") {
      swapBundleIfHidden()
      PaneShortcuts.publish(this, config)
    }
  }

  /**
   * A new signed bundle (README R39) takes over only while the launcher is not on screen, so no page changes in front
   * of the person: the bundled launcher panes load again from it.
   */
  fun swapBundleIfHidden() {
    // Safe mode shows the APK's pages only (README R80).
    if (SafeMode.active || lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED) || !LauncherBundles.takeSwap()) return
    views.values.filter { it.pane.bundled }.forEach { it.loadStart() }
  }

  override fun onDestroy() {
    stopFocus?.invoke()
    stopFocus = null
    views.values.forEach { it.destroy() }
    views.clear()
    background.shutdownNow()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) WallpaperManager.getInstance(this).removeOnColorsChangedListener(wallpaperColorsChanged)
    if (Notifications.onChange == ::notificationsChanged) Notifications.onChange = null
    pager = null
    if (instance?.get() === this) instance = null
    super.onDestroy()
  }

  companion object {
    /** Opens Search settings ([openSearchSettings]). */
    const val EXTRA_SEARCH_SETTINGS = "com.yardenzamir.florb.SEARCH_SETTINGS"
    private const val TAG = "Florb"
    private var instance: WeakReference<MainActivity>? = null
    /** A `florb://` address of [FlorbActionActivity] (README R60). */
    const val EXTRA_ACTION = "florbAction"
    /** Web search in the browser. The launcher makes the address; a page gives only the words. */
    private const val OPEN_SEARCHES = 20
    /** [whenSettled]: frames without a layout pass, and the most frames to wait. */
    private const val QUIET_FRAMES = 3
    private const val SETTLE_FRAMES = 30
    private const val CONTACTS_SHOWN = 8
    private const val SHORTCUTS_SHOWN = 500
    /** How long [watchSwitch] watches the frames of a page switch: the slide takes at most 380 ms. */
    private const val SWITCH_WATCH_MS = 1000L
    /** `ShortcutInfo.SHORTCUT_CATEGORY_CONVERSATION` (Android 11): a shortcut to a person's chat. */
    private const val CONVERSATION_CATEGORY = "android.shortcut.conversation"
    private const val PERMISSION_REQUEST = 41
    /** The longest wait for a portal's pane to draw before its grid hears `shown` (README R68). */
    private const val PORTAL_DRAW_MS = 500L
    /** WebP quality of portal pictures: they show only while a portal moves. */
    private const val PICTURE_QUALITY = 85
    /** The key `<permission>Asked` is true after the first dialog. */
    private const val PERMISSION_PREFS = "florb-permissions"

    /** The launcher on screen, for [FlorbModule]. */
    val current: MainActivity?
      get() = instance?.get()
  }
}
