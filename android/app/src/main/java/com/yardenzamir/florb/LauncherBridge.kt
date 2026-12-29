package com.yardenzamir.florb

import android.annotation.SuppressLint
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.Trace
import android.util.Log
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.ScriptHandler
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener
import java.util.concurrent.Executors

/**
 * The launcher bridge of one launcher pane: the page side is web/launcher/src/protocol.ts and bridge.ts.
 *
 * - Only the pane's own origin gets it, and only in the main frame: `addWebMessageListener` with that origin as the
 *   one allowed origin rule, and a check of the origin and the frame on every message. A frame of another site in
 *   the page gets nothing. There is no `addJavascriptInterface` for this bridge.
 * - Every message goes through [BridgeMessages.parse] first: known types, field types, sizes and package names.
 * - The bridge never runs code that a page sends and never opens an address that a page names.
 * - The first state reaches the page before its own scripts run, in document-start scripts ([refreshInit], [StartScripts]).
 */
class LauncherBridge(private val webView: WebView, private val pane: Pane, private val host: LauncherHost) {

  private var reply: JavaScriptReplyProxy? = null
  /** An event for a page that did not say hello yet ([sendWhenReady]). */
  private var waiting: JSONObject? = null
  @SuppressLint("RequiresFeature")
  private val initScript = ReplacedScript({ script -> WebViewCompat.addDocumentStartJavaScript(webView, script, setOf(pane.origin)) }, ScriptHandler::remove)
  /** `visible` of the next load, in its own small script: a page change never builds the whole state again. */
  @SuppressLint("RequiresFeature")
  private val visibleScript = ReplacedScript({ script -> WebViewCompat.addDocumentStartJavaScript(webView, script, setOf(pane.origin)) }, ScriptHandler::remove)
  private val rounds = InitRounds()
  private var visible: Boolean? = null
  private var destroyed = false
  private val rebuild = Guard.runnable("init script of pane ${pane.id}") { refreshInitLater() }

  init {
    check(pane.launcher) { "Pane '${pane.id}' is not a launcher" }
    check(supported()) { "This Android System WebView is too old for launcher panes. Update it in the Play Store." }
  }

  /** Adds the listener and the first state. Call it before the first load. */
  @SuppressLint("RequiresFeature")
  fun attach() {
    WebViewCompat.addWebMessageListener(webView, NAME, setOf(pane.origin)) { _, message, sourceOrigin, isMainFrame, replyProxy ->
      onMessage(message, sourceOrigin, isMainFrame, replyProxy)
    }
    refreshInit()
  }

  /**
   * The state changed. A page that runs hears it in an event; the init script gets the new state for the next load of
   * the page [INIT_DELAY_MS] after the first change, so a burst of changes builds it once, and the JSON text is made off
   * the UI thread ([refreshInitLater]).
   * A load in the meantime builds it at once ([refreshInit]); a page that loads with an older state gets the newest one
   * in the reply to its hello.
   */
  fun stateChanged() {
    if (!destroyed && rounds.changed()) mainThread.postDelayed(rebuild, INIT_DELAY_MS)
  }

  /** Builds the init script now, when it is older than the state. Call it right before a load of the page. */
  fun refreshInit() {
    if (destroyed || !rounds.needsBuild()) return
    mainThread.removeCallbacks(rebuild)
    val round = rounds.begin()
    applyInit(round, initScriptFor(buildState()))
  }

  /** Like [refreshInit], with the JSON text made on [initBuilds]. */
  private fun refreshInitLater() {
    if (destroyed || !rounds.dirty) return
    val round = rounds.begin()
    val state = buildState()
    initBuilds.execute(
      Guard.runnable("init script of pane ${pane.id}") {
        val script = initScriptFor(state)
        mainThread.post(Guard.runnable("init script of pane ${pane.id}") { applyInit(round, script) })
      }
    )
  }

  /** The state on the UI thread. Its parts are never changed in place, so another thread can write it as text. */
  private fun buildState(): JSONObject {
    Trace.beginSection("Florb init state")
    val start = SystemClock.uptimeMillis()
    try {
      return host.stateFor(pane)
    } finally {
      Diagnostics.noteWork("start state of pane ${pane.id}", SystemClock.uptimeMillis() - start)
      Trace.endSection()
    }
  }

  private fun applyInit(round: Int, script: String) {
    if (!destroyed && rounds.lands(round)) initScript.replace(script)
  }

  /**
   * The pane shows or hides: the page hears `visible`, and its next load starts with it. Only [visibleScript] changes:
   * it runs before or after the init script, and either order gives the newest `visible` ([StartScripts]).
   */
  fun setVisible(next: Boolean) {
    if (next == visible || destroyed) return
    visible = next
    send(BridgeMessages.event("visible").put("visible", next))
    visibleScript.replace(StartScripts.visible(next))
  }

  /** The WebView goes: nothing more reaches it. */
  fun destroy() {
    destroyed = true
    mainThread.removeCallbacks(rebuild)
  }

  /** Sends an event to the page. Before the page said hello, it has nothing to send it to: its hello gets the state. */
  @SuppressLint("RequiresFeature")
  fun send(event: JSONObject) {
    reply?.postMessage(event.toString())
  }

  /** Like [send], but a page that did not say hello yet gets it right after its hello. The newest event wins. */
  @SuppressLint("RequiresFeature")
  fun sendWhenReady(event: JSONObject) {
    val proxy = reply
    if (proxy == null) waiting = event else proxy.postMessage(event.toString())
  }

  /** The page started again (a new load): it says hello again. */
  fun forgetPage() {
    reply = null
  }

  @SuppressLint("RequiresFeature")
  private fun onMessage(message: WebMessageCompat, sourceOrigin: Uri, isMainFrame: Boolean, replyProxy: JavaScriptReplyProxy) {
    val origin = Pane.httpsOrigin(sourceOrigin.toString())
    if (!isMainFrame || origin != pane.origin) {
      Log.w(TAG, "Refused a message from ${sourceOrigin.host} (main frame: $isMainFrame) in pane ${pane.id}")
      return
    }
    val text = message.data
    if (message.type != WebMessageCompat.TYPE_STRING || text == null) {
      Log.w(TAG, "Refused a message that is not text in pane ${pane.id}")
      return
    }
    val request =
      try {
        BridgeMessages.parse(text)
      } catch (error: BridgeMessages.Refused) {
        if (error.id != null) replyProxy.postMessage(BridgeMessages.failure(error.id, error.message ?: "Refused").toString())
        else Log.w(TAG, "Refused a message without an id in pane ${pane.id}: ${error.message}")
        return
      }
    if (request is BridgeMessages.Request.Hello) reply = replyProxy
    if (BridgeMessages.readsOffMainThread(request)) {
      // A read of the phone's data can take a second (a contacts query per shortcut): the UI thread must keep drawing.
      (if (BridgeMessages.waitsForNetwork(request)) networkReads else phoneReads).execute(
        Guard.runnable("${request::class.simpleName} of pane ${pane.id}") {
          val answer = answer(request)
          mainThread.post(Guard.runnable("reply to ${request::class.simpleName} of pane ${pane.id}") { replyProxy.postMessage(answer.toString()) })
        }
      )
      return
    }
    val start = SystemClock.uptimeMillis()
    val layout = LayoutStore.owner(webView.context)
    val generation = layout.generation
    val answer = answer(request)
    Diagnostics.noteWork("${request::class.simpleName} of pane ${pane.id}", SystemClock.uptimeMillis() - start)
    val written = layout.generation
    if (written != generation) {
      // The page hears that its change is stored once the change is on the disk (README R88).
      layoutFlushes.execute(
        Guard.runnable("flush of ${request::class.simpleName} of pane ${pane.id}") {
          val stored = BridgeMessages.answer(request, { layout.flush(written) }) { error -> Log.w(TAG, "The layout is not on the disk", error) }
          val reply = if (stored.getBoolean("ok")) answer else stored
          mainThread.post(Guard.runnable("reply to ${request::class.simpleName} of pane ${pane.id}") { replyProxy.postMessage(reply.toString()) })
        }
      )
      return
    }
    replyProxy.postMessage(answer.toString())
    if (request is BridgeMessages.Request.Hello) {
      waiting?.let { replyProxy.postMessage(it.toString()) }
      waiting = null
    }
  }

  private fun answer(request: BridgeMessages.Request): JSONObject =
    BridgeMessages.answer(request, { host.handle(pane, request) }) { error ->
      Log.e(TAG, "A ${request::class.simpleName} request of pane ${pane.id} failed", error)
      Diagnostics.record(Diagnostics.Tag.BRIDGE, "${request::class.simpleName} of pane ${pane.id} failed: ${error.javaClass.name}")
    }

  companion object {
    private const val TAG = "FlorbBridge"
    /** One thread for the reads of [BridgeMessages.readsOffMainThread] of all panes: the answers keep their order. */
    private val phoneReads = Executors.newSingleThreadExecutor()
    /** One thread for the requests of [BridgeMessages.waitsForNetwork] (the weather). */
    private val networkReads = Executors.newSingleThreadExecutor()
    private val mainThread = Handler(Looper.getMainLooper())
    /** Waits for the disk after a write of the layout. One thread: the answers keep their order. */
    private val layoutFlushes = Executors.newSingleThreadExecutor()
    /** Writes the init state of all panes as text, off the UI thread. One thread keeps the builds in order. */
    private val initBuilds = Executors.newSingleThreadExecutor()
    /** Changes within this time (writes of a drag, a burst of notifications) build the init script once. */
    const val INIT_DELAY_MS = 500L

    private fun initScriptFor(state: JSONObject): String {
      Trace.beginSection("Florb init script")
      try {
        return StartScripts.init(state.toString())
      } finally {
        Trace.endSection()
      }
    }
    /** The name of the injected object: `window.florb`. */
    private const val NAME = "florb"

    fun supported(): Boolean =
      WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) &&
        WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
  }
}

/**
 * The builds of the init script of one pane ([LauncherBridge]): a build that a newer one passed never lands. No Android
 * types, so JVM tests cover it (StartScriptsTest.kt).
 */
class InitRounds {
  /** The init script is older than the state. */
  var dirty = true
    private set
  private var round = 0
  private var landed = 0

  /** The state changed. True when the change needs a new build; false when one waits already. */
  fun changed(): Boolean {
    if (dirty) return false
    dirty = true
    return true
  }

  /** True when a load needs a build first: the state changed, or the newest build did not land yet. */
  fun needsBuild(): Boolean = dirty || landed != round

  /** A build of the state as it is now starts. Returns its round. */
  fun begin(): Int {
    dirty = false
    return ++round
  }

  /** The build [round] is done. True when its script must go in: no newer build started. */
  fun lands(round: Int): Boolean {
    if (round != this.round) return false
    landed = round
    return true
  }
}

/**
 * The document-start scripts of a launcher pane. The init script holds the whole state; the visible script holds only
 * `visible`, so a page change changes one small script. Chromium runs the scripts in the order of their adds, and a
 * replace adds the new script last, so each script also patches what the other one wrote: any order ends with the
 * newest `visible`.
 */
object StartScripts {
  fun init(stateJson: String): String =
    "window.__florbInit=JSON.parse(${JSONObject.quote(stateJson)});" +
      "if(typeof window.__florbVisible===\"boolean\")window.__florbInit.visible=window.__florbVisible;"

  fun visible(visible: Boolean): String = "window.__florbVisible=$visible;if(window.__florbInit)window.__florbInit.visible=$visible;"
}

/**
 * One document-start script that a newer one replaces. The new script goes in before the old one goes out, so a page
 * that starts between the two calls still gets a script. While both are there, the newer one runs last and wins.
 *
 * Chromium sends script changes and navigation commits on different channels. With the remove first, a page that
 * committed between the remove and the add got `window.florb` but no `__florbInit` ("half a bridge").
 */
class ReplacedScript<H : Any>(private val add: (String) -> H, private val remove: (H) -> Unit) {
  private var current: H? = null

  fun replace(script: String) {
    val next = add(script)
    current?.let(remove)
    current = next
  }
}

/** What a launcher pane asks of the launcher. MainActivity implements it. */
interface LauncherHost {
  /** The whole `LauncherState` of protocol.ts for this pane. */
  fun stateFor(pane: Pane): JSONObject

  /**
   * Does what the request asks. Returns the reply value; throws [BridgeMessages.Refused] with a reason. Called on the
   * UI thread, except for [BridgeMessages.readsOffMainThread] requests.
   */
  fun handle(pane: Pane, request: BridgeMessages.Request): Any

  /** The widget of the tile [itemId] on the grid pane [paneId] (README R38), or null. Called on a WebView network thread. */
  fun widgetTile(paneId: String, itemId: String): Widget?

  /** The page of [pane] set its status line for the At a Glance tile (README R74); empty removes it. Called on the UI thread. */
  fun glanceLine(pane: Pane, text: String)
}

/** The messages of the bridge and their checks. No Android types, so JVM tests cover it (LauncherBridgeTest.kt). */
object BridgeMessages {
  const val PROTOCOL = 1
  /** The most boxes of `covers` in one `portals` report: the tiles of a grid or a canvas over its portals. */
  const val COVERS_LIMIT = 400
  /** Characters of one message. A write of the largest allowed data fits. */
  const val MESSAGE_LIMIT = 256 * 1024
  const val KEY_LIMIT = 100
  const val KEYS_LIMIT = 200
  /** Characters of all data of one origin as JSON. The same as `DATA_LIMITS.write` in protocol.ts. */
  const val DATA_WRITE_LIMIT = 200_000
  const val ORIGINS_LIMIT = 20
  const val SHORTCUT_ID_LIMIT = 500
  /** Characters of a notification key (`StatusBarNotification.key`: user, package, id, tag, uid). */
  const val NOTIFICATION_KEY_LIMIT = 1000
  /** Map positions that a page can name. The same as `MAP_LIMIT` in web/launcher/src/actions.ts. */
  const val MAP_LIMIT = 1000
  /** The size of a mini pane in dp, on each axis. The same as `MINI_PANE_SIZE` in protocol.ts. */
  val MINI_PANE_SIZE = 120..1200
  /** Search limits. The same values as `SEARCH_MESSAGE_LIMITS` in protocol.ts. */
  const val QUERY_LIMIT = 500
  const val PROVIDER_NAME_LIMIT = 40
  const val PROVIDER_ITEMS = 8
  const val ITEM_ID_LIMIT = 200
  const val ITEM_TITLE_LIMIT = 100
  const val ITEM_SUBTITLE_LIMIT = 200
  const val CONTACT_KEY_LIMIT = 1000
  /** A detail of a contact: its label (a type label or an app's MIME type) and its place among the same kind and label. */
  const val DETAIL_LABEL_LIMIT = 200
  const val DETAIL_INDEX_LIMIT = 99
  /** Characters of a pane id (`PaneSpec.id` in src/config.ts). */
  const val PANE_ID_LIMIT = 100
  /** Characters of a grid item id that a page names (`openLinkTile`). */
  const val ITEM_KEY_LIMIT = 200
  /** Characters of an https address. The same as `ADDRESS_LIMIT` in protocol.ts. */
  const val ADDRESS_LIMIT = 2000
  /** Portals of one grid, and the largest corner in CSS pixels. The same as `PORTAL_LIMITS` in protocol.ts. */
  const val PORTALS_LIMIT = 40
  const val PORTAL_RADIUS_LIMIT = 200.0
  /** Characters of the JSON of a pane that a page adds (`addPane`). A widget pane holds at most 50 000 of HTML. */
  const val PANE_JSON_LIMIT = 60_000
  private const val PACKAGE_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_."

  val HAPTICS = setOf("pick", "drop", "tick")

  class Refused(val id: Int?, message: String) : Exception(message)

  data class Bounds(val x: Double, val y: Double, val width: Double, val height: Double)

  /** `PortalBox` of protocol.ts: a portal tile of the sender's grid in CSS pixels (README R68). */
  data class PortalBox(val itemId: String, val paneId: String, val x: Double, val y: Double, val width: Double, val height: Double, val radius: Double, val live: Boolean)

  /** `ProviderItem` of protocol.ts. [icon] and [url] are https addresses ([isHttpsAddress]). */
  data class ProviderItem(val id: String, val title: String, val subtitle: String?, val icon: String? = null, val url: String? = null) {
    fun toJson(): JSONObject =
      JSONObject().put("id", id).put("title", title).also { json ->
        if (subtitle != null) json.put("subtitle", subtitle)
        if (icon != null) json.put("icon", icon)
        if (url != null) json.put("url", url)
      }
  }

  sealed interface Request {
    val id: Int

    data class Hello(override val id: Int) : Request
    data class Launch(override val id: Int, val packageName: String, val bounds: Bounds?) : Request
    data class Shortcuts(override val id: Int, val packageName: String) : Request
    data class StartShortcut(override val id: Int, val packageName: String, val shortcutId: String) : Request
    data class AppInfo(override val id: Int, val packageName: String) : Request
    data class Uninstall(override val id: Int, val packageName: String) : Request
    data class ChangeIcon(override val id: Int, val packageName: String) : Request
    data class SetAppHidden(override val id: Int, val packageName: String, val hidden: Boolean) : Request
    data class OpenSettings(override val id: Int) : Request
    data class OpenHomeSettings(override val id: Int) : Request
    data class SearchHandlers(override val id: Int) : Request
    data class PickWallpaper(override val id: Int) : Request
    data class OpenAccessibilitySettings(override val id: Int) : Request
    data class OpenUsageAccess(override val id: Int) : Request
    data class Notifications(override val id: Int, val packageName: String) : Request
    data class OpenNotification(override val id: Int, val key: String) : Request
    data class DismissNotification(override val id: Int, val key: String) : Request
    data class OpenNotificationAccess(override val id: Int) : Request
    data class HoldPager(override val id: Int, val hold: Boolean) : Request
    data class BackLayer(override val id: Int, val open: Boolean) : Request
    data class Haptic(override val id: Int, val kind: String) : Request
    data class ExpandNotifications(override val id: Int) : Request
    data class LockScreen(override val id: Int) : Request
    /** A focus mode by hand (README R81): a mode id ([FocusModes.isModeId]) or null, for [minutes] or until the rules change. */
    data class SetFocus(override val id: Int, val mode: String?, val minutes: Int?) : Request
    data class AllowHiddenApps(override val id: Int) : Request
    data class FocusAuto(override val id: Int) : Request
    data class OpenLastApp(override val id: Int) : Request
    data class ShowPane(override val id: Int, val x: Int, val y: Int) : Request
    /** README R87: the drag of an app from a launcher page goes on over Home ([Carry]). */
    /** Pauses the profile [profile] (its serial number) or turns it on again (README R90). */
    data class PauseProfile(override val id: Int, val profile: Long, val paused: Boolean) : Request
    data class CarryToHome(override val id: Int, val packageName: String) : Request
    /** README R87: a press starts on an app of the page; the grid of its portal leaves the long press to it. */
    data class ClaimPress(override val id: Int) : Request
    /** A pane in a floating card of at most [widthDp] × [heightDp], next to [anchor] (CSS pixels of the sender) when it is there (README R57). */
    data class OpenMiniPane(override val id: Int, val paneId: String, val widthDp: Int, val heightDp: Int, val anchor: Bounds?) : Request
    /** [value] is a JSON value (JSONObject, JSONArray, String, Number, Boolean); null removes the key. */
    data class SetData(override val id: Int, val key: String, val value: Any?) : Request
    data class ShowKeyboard(override val id: Int) : Request
    data class WebSearch(override val id: Int, val query: String) : Request
    /** The next ones serve search. [bundledOnly]: only the bundled pages may send them, because the answers hold private data. */
    data class AllShortcuts(override val id: Int) : Request
    data class SearchContacts(override val id: Int, val query: String) : Request
    /** The contact card, or with [target] a detail of the contact and what to do with it (README R53). */
    data class OpenContact(override val id: Int, val key: String, val target: ContactDetails.Target? = null) : Request
    data class SearchEvents(override val id: Int, val query: String) : Request
    data class OpenEvent(override val id: Int, val eventId: Long, val begin: Long, val end: Long) : Request
    /** The At a Glance tile (README R74): the next events, the calendar app, and the weather at [city] or at the phone's coarse location. */
    data class UpcomingEvents(override val id: Int) : Request
    data class OpenCalendar(override val id: Int) : Request
    data class Weather(override val id: Int, val city: String?, val fahrenheit: Boolean) : Request
    /** A typed phone number, email address, https address or place ([SearchRules.valid]). */
    data class QuickAction(override val id: Int, val action: SearchRules.QuickAction, val value: String) : Request
    data class OpenSystemSettings(override val id: Int, val page: SearchRules.SettingsPage) : Request
    data class RequestPermission(override val id: Int, val permission: Permission) : Request
    data class AskProviders(override val id: Int, val query: String) : Request
    data class OpenProviderItem(override val id: Int, val paneId: String, val itemId: String) : Request
    /** Opens the address of a link tile of the sender's grid (README R47). The address comes from the layout, never from the message. */
    data class OpenLinkTile(override val id: Int, val itemId: String) : Request
    /** The portals of the sender's grid (README R68), report [seq]. The handler checks the panes and the page size. */
    /** [covers]: boxes (CSS pixels) of tiles that draw over the portals; a touch there goes to the page only (README R77). */
    data class Portals(override val id: Int, val seq: Int, val items: List<PortalBox>, val covers: List<Bounds> = emptyList()) : Request
    data class PortalSnapshot(override val id: Int, val itemId: String) : Request
    /** A new off-map pane: a `PaneSpec` of src/config.ts with `at: null`, never a launcher pane. The handler checks the rest. */
    data class AddPane(override val id: Int, val pane: JSONObject) : Request
    /** Any launcher pane may send the next two. [icon] is an https address ([isHttpsAddress]). */
    data class SearchProvider(override val id: Int, val name: String, val icon: String? = null) : Request
    data class SearchResults(override val id: Int, val queryId: Int, val items: List<ProviderItem>) : Request
    /** The add sheet asks for an Add site row of search ([SheetActivity], README R61). Any bundled page may send it. */
    data class OpenAddSite(override val id: Int, val url: String) : Request

    /** The next ones serve the sheet page only ([sheetOnly]): [SheetActivity] answers them, the launcher refuses them. */
    data class PreviewSite(override val id: Int, val url: String) : Request
    /** Where the live preview shows, in CSS pixels of the sheet page; a size of 0 hides it. */
    data class PreviewFrame(override val id: Int, val bounds: Bounds) : Request
    data class AddSite(override val id: Int, val site: SiteAdd) : Request
    data class CopyText(override val id: Int, val text: String) : Request
    /** A line for the diagnostic log (README R69). The page puts no private data in it. */
    data class Diagnostic(override val id: Int, val text: String) : Request
    /** A `florb://` address ([FlorbActions.parse] checks it when it runs). */
    data class RunFlorbAction(override val id: Int, val uri: String) : Request
    data class ShortcutDone(override val id: Int, val uri: String, val label: String) : Request
    data class CloseSheet(override val id: Int) : Request
  }

  /**
   * What `addSite` adds, in one change of the layout. [pane] is the JSON of a new website pane, or null for a link tile
   * alone. [writes] are new values of keys of the bundled pages' data: only `gestures` and `pane:<grid id>`.
   */
  data class SiteAdd(val pane: JSONObject?, val writes: Map<String, Any>, val open: SiteOpen, val label: String)

  /** What shows after `addSite`: the new pane on the map, the new pane as a mini pane, or Home with the new tile. */
  sealed interface SiteOpen {
    data object Pane : SiteOpen
    data class Mini(val size: MiniSize) : SiteOpen
    data object Home : SiteOpen
  }

  /** Requests that only the sheet page sends; the launcher refuses them. */
  fun sheetOnly(request: Request): Boolean =
    request is Request.PreviewSite ||
      request is Request.PreviewFrame ||
      request is Request.AddSite ||
      request is Request.CopyText ||
      request is Request.RunFlorbAction ||
      request is Request.ShortcutDone ||
      request is Request.CloseSheet

  /** Android permissions that search asks for, each after a tap on its Allow button. */
  enum class Permission(val json: String) {
    CONTACTS("contacts"),
    CALENDAR("calendar"),
    /** Coarse location, for the weather of the At a Glance tile (README R74). */
    LOCATION("location"),
    /** Precise location, for the Wi-Fi name of focus rules (README R82). */
    WIFI("wifi"),
    /** Android's Nearby devices access, for the names of Bluetooth devices in focus rules. */
    BLUETOOTH("bluetooth");

    companion object {
      fun of(json: String): Permission? = entries.firstOrNull { it.json == json }
    }
  }

  /**
   * Requests that only read the phone's data and can take long. The bridge answers them off the UI thread, so
   * [LauncherHost.handle] must read no state of the UI thread for them.
   */
  fun readsOffMainThread(request: Request): Boolean =
    request is Request.PauseProfile || request is Request.AllShortcuts || request is Request.SearchContacts || request is Request.SearchEvents || request is Request.UpcomingEvents || waitsForNetwork(request)

  /** Requests that wait for the network: they get their own thread, so a slow answer never holds a search read. */
  fun waitsForNetwork(request: Request): Boolean = request is Request.Weather

  /** The reads of the At a Glance tile (README R74): safe mode skips them (README R80). */
  fun glanceReads(request: Request): Boolean = request is Request.UpcomingEvents || request is Request.Weather

  /** Requests that only the bundled pages may send ([Pane.bundled]): their answers hold contacts, events and shortcut names. */
  fun bundledOnly(request: Request): Boolean =
    request is Request.AllShortcuts ||
      request is Request.PauseProfile ||
      request is Request.Diagnostic ||
      request is Request.SearchHandlers ||
      request is Request.SearchContacts ||
      request is Request.OpenContact ||
      request is Request.SearchEvents ||
      request is Request.OpenEvent ||
      request is Request.UpcomingEvents ||
      request is Request.OpenCalendar ||
      request is Request.Weather ||
      request is Request.QuickAction ||
      request is Request.OpenSystemSettings ||
      request is Request.RequestPermission ||
      request is Request.AskProviders ||
      request is Request.OpenProviderItem ||
      request is Request.OpenLinkTile ||
      request is Request.OpenAddSite ||
      // A portal shows another pane's view and gives its picture: only the bundled grid may ask.
      request is Request.Portals ||
      request is Request.PortalSnapshot ||
      request is Request.AddPane ||
      // Only a bundled page lists apps, and Home's page takes the drag.
      request is Request.CarryToHome ||
      request is Request.ClaimPress ||
      sheetOnly(request)

  fun isPackageName(value: String): Boolean =
    value.length in 3..255 && value.contains('.') && value.all { it in PACKAGE_CHARS }

  /** The rule of `isHttpsAddress` in protocol.ts: https, a host, no user name, no spaces or control characters. */
  fun isHttpsAddress(value: String): Boolean {
    val scheme = "https://"
    if (value.length > ADDRESS_LIMIT || !value.startsWith(scheme)) return false
    val host = value.removePrefix(scheme).takeWhile { it != '/' && it != '?' && it != '#' }
    return host.isNotEmpty() && '@' !in host && value.all { it > ' ' && it != '\u007f' }
  }

  /**
   * The address of the link tile [itemId] (`LinkTile` of web/launcher/src/model.ts) on the grid pane [paneId], in a
   * folder of that pane, or in the dock, from the stored data of the bundled pages. Null when there is no such tile
   * or its address is not https.
   */
  fun linkTileAddress(launcherData: JSONObject?, paneId: String, itemId: String): String? {
    if (launcherData == null) return null
    // A grid keeps its tiles at `pane:<id>`, a canvas (README R75) at `canvas:<id>`; both have `items` with `tile`s.
    val items = (launcherData.optJSONObject("pane:$paneId") ?: launcherData.optJSONObject("canvas:$paneId"))?.optJSONArray("items")
    val folderTiles = (0 until (items?.length() ?: 0)).mapNotNull { items?.optJSONObject(it)?.optJSONObject("tile")?.optJSONArray("tiles") }
    for (list in listOfNotNull(items, launcherData.optJSONArray("dock")) + folderTiles) {
      for (index in 0 until list.length()) {
        val entry = list.optJSONObject(index) ?: continue
        if (entry.optString("id") != itemId) continue
        val tile = entry.optJSONObject("tile") ?: return null
        val url = tile.opt("url")
        return if (tile.optString("kind") == "link" && url is String && isHttpsAddress(url)) url else null
      }
    }
    return null
  }

  /** Throws [Refused] with the first problem. */
  fun parse(text: String): Request {
    if (text.length > MESSAGE_LIMIT) throw Refused(null, "The message is larger than $MESSAGE_LIMIT characters")
    val message =
      try {
        JSONTokener(text).nextValue() as? JSONObject ?: throw Refused(null, "The message is not a JSON object")
      } catch (_: JSONException) {
        throw Refused(null, "The message is not valid JSON")
      }
    val id = message.opt("id")
    if (id !is Int || id < 1) throw Refused(null, "The message has no id")
    fun refuse(reason: String): Nothing = throw Refused(id, reason)
    fun text(name: String, limit: Int): String {
      val value = message.opt(name)
      if (value !is String || value.isEmpty() || value.length > limit) refuse("$name is not text of 1 to $limit characters")
      return value
    }
    fun bool(name: String): Boolean = message.opt(name) as? Boolean ?: refuse("$name is not true or false")
    fun long(name: String, low: Long): Long {
      val value = message.opt(name)
      val number = (value as? Int)?.toLong() ?: value as? Long ?: refuse("$name is not a whole number")
      if (number < low) refuse("$name is less than $low")
      return number
    }
    fun coordinate(name: String): Int {
      val value = message.opt(name)
      if (value !is Int || value < -MAP_LIMIT || value > MAP_LIMIT) refuse("$name is not a whole number between -$MAP_LIMIT and $MAP_LIMIT")
      return value
    }
    fun packageName(): String {
      val value = text("packageName", 255)
      if (!isPackageName(value)) refuse("packageName is not a package name")
      return value
    }
    fun address(name: String): String? {
      if (!message.has(name)) return null
      val value = message.opt(name)
      if (value !is String || !isHttpsAddress(value)) refuse("$name is not an https address of at most $ADDRESS_LIMIT characters")
      return value
    }
    return when (val type = message.opt("type")) {
      "hello" -> Request.Hello(id)
      "launch" -> Request.Launch(id, packageName(), bounds(message.opt("bounds"), ::refuse))
      "shortcuts" -> Request.Shortcuts(id, packageName())
      "startShortcut" -> Request.StartShortcut(id, packageName(), text("shortcutId", SHORTCUT_ID_LIMIT))
      "appInfo" -> Request.AppInfo(id, packageName())
      "uninstall" -> Request.Uninstall(id, packageName())
      "changeIcon" -> Request.ChangeIcon(id, packageName())
      "setAppHidden" -> Request.SetAppHidden(id, packageName(), bool("hidden"))
      "openSettings" -> Request.OpenSettings(id)
      "openHomeSettings" -> Request.OpenHomeSettings(id)
      "searchHandlers" -> Request.SearchHandlers(id)
      "pickWallpaper" -> Request.PickWallpaper(id)
      "openAccessibilitySettings" -> Request.OpenAccessibilitySettings(id)
      "openUsageAccess" -> Request.OpenUsageAccess(id)
      "notifications" -> Request.Notifications(id, packageName())
      "openNotification" -> Request.OpenNotification(id, text("key", NOTIFICATION_KEY_LIMIT))
      "dismissNotification" -> Request.DismissNotification(id, text("key", NOTIFICATION_KEY_LIMIT))
      "openNotificationAccess" -> Request.OpenNotificationAccess(id)
      "holdPager" -> Request.HoldPager(id, bool("hold"))
      "backLayer" -> Request.BackLayer(id, bool("open"))
      "haptic" -> Request.Haptic(id, text("kind", 10).also { if (it !in HAPTICS) refuse("kind is not a known haptic") })
      "expandNotifications" -> Request.ExpandNotifications(id)
      "lockScreen" -> Request.LockScreen(id)
      "setFocus" -> {
        val mode = message.opt("mode")
        if (mode != JSONObject.NULL && (mode !is String || !FocusModes.isModeId(mode))) refuse("mode is not a mode id or null")
        val minutes = message.opt("minutes")
        if (minutes != null && (minutes !is Int || minutes !in Focus.MINUTES)) refuse("minutes is not a whole number from ${Focus.MINUTES.first} to ${Focus.MINUTES.last}")
        Request.SetFocus(id, mode as? String, minutes as Int?)
      }
      "allowHiddenApps" -> Request.AllowHiddenApps(id)
      "focusAuto" -> Request.FocusAuto(id)
      "openLastApp" -> Request.OpenLastApp(id)
      "showPane" -> Request.ShowPane(id, coordinate("x"), coordinate("y"))
      "pauseProfile" -> Request.PauseProfile(id, long("profile", 1), bool("paused"))
      "carryToHome" -> Request.CarryToHome(id, packageName())
      "claimPress" -> Request.ClaimPress(id)
      "openMiniPane" -> {
        fun size(name: String): Int {
          val value = message.opt(name)
          if (value !is Int || value !in MINI_PANE_SIZE) refuse("$name is not a whole number of dp from ${MINI_PANE_SIZE.first} to ${MINI_PANE_SIZE.last}")
          return value
        }
        Request.OpenMiniPane(id, text("paneId", PANE_ID_LIMIT), size("width"), size("height"), bounds(message.opt("anchor"), ::refuse))
      }
      "showKeyboard" -> Request.ShowKeyboard(id)
      "webSearch" -> Request.WebSearch(id, text("query", QUERY_LIMIT))
      "allShortcuts" -> Request.AllShortcuts(id)
      "searchContacts" -> Request.SearchContacts(id, text("query", QUERY_LIMIT))
      "openContact" -> Request.OpenContact(id, text("key", CONTACT_KEY_LIMIT), if (message.has("detail")) contactTarget(message, ::refuse) else null)
      "searchEvents" -> Request.SearchEvents(id, text("query", QUERY_LIMIT))
      "upcomingEvents" -> Request.UpcomingEvents(id)
      "openCalendar" -> Request.OpenCalendar(id)
      "weather" -> Request.Weather(id, if (message.has("city")) text("city", Glance.CITY_LIMIT) else null, bool("fahrenheit"))
      "openEvent" -> Request.OpenEvent(id, long("eventId", 0), long("begin", Long.MIN_VALUE), long("end", Long.MIN_VALUE))
      "quickAction" -> {
        val action = SearchRules.QuickAction.of(text("action", 20)) ?: refuse("action is not a known quick action")
        val value = text("value", QUERY_LIMIT)
        if (!SearchRules.valid(action, value)) refuse("value does not fit the action ${action.json}")
        Request.QuickAction(id, action, value)
      }
      "openSystemSettings" -> Request.OpenSystemSettings(id, SearchRules.SettingsPage.of(text("page", 40)) ?: refuse("page is not a known settings page"))
      "requestPermission" -> Request.RequestPermission(id, Permission.of(text("permission", 20)) ?: refuse("permission is not contacts, calendar, location, wifi or bluetooth"))
      "askProviders" -> Request.AskProviders(id, text("query", QUERY_LIMIT))
      "openProviderItem" -> Request.OpenProviderItem(id, text("paneId", PANE_ID_LIMIT), text("itemId", ITEM_ID_LIMIT))
      "openLinkTile" -> Request.OpenLinkTile(id, text("itemId", ITEM_KEY_LIMIT))
      "portals" -> {
        val seq = message.opt("seq")
        if (seq !is Int || seq < 1) refuse("seq is not a whole number of 1 or more")
        val covers = message.opt("covers")
        if (covers != null && (covers !is JSONArray || covers.length() > COVERS_LIMIT)) refuse("covers is not a list of at most $COVERS_LIMIT")
        Request.Portals(id, seq, portalBoxes(message.opt("items"), ::refuse), (0 until ((covers as? JSONArray)?.length() ?: 0)).map { bounds((covers as JSONArray).opt(it), ::refuse) ?: refuse("covers[$it] is missing") })
      }
      "portalSnapshot" -> Request.PortalSnapshot(id, text("itemId", ITEM_KEY_LIMIT))
      "addPane" -> {
        val pane = message.opt("pane") as? JSONObject ?: refuse("pane is not an object")
        if (pane.toString().length > PANE_JSON_LIMIT) refuse("pane is larger than $PANE_JSON_LIMIT characters")
        val paneId = pane.opt("id")
        if (paneId !is String || paneId.isEmpty() || paneId.length > PANE_ID_LIMIT) refuse("pane.id is not text of 1 to $PANE_ID_LIMIT characters")
        if (!pane.has("at") || !pane.isNull("at")) refuse("pane.at is not null: a page adds off-map panes only")
        if (pane.has("launcher") && pane.opt("launcher") != false) refuse("A page cannot add a launcher pane")
        Request.AddPane(id, pane)
      }
      "searchProvider" -> Request.SearchProvider(id, text("name", PROVIDER_NAME_LIMIT), address("icon"))
      "searchResults" -> {
        val queryId = message.opt("queryId")
        if (queryId !is Int || queryId < 1) refuse("queryId is not a search id")
        Request.SearchResults(id, queryId, providerItems(message.opt("items"), ::refuse))
      }
      "openAddSite" -> Request.OpenAddSite(id, address("url") ?: refuse("url is missing"))
      "previewSite" -> Request.PreviewSite(id, address("url") ?: refuse("url is missing"))
      "previewFrame" -> Request.PreviewFrame(id, bounds(message.opt("bounds"), ::refuse) ?: refuse("bounds is missing"))
      "addSite" -> Request.AddSite(id, siteAdd(message, ::refuse))
      "copyText" -> Request.CopyText(id, text("text", ADDRESS_LIMIT + 100))
      "diagnostic" -> Request.Diagnostic(id, text("text", Diagnostics.TEXT_LIMIT))
      "runFlorbAction" -> Request.RunFlorbAction(id, text("uri", FlorbActions.URI_LIMIT))
      "shortcutDone" -> Request.ShortcutDone(id, text("uri", FlorbActions.URI_LIMIT), text("label", LABEL_LIMIT))
      "closeSheet" -> Request.CloseSheet(id)
      "setData" -> {
        if (!message.has("value")) refuse("setData needs a value (null removes the key)")
        val value = message.get("value")
        Request.SetData(id, text("key", KEY_LIMIT), if (value == JSONObject.NULL) null else value)
      }
      else -> refuse("Unknown request type ${JSONObject.wrap(type).toString().take(40)}")
    }
  }

  /** Characters of a pane label or a tile name. */
  const val LABEL_LIMIT = 40
  /** Host names in `appHosts` or `signInHosts` of a new pane. */
  const val HOSTS_LIMIT = 20

  /** A host name, or `*.domain`: lower-case letters, digits, dots and dashes. */
  fun isHostPattern(value: String): Boolean {
    val host = value.removePrefix("*.")
    return host.length in 1..253 && host.contains('.') && !host.startsWith('.') && !host.endsWith('.') &&
      host.all { it in 'a'..'z' || it in '0'..'9' || it == '.' || it == '-' }
  }

  /**
   * The fields of `addSite`. The pane must be a plain website pane (no bridge, no code, no hidden parts) whose start
   * page is on its app hosts; the launcher checks the id, the cell and the keys against the layout.
   */
  private fun siteAdd(message: JSONObject, refuse: (String) -> Nothing): SiteAdd {
    val label = message.opt("label")
    if (label !is String || label.isBlank() || label.length > LABEL_LIMIT || label.any { it < ' ' }) refuse("label is not text of 1 to $LABEL_LIMIT characters")
    val pane =
      if (message.isNull("pane")) null
      else {
        val value = message.opt("pane") as? JSONObject ?: refuse("pane is not an object")
        val extra = value.keys().asSequence().firstOrNull { it !in SITE_PANE_KEYS }
        if (extra != null) refuse("pane has an unknown field ${extra.take(40)}")
        val id = value.opt("id")
        if (id !is String || id.isEmpty() || id.length > PANE_ID_LIMIT || id.any { it <= ' ' }) refuse("pane.id is not an id of 1 to $PANE_ID_LIMIT characters")
        val paneLabel = value.opt("label")
        if (paneLabel != label) refuse("pane.label is not the label")
        val url = value.opt("url")
        if (url !is String || !isHttpsAddress(url) || Pane.httpsOrigin(url) == null || Pane.httpsOrigin(url) == Pane.LAUNCHER_ORIGIN) refuse("pane.url is not the https address of a website")
        for (name in listOf("appHosts", "signInHosts")) {
          val list = value.opt(name) as? JSONArray ?: refuse("pane.$name is not a list")
          if (list.length() > HOSTS_LIMIT || (name == "appHosts" && list.length() == 0)) refuse("pane.$name has no host or more than $HOSTS_LIMIT")
          for (index in 0 until list.length()) {
            val host = list.opt(index)
            if (host !is String || !isHostPattern(host)) refuse("pane.$name[$index] is not a host name or *.domain")
          }
        }
        if (value.opt("desktopMode") != false || value.opt("launcher") != false) refuse("pane.desktopMode and pane.launcher must be false")
        if ((value.opt("hiddenElements") as? JSONArray)?.length() != 0) refuse("pane.hiddenElements must be empty")
        val at = value.opt("at")
        if (at != JSONObject.NULL) {
          if (at !is JSONObject || at.length() != 2) refuse("pane.at is not a map cell or null")
          for (axis in listOf("x", "y")) {
            val number = at.opt(axis)
            if (number !is Int || number < -MAP_LIMIT || number > MAP_LIMIT) refuse("pane.at.$axis is not a whole number between -$MAP_LIMIT and $MAP_LIMIT")
          }
        }
        // The rules of Pane: the start page on its app hosts, not a widget address.
        try {
          Pane(id, label, url, (value.getJSONArray("appHosts")).let { list -> (0 until list.length()).map { list.getString(it) }.toSet() }, emptySet())
        } catch (error: IllegalArgumentException) {
          refuse("pane: ${error.message}")
        }
        if (Pane.httpsHost(url)?.endsWith(".${Widget.DOMAIN}") == true) refuse("pane.url is a widget address")
        value
      }
    val writes = message.opt("writes") as? JSONObject ?: refuse("writes is not an object")
    if (writes.length() > 3) refuse("writes has more than 3 keys")
    val values =
      writes.keys().asSequence().associateWith { key ->
        if (key != "gestures" && !(key.startsWith("pane:") && key.length in 6..KEY_LIMIT)) refuse("writes may change only gestures and pane:<id>")
        val value = writes.get(key)
        if (value !is JSONObject) refuse("writes.$key is not an object")
        value
      }
    if (pane == null && values.isEmpty()) refuse("addSite adds nothing")
    val open =
      when (val kind = (message.opt("open") as? JSONObject)?.opt("kind")) {
        "pane" -> SiteOpen.Pane
        "home" -> SiteOpen.Home
        "mini" -> SiteOpen.Mini(MiniSize.of((message.getJSONObject("open").opt("size") as? String).orEmpty()) ?: refuse("open.size is not a mini pane size"))
        else -> refuse("open.kind ${JSONObject.wrap(kind).toString().take(20)} is not pane, mini or home")
      }
    if (open != SiteOpen.Home && pane == null) refuse("Only a new pane opens as a pane or a mini pane")
    return SiteAdd(pane, values, open, label)
  }

  private val SITE_PANE_KEYS = setOf("id", "at", "label", "url", "appHosts", "signInHosts", "desktopMode", "hiddenElements", "launcher")

  /** `detail` and `action` of `openContact`: a known kind, a label, an index, and an action that the kind allows. */
  private fun contactTarget(message: JSONObject, refuse: (String) -> Nothing): ContactDetails.Target {
    val detail = message.opt("detail") as? JSONObject ?: refuse("detail is not an object")
    val kind = (detail.opt("kind") as? String)?.let(ContactDetails.Kind::of) ?: refuse("detail.kind is not a known kind")
    val label = detail.opt("label")
    if (label !is String || label.length > DETAIL_LABEL_LIMIT) refuse("detail.label is not text of at most $DETAIL_LABEL_LIMIT characters")
    val index = detail.opt("index")
    if (index !is Int || index < 0 || index > DETAIL_INDEX_LIMIT) refuse("detail.index is not a whole number from 0 to $DETAIL_INDEX_LIMIT")
    val action = (message.opt("action") as? String)?.let(ContactDetails.Action::of) ?: refuse("action is not a known action")
    if (!ContactDetails.allowed(kind, action)) refuse("A ${kind.json} detail has no action ${action.json}")
    return ContactDetails.Target(ContactDetails.Ref(kind, label, index), action)
  }

  /** The rules of `parseProviderItems` in protocol.ts. */
  private fun providerItems(value: Any?, refuse: (String) -> Nothing): List<ProviderItem> {
    if (value !is JSONArray || value.length() > PROVIDER_ITEMS) refuse("items is not a list of at most $PROVIDER_ITEMS")
    val items =
      (0 until value.length()).map { index ->
        val item = value.opt(index) as? JSONObject ?: refuse("items[$index] is not an object")
        fun text(name: String, limit: Int): String {
          val field = item.opt(name)
          if (field !is String || field.isEmpty() || field.length > limit) refuse("items[$index].$name is not text of 1 to $limit characters")
          return field
        }
        fun address(name: String): String? {
          if (!item.has(name)) return null
          val field = item.opt(name)
          if (field !is String || !isHttpsAddress(field)) refuse("items[$index].$name is not an https address of at most $ADDRESS_LIMIT characters")
          return field
        }
        ProviderItem(
          text("id", ITEM_ID_LIMIT),
          text("title", ITEM_TITLE_LIMIT),
          if (item.has("subtitle")) text("subtitle", ITEM_SUBTITLE_LIMIT) else null,
          address("icon"),
          address("url"),
        )
      }
    if (items.map { it.id }.toSet().size != items.size) refuse("items has an id twice")
    return items
  }

  /** `items` of `portals`: at most [PORTALS_LIMIT] boxes with unique item ids, sizes above 0 and a corner in range. */
  private fun portalBoxes(value: Any?, refuse: (String) -> Nothing): List<PortalBox> {
    if (value !is JSONArray || value.length() > PORTALS_LIMIT) refuse("items is not a list of at most $PORTALS_LIMIT")
    val boxes =
      (0 until value.length()).map { index ->
        val item = value.opt(index) as? JSONObject ?: refuse("items[$index] is not an object")
        fun text(name: String, limit: Int): String {
          val field = item.opt(name)
          if (field !is String || field.isEmpty() || field.length > limit) refuse("items[$index].$name is not text of 1 to $limit characters")
          return field
        }
        fun number(name: String, low: Double, high: Double): Double {
          val field = (item.opt(name) as? Number)?.toDouble() ?: refuse("items[$index].$name is not a number")
          if (!field.isFinite() || field < low || field > high) refuse("items[$index].$name is not between $low and $high")
          return field
        }
        val live = item.opt("live") as? Boolean ?: refuse("items[$index].live is not true or false")
        PortalBox(
          text("itemId", ITEM_KEY_LIMIT),
          text("paneId", PANE_ID_LIMIT),
          number("x", -100_000.0, 100_000.0),
          number("y", -100_000.0, 100_000.0),
          number("width", 0.0, 100_000.0),
          number("height", 0.0, 100_000.0),
          number("radius", 0.0, PORTAL_RADIUS_LIMIT),
          live,
        )
      }
    if (boxes.map { it.itemId }.toSet().size != boxes.size) refuse("items has an item id twice")
    return boxes
  }

  private fun bounds(value: Any?, refuse: (String) -> Nothing): Bounds? {
    if (value == null) return null
    if (value !is JSONObject) refuse("bounds is not an object")
    fun number(name: String): Double {
      val number = (value.opt(name) as? Number)?.toDouble() ?: refuse("bounds.$name is not a number")
      if (!number.isFinite() || number < -100_000 || number > 100_000) refuse("bounds.$name is out of range")
      return number
    }
    val bounds = Bounds(number("x"), number("y"), number("width"), number("height"))
    if (bounds.width < 0 || bounds.height < 0) refuse("bounds has a negative size")
    return bounds
  }

  /**
   * The data of an origin after a write. Throws [Refused] when the result breaks a limit, so a page never stores
   * more than `DATA_LIMITS.write` of protocol.ts.
   */
  fun applyWrite(current: JSONObject?, request: Request.SetData, origins: Int): JSONObject {
    if (current == null && origins >= ORIGINS_LIMIT) throw Refused(request.id, "More than $ORIGINS_LIMIT sites store data")
    val next = if (current == null) JSONObject() else JSONObject(current.toString())
    if (request.value == null) next.remove(request.key) else next.put(request.key, request.value)
    if (next.length() > KEYS_LIMIT) throw Refused(request.id, "More than $KEYS_LIMIT keys")
    if (next.toString().length > DATA_WRITE_LIMIT) throw Refused(request.id, "The stored data would be larger than $DATA_WRITE_LIMIT characters")
    return next
  }

  /** Keys whose value differs between two data objects of an origin, with the new value or [JSONObject.NULL]. */
  fun changedKeys(before: JSONObject?, after: JSONObject?): Map<String, Any> {
    val keys = (before?.keys()?.asSequence().orEmpty() + after?.keys()?.asSequence().orEmpty()).toSet()
    return keys
      .filter { text(before?.opt(it)) != text(after?.opt(it)) }
      .associateWith { after?.opt(it) ?: JSONObject.NULL }
  }

  /** The JSON text of a value, for comparing. */
  private fun text(value: Any?): String = if (value == null) "" else JSONArray().put(value).toString()

  fun success(id: Int, value: Any): JSONObject = JSONObject().put("type", "reply").put("id", id).put("ok", true).put("value", value)

  fun failure(id: Int, error: String): JSONObject = JSONObject().put("type", "reply").put("id", id).put("ok", false).put("error", error)

  /**
   * The reply to [request]: the value of [handle], or a failure. A [Refused] request fails with its reason. Any other
   * RuntimeException fails too, after [onError] logs it. One bad request never kills the process: Android starts the
   * Home app again at once, its pages send the same request again, and the screen flashes black in a loop (Florb 3.1
   * to 3.4, `Invalid lookup id`). Any other Exception too: Kotlin has no checked exceptions, so a [JSONException] or an
   * IOException reaches here like a RuntimeException. An Error (out of memory, stack overflow) still crashes.
   */
  fun answer(request: Request, handle: () -> Any, onError: (Exception) -> Unit): JSONObject =
    try {
      success(request.id, handle())
    } catch (error: Refused) {
      failure(request.id, error.message ?: "Refused")
    } catch (error: Exception) {
      onError(error)
      failure(request.id, "Florb could not answer ${request::class.simpleName}: ${error.javaClass.simpleName}: ${error.message}")
    }

  fun event(type: String): JSONObject = JSONObject().put("type", type)
}
