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
import org.json.JSONObject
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
  /** True once the page said hello: its own script runs. */
  val answered: Boolean
    get() = reply != null
  /** Runs once at the next hello ([whenAnswered]). */
  private var onHello: (() -> Unit)? = null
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
    // Android makes the activity again for another font size, so a page never needs a second value.
    if (pane.bundled) WebViewCompat.addDocumentStartJavaScript(webView, StartScripts.fontScale(webView.resources.configuration.fontScale), setOf(pane.origin))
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

  /** Runs [done] now, or once the page that loads now says hello. */
  fun whenAnswered(done: () -> Unit) {
    if (answered) done() else onHello = done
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
    if (request is BridgeMessages.Request.PhoneRead) {
      // A read of the phone's data can take a second (a contacts query per shortcut): the UI thread must keep drawing.
      val thread =
        when (request) {
          is BridgeMessages.Request.Weather -> networkReads
          is BridgeMessages.Request.PhoneOpen -> phoneOpens
          else -> phoneReads
        }
      thread.execute(
        Guard.runnable("${request::class.simpleName} of pane ${pane.id}") {
          val answer = answer(request)
          mainThread.post(Guard.runnable("reply to ${request::class.simpleName} of pane ${pane.id}") { replyProxy.postMessage(answer.toString()) })
        }
      )
      return
    }
    val start = SystemClock.uptimeMillis()
    val layout = LayoutStore.owner(webView.context)
    val before = layout.committed
    val answer = answer(request)
    Diagnostics.noteWork("${request::class.simpleName} of pane ${pane.id}", SystemClock.uptimeMillis() - start)
    val written = layout.committed
    if (written != before) {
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
      onHello?.invoke()
      onHello = null
    }
  }

  private fun answer(request: BridgeMessages.Request): JSONObject =
    BridgeMessages.answer(request, { host.handle(pane, request) }) { error ->
      Log.e(TAG, "A ${request::class.simpleName} request of pane ${pane.id} failed", error)
      Diagnostics.record(Diagnostics.Tag.BRIDGE, "${request::class.simpleName} of pane ${pane.id} failed: ${error.javaClass.name}")
    }

  companion object {
    private const val TAG = "FlorbBridge"
    /** One thread for the reads ([BridgeMessages.Request.PhoneRead]) of all panes: the answers keep their order. */
    private val phoneReads = Executors.newSingleThreadExecutor()
    /** One thread for [BridgeMessages.Request.PhoneOpen]: a tap never waits for a slow search. */
    private val phoneOpens = Executors.newSingleThreadExecutor()
    /** One thread for the weather: a slow network never holds a search. */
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

  /**
   * `--font-scale` on the root element of a bundled page, before its first paint: Android's font size from 1 to 2. The pages
   * grow their text and their rows with it, so their web view keeps its own zoom at 100 ([PaneView]).
   */
  fun fontScale(scale: Float): String =
    "(function(){function set(){document.documentElement.style.setProperty('--font-scale','${scale.coerceIn(1f, 2f)}')}" +
      "if(document.documentElement)set();" +
      "else new MutationObserver(function(_,o){if(document.documentElement){o.disconnect();set()}}).observe(document,{childList:true})})();"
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
   * UI thread, except for [BridgeMessages.Request.PhoneRead].
   */
  fun handle(pane: Pane, request: BridgeMessages.Request): Any

  /** The widget of the tile [itemId] on the grid pane [paneId] (README R38), or null. Called on a WebView network thread. */
  fun widgetTile(paneId: String, itemId: String): Widget?

  /** The page of [pane] set its status line for the At a Glance tile (README R74); empty removes it. Called on the UI thread. */
  fun glanceLine(pane: Pane, text: String)
}
