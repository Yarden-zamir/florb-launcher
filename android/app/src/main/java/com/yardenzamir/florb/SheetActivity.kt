package com.yardenzamir.florb

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import androidx.core.view.WindowCompat
import com.yardenzamir.florb.BridgeMessages.Refused
import com.yardenzamir.florb.BridgeMessages.Request
import org.json.JSONArray
import org.json.JSONObject

/**
 * A bundled page as a sheet over the current screen (`/launcher/sheet.html`): the add sheet (README R61), the Florb
 * actions list (Settings > Florb actions) and the picker of Android's "create shortcut" flow (README R60).
 *
 * The page gets the launcher bridge like a bundled pane, but this activity answers only the requests of the sheet
 * ([BridgeMessages.sheetOnly]) and a few harmless ones; it refuses every other request.
 */
class SheetActivity : AppCompatActivity(), LauncherHost {
  enum class Mode(val json: String) {
    ADD_SITE("add"),
    ACTIONS("actions"),
    SHORTCUT("shortcut");

    companion object {
      fun of(json: String?): Mode? = entries.firstOrNull { it.json == json }
    }
  }

  private lateinit var mode: Mode
  private var page: PaneView? = null
  private var probe: SiteProbe? = null
  private var layerOpen = false
  private var saidHello = false

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    WindowCompat.setDecorFitsSystemWindows(window, false)
    // Through the exported alias of "create shortcut", only the picker: other apps cannot pick a mode or an address.
    val viaAlias = intent.component?.className == CREATE_SHORTCUT_ALIAS || intent.action == Intent.ACTION_CREATE_SHORTCUT
    mode = if (viaAlias) Mode.SHORTCUT else Mode.of(intent.getStringExtra(EXTRA_MODE)) ?: Mode.ADD_SITE
    val url = intent.getStringExtra(EXTRA_URL)?.takeIf { !viaAlias && mode == Mode.ADD_SITE && BridgeMessages.isHttpsAddress(it) }
    val address = "${Pane.LAUNCHER_ORIGIN}/launcher/sheet.html#mode=${mode.json}" + (url?.let { "&url=" + Uri.encode(it) } ?: "")
    val pane = Pane(PANE_ID, getString(R.string.app_name), address, setOf(Pane.LAUNCHER_HOST), emptySet(), launcher = true)
    val root = FrameLayout(this)
    val view = PaneView(this, pane, this, { _, _ -> }, { _, _ -> }, { _, _ -> }, {}, { finish() })
    page = view
    root.addView(view, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
    if (mode == Mode.ADD_SITE) {
      val site = SiteProbe(this) { preview -> page?.bridge?.sendWhenReady(BridgeMessages.event("sitePreview").put("preview", preview.put("existing", existing(preview)))) }
      probe = site
      // Under the page until the page names a frame for it (previewFrame). It loads while the sheet slides in.
      site.view.visibility = View.INVISIBLE
      site.view.pivotX = 0f
      site.view.pivotY = 0f
      root.addView(site.view, FrameLayout.LayoutParams(resources.displayMetrics.widthPixels, resources.displayMetrics.heightPixels))
      url?.let(site::load)
    }
    setContentView(root)
    onBackPressedDispatcher.addCallback(
      this,
      object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          // The page closes its layer, or slides the sheet out and sends closeSheet.
          if (saidHello) page?.bridge?.send(BridgeMessages.event("back")) else finishSheet()
        }
      },
    )
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    // Android lets an app read the clipboard only while it has focus: an https address there fills the empty field.
    if (!hasFocus || mode != Mode.ADD_SITE) return
    val clip = (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).primaryClip
    val text = clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.toString()?.trim() ?: return
    if (BridgeMessages.isHttpsAddress(text)) page?.bridge?.sendWhenReady(BridgeMessages.event("clipboardUrl").put("url", text))
  }

  override fun onDestroy() {
    probe?.destroy()
    page?.destroy()
    super.onDestroy()
  }

  private fun finishSheet() {
    finish()
    @Suppress("DEPRECATION") overridePendingTransition(0, 0)
  }

  /** Website panes of the layout on the host of the preview, so the sheet offers to go there instead. */
  private fun existing(preview: JSONObject): JSONArray {
    val hosts = listOfNotNull(preview.opt("url") as? String, preview.opt("finalUrl") as? String).mapNotNull { Pane.httpsHost(it)?.removePrefix("www.") }.toSet()
    val config = LauncherConfig.load(this)
    return JSONArray(
      config.allPanes.filterIsInstance<Pane>().filter { !it.launcher && it.widget == null && Pane.httpsHost(it.url)?.removePrefix("www.") in hosts }.map { pane ->
        JSONObject().put("id", pane.id).put("label", pane.label).put("onMap", config.entry(pane.id) != null)
      }
    )
  }

  // --- LauncherHost -------------------------------------------------------------------------------------------------

  override fun stateFor(pane: Pane): JSONObject {
    val config = LauncherConfig.load(this)
    return JSONObject()
      .put("protocol", BridgeMessages.PROTOCOL)
      .put("paneId", pane.id)
      .put("panes", JSONArray(config.panes.map { paneRef(it.pane).put("x", it.x).put("y", it.y) }))
      .put("offMap", JSONArray(config.offMap.map(::paneRef)))
      .put("apps", LauncherAppList.apps)
      .put("data", config.appData[Pane.LAUNCHER_ORIGIN] ?: JSONObject())
      .put("insets", page?.insets ?: JSONObject().put("top", 0).put("bottom", 0).put("left", 0).put("right", 0).put("ime", 0).put("dots", 0))
      .put("visible", true)
      .put("theme", WallpaperTheme.read(this))
      .put("recents", RecentApps.NO_ACCESS)
      .put("notifications", Notifications.state(this))
      .put("access", JSONObject().put("contacts", false).put("calendar", false))
      .put("focus", Focus.state(this).pageJson(System.currentTimeMillis()))
  }

  private fun paneRef(other: MapPane): JSONObject =
    JSONObject().put("id", other.id).put("label", other.label).put("sameOrigin", (other as? Pane)?.bundled == true).put("kind", other.kind)

  override fun widgetTile(paneId: String, itemId: String): Widget? = null

  override fun glanceLine(pane: Pane, text: String) = Unit

  override fun handle(pane: Pane, request: Request): Any {
    when (request) {
      is Request.Hello -> {
        saidHello = true
        return stateFor(pane)
      }
      is Request.BackLayer -> layerOpen = request.open
      is Request.Haptic -> window.decorView.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK)
      is Request.ShowKeyboard -> page?.showKeyboard()
      is Request.PreviewSite -> {
        if (mode != Mode.ADD_SITE) throw Refused(request.id, "Only the add sheet previews a site")
        probe?.load(request.url)
      }
      is Request.PreviewFrame -> placePreview(request.bounds)
      is Request.AddSite -> {
        if (mode != Mode.ADD_SITE) throw Refused(request.id, "Only the add sheet adds a site")
        addSite(request)
      }
      is Request.CopyText -> (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("Florb action", request.text))
      is Request.RunFlorbAction -> {
        val action =
          try {
            FlorbActions.parse(request.uri)
          } catch (error: FlorbActions.Refused) {
            throw Refused(request.id, error.message ?: "Refused")
          }
        finishSheet()
        FlorbActionActivity.run(applicationContext, action)
      }
      is Request.ShortcutDone -> {
        if (mode != Mode.SHORTCUT) throw Refused(request.id, "Only the shortcut picker makes a shortcut")
        setResult(RESULT_OK, shortcutResult(request))
        finishSheet()
      }
      is Request.CloseSheet -> finishSheet()
      else -> throw Refused(request.id, "The sheet does not do ${request::class.simpleName}")
    }
    return JSONObject.NULL
  }

  /** The live preview over the page's frame: a phone-wide WebView, scaled down to the frame, so the site keeps its layout. */
  private fun placePreview(bounds: BridgeMessages.Bounds) {
    val view = probe?.view ?: return
    if (bounds.width < 1 || bounds.height < 1) {
      view.visibility = View.INVISIBLE
      return
    }
    val density = resources.displayMetrics.density
    val origin = IntArray(2).also { page?.getLocationInWindow(it) }
    val scale = (bounds.width * density / view.width.coerceAtLeast(1)).toFloat()
    view.layoutParams = (view.layoutParams as FrameLayout.LayoutParams).apply { height = ((bounds.height * density) / scale).toInt() }
    view.scaleX = scale
    view.scaleY = scale
    view.translationX = origin[0] + (bounds.x * density).toFloat()
    view.translationY = origin[1] + (bounds.y * density).toFloat()
    if (view.visibility != View.VISIBLE) {
      view.alpha = 0f
      view.visibility = View.VISIBLE
      view.animate().alpha(1f).setDuration(150).start()
    }
  }

  /** One change of the layout: the new pane, the new tile or gesture. Then the launcher opens it, with Undo. */
  private fun addSite(request: Request.AddSite) {
    val site = request.site
    val config = LauncherConfig.load(this)
    val pane = site.pane
    if (pane != null) {
      val id = pane.getString("id")
      if (config.pane(id) != null) throw Refused(request.id, "The layout has a pane $id already")
      val at = pane.optJSONObject("at")
      if (at != null && config.paneAt(at.getInt("x"), at.getInt("y")) != null) throw Refused(request.id, "That map cell has a pane already")
    }
    for (key in site.writes.keys) {
      if (key.startsWith("pane:") && config.entry(key.removePrefix("pane:"))?.pane?.kind != "grid") throw Refused(request.id, "$key is not an app grid on the map")
    }
    val stored =
      try {
        LayoutStore.change(this, getString(R.string.sheet_added, site.label)) { root ->
          pane?.let { root.getJSONArray("panes").put(JSONObject(it.toString())) }
          val all = root.getJSONObject("appData")
          var data = all.optJSONObject(Pane.LAUNCHER_ORIGIN)
          for ((key, value) in site.writes) data = BridgeMessages.applyWrite(data, Request.SetData(request.id, key, value), all.length())
          data?.let { all.put(Pane.LAUNCHER_ORIGIN, it) }
        }
      } catch (error: IllegalArgumentException) {
        throw Refused(request.id, "The layout did not take it: ${error.message}")
      }
    val id = pane?.getString("id")
    val open =
      when (val how = site.open) {
        // The grid that got the new tile, when it is on the map.
        BridgeMessages.SiteOpen.Home ->
          site.writes.keys.firstNotNullOfOrNull { key -> stored.entry(key.removePrefix("pane:"))?.takeIf { key.startsWith("pane:") } }?.let { FlorbAction.Pane(it.x, it.y) } ?: FlorbAction.Home
        BridgeMessages.SiteOpen.Pane -> stored.entry(checkNotNull(id))?.let { FlorbAction.Pane(it.x, it.y) } ?: FlorbAction.Home
        is BridgeMessages.SiteOpen.Mini -> FlorbAction.MiniPane(checkNotNull(id), how.size)
      }
    finishSheet()
    FlorbActionActivity.run(applicationContext, open)
  }

  /** The shortcut of a picked action: Florb's icon, the action's name, and its florb:// address. */
  private fun shortcutResult(request: Request.ShortcutDone): Intent {
    val action =
      try {
        FlorbActions.parse(request.uri)
      } catch (error: FlorbActions.Refused) {
        throw Refused(request.id, error.message ?: "Refused")
      }
    val target = Intent(Intent.ACTION_VIEW, Uri.parse(action.uri)).setClass(this, FlorbActionActivity::class.java)
    val info =
      ShortcutInfoCompat.Builder(this, "action:${action.uri.hashCode()}")
        .setShortLabel(request.label)
        .setIcon(IconCompat.createWithResource(this, R.mipmap.ic_launcher))
        .setIntent(target)
        .build()
    return ShortcutManagerCompat.createShortcutResultIntent(this, info)
  }

  companion object {
    private const val EXTRA_MODE = "mode"
    private const val EXTRA_URL = "url"
    private const val PANE_ID = "florb-sheet"
    private const val CREATE_SHORTCUT_ALIAS = "com.yardenzamir.florb.CreateShortcut"

    /** A new sheet in its own task. A sheet that still shows goes away, so the new one never brings an old one back. */
    fun intent(context: Context, mode: Mode, url: String? = null): Intent =
      Intent(context, SheetActivity::class.java)
        .putExtra(EXTRA_MODE, mode.json)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        .also { if (url != null) it.putExtra(EXTRA_URL, url) }
  }
}
