package com.yardenzamir.florb

import android.app.WallpaperColors
import android.app.WallpaperManager
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.core.graphics.ColorUtils
import androidx.core.view.WindowCompat
import androidx.lifecycle.Lifecycle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.Arguments
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.facebook.react.interfaces.fabric.ReactSurface
import java.lang.ref.WeakReference

/**
 * The launcher. Its content is a native [LauncherPager] with the pages of the configuration: React Native surfaces
 * for app grids and the app drawer ("FlorbPage" in `index.js`), and [SitePageView]s for websites.
 */
class MainActivity : ReactActivity(), LauncherPager.Listener {

  private var pager: LauncherPager? = null
  private var config = LauncherConfig.FALLBACK
  private val surfaces = mutableMapOf<String, ReactSurface>()
  private val sites = mutableMapOf<String, SitePageView>()

  /** Away from Home, Back goes back in a site, then to Home. On Home, React Native handles Back. */
  private val backToHome =
    object : OnBackPressedCallback(false) {
      override fun handleOnBackPressed() {
        val current = pager ?: return
        val entry = config.pageAt(current.currentX, current.currentY)
        val site = entry?.let { sites[it.id] }
        if (site != null && site.picking) {
          site.stopPicker()
          return
        }
        if (site == null || !site.goBack()) current.showPage(0, 0, animate = true)
      }
    }

  override fun getMainComponentName(): String = "FlorbRoot"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    instance = WeakReference(this)
    // Added after React Native's own callback, so it runs first while it is enabled.
    onBackPressedDispatcher.addCallback(this, backToHome)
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
    val root =
      FrameLayout(this).apply {
        addView(view, FrameLayout.LayoutParams(0, 0))
        addView(launcher, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
      }
    super.setContentView(root)
    applyConfig(
      try {
        LauncherConfig.load(this)
      } catch (_: IllegalArgumentException) {
        LauncherConfig.FALLBACK
      }
    )
  }

  /** Shows exactly the pages of [newConfig]. Pages that stay keep their state, for example a site's session. */
  fun applyConfig(newConfig: LauncherConfig) {
    val launcher = pager ?: return
    config = newConfig
    val ids = newConfig.pages.map { it.id }.toSet()
    for ((id, surface) in surfaces.toMap()) {
      val kind = newConfig.pages.firstOrNull { it.id == id }?.kind
      if (id !in ids || kind == LauncherConfig.PageEntry.Kind.SITE) {
        surface.stop()
        surfaces.remove(id)
      }
    }
    for ((id, site) in sites.toMap()) {
      if (newConfig.pages.firstOrNull { it.id == id }?.kind != LauncherConfig.PageEntry.Kind.SITE) {
        site.destroy()
        sites.remove(id)
      }
    }
    val views =
      newConfig.pages.map { entry ->
        val view =
          when (entry.kind) {
            LauncherConfig.PageEntry.Kind.SITE -> {
              val sitePage = requireNotNull(entry.site)
              val site = sites[entry.id]?.also { it.update(sitePage) } ?: SitePageView(this, sitePage, ::onThemeColor, ::onAllowHost, ::onHideElement, ::onPickerDone)
              sites[entry.id] = site
              site.setRefreshEnabled(newConfig.pageAt(entry.x, entry.y + 1) == null)
              site
            }
            LauncherConfig.PageEntry.Kind.GRID,
            LauncherConfig.PageEntry.Kind.DRAWER -> surfaceView(entry.id)
          }
        Triple(view, entry.x, entry.y)
      }
    launcher.setPages(views)
    onPageShown(launcher.currentX, launcher.currentY)
  }

  private fun surfaceView(pageId: String): View {
    val surface =
      surfaces.getOrPut(pageId) {
        val host = requireNotNull((application as ReactApplication).reactHost) { "React Native is not ready" }
        host.createSurface(this, "FlorbPage", Bundle().apply { putString("pageId", pageId) }).also { it.start() }
      }
    return requireNotNull(surface.view) { "The React Native surface of page $pageId has no view" }
  }

  fun showPage(x: Int, y: Int) {
    pager?.showPage(x, y, animate = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
  }

  fun holdPager(hold: Boolean) {
    pager?.hold = hold
  }

  override fun onPageChanged(x: Int, y: Int) {
    onPageShown(x, y)
    emit("florbPageChanged", Arguments.createMap().apply {
      putInt("x", x)
      putInt("y", y)
    })
  }

  private fun onPageShown(x: Int, y: Int) {
    backToHome.isEnabled = x != 0 || y != 0
    updateBars()
  }

  override fun onSwipeDownWithoutPage(x: Int, y: Int): Boolean {
    val entry = config.pageAt(x, y) ?: return false
    // A site page uses the pull for refreshing; app pages open the notifications.
    if (entry.kind == LauncherConfig.PageEntry.Kind.SITE || !config.swipeDownNotifications) return false
    expandNotifications(this)
    return true
  }

  /** Adds [host] to the app hosts of [site] in the stored configuration, tells JavaScript, and loads the site again. */
  private fun onAllowHost(site: SitePageView, host: String) {
    addToSiteList(site, "appHosts", host)
    site.loadStart()
  }

  /** Adds [selector] to the hidden elements of [site]; the site hides it at once. */
  private fun onHideElement(site: SitePageView, selector: String) {
    addToSiteList(site, "hiddenElements", selector)
  }

  /** Adds [value] to the list [field] of the site's page in the stored configuration, and tells JavaScript. */
  private fun addToSiteList(site: SitePageView, field: String, value: String) {
    val json = LauncherConfig.readJson(this)
    if (json.isEmpty()) return
    val root = org.json.JSONObject(json)
    val pages = root.getJSONArray("pages")
    for (index in 0 until pages.length()) {
      val page = pages.getJSONObject(index)
      if (page.getString("id") != site.page.id) continue
      val list = page.optJSONArray(field) ?: org.json.JSONArray().also { page.put(field, it) }
      if ((0 until list.length()).none { list.getString(it) == value }) list.put(value)
    }
    val updated = root.toString()
    LauncherConfig.writeJson(this, updated)
    applyConfig(LauncherConfig.parse(updated))
    emit("florbConfigChanged", null)
  }

  /** Shows a site page in picker mode. The pager holds still until the person taps Done. */
  fun pickElements(pageId: String) {
    val entry = config.pages.firstOrNull { it.id == pageId } ?: return
    val site = sites[pageId] ?: return
    pager?.showPage(entry.x, entry.y, animate = false)
    pager?.hold = true
    site.startPicker()
  }

  private fun onPickerDone(site: SitePageView) {
    pager?.hold = false
  }

  private fun onThemeColor(site: SitePageView, color: Int) {
    val launcher = pager ?: return
    if (config.pageAt(launcher.currentX, launcher.currentY)?.id == site.page.id) updateBars()
  }

  /** Dark bar icons on light pages, light icons on dark ones. App pages follow the wallpaper. */
  private fun updateBars() {
    val launcher = pager ?: return
    val entry = config.pageAt(launcher.currentX, launcher.currentY)
    val light =
      when (entry?.kind) {
        LauncherConfig.PageEntry.Kind.SITE -> {
          val color = sites[entry.id]?.themeColor ?: Color.WHITE
          ColorUtils.calculateLuminance(color) > 0.5
        }
        else -> wallpaperIsLight()
      }
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = light
      isAppearanceLightNavigationBars = light
    }
  }

  private fun wallpaperIsLight(): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return false
    val colors = WallpaperManager.getInstance(this).getWallpaperColors(WallpaperManager.FLAG_SYSTEM) ?: return false
    return colors.colorHints and WallpaperColors.HINT_SUPPORTS_DARK_TEXT != 0
  }

  /** The Home button opens the launcher again: show Home, and tell JavaScript so it closes menus and folders. */
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    if (intent.hasCategory(Intent.CATEGORY_HOME)) {
      // Slide only while the launcher is on screen; coming back from another app shows Home at once.
      showPage(0, 0)
      emit("florbHomePressed", null)
    }
  }

  private fun emit(event: String, params: com.facebook.react.bridge.WritableMap?) {
    (application as ReactApplication).reactHost?.currentReactContext?.emitDeviceEvent(event, params)
  }

  override fun onResume() {
    super.onResume()
    updateBars()
  }

  override fun onPause() {
    sites.values.filter { it.picking }.forEach { it.stopPicker() }
    // A drag that an app switch or the screen turning off interrupts must not stay between two pages.
    pager?.settleNow()
    sites.values.forEach { it.flushCookies() }
    super.onPause()
  }

  override fun onDestroy() {
    surfaces.values.forEach { it.stop() }
    surfaces.clear()
    sites.values.forEach { it.destroy() }
    sites.clear()
    pager = null
    if (instance?.get() === this) instance = null
    super.onDestroy()
  }

  companion object {
    private var instance: WeakReference<MainActivity>? = null

    /** The launcher on screen, for [FlorbModule]. */
    val current: MainActivity?
      get() = instance?.get()
  }
}
