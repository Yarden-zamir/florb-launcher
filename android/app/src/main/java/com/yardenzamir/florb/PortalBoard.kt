package com.yardenzamir.florb

import android.app.Activity
import android.graphics.Bitmap
import android.os.Build
import android.util.Base64
import android.view.View
import androidx.core.view.drawToBitmap
import com.yardenzamir.florb.BridgeMessages.Request
import com.yardenzamir.florb.PortalRules.State
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executor
import org.json.JSONObject

/**
 * The portals of all grids (README R68): the last report of each grid, which pane shows in which portal, and what each
 * grid heard about it. [MainActivity] calls [apply] when the layout or a mini pane changes.
 */
class PortalBoard(
  private val activity: Activity,
  private val host: PaneHost,
  private val background: Executor,
  private val views: Map<String, PaneView>,
  private val whenDrawn: (View, () -> Unit) -> Unit,
) {
  private val reports = mutableMapOf<String, Request.Portals>()
  /** The grid pane whose portal shows each pane now, by pane id. */
  var hosts: Map<String, String> = emptyMap()
    private set
  /** The `portalStates` that each grid got last, so it hears only changes. */
  private val sent = mutableMapOf<String, String>()
  /** What each portal shows since the last [apply]. */
  private var states: Map<PortalRules.Claim, State> = emptyMap()
  /** Counts the state reports of each grid, so a late draw of an older layout sends nothing. */
  private val rounds = mutableMapOf<String, Int>()

  /** A new report of the grid [paneId]. Its seq must grow. Returns the reason when it does not count. */
  fun report(paneId: String, request: Request.Portals): String? {
    val layer = views[paneId]?.portals ?: return "This pane has no portals"
    val previous = reports[paneId]
    if (previous != null && request.seq <= previous.seq) return "seq ${request.seq} is not newer than ${previous.seq}"
    reports[paneId] = request
    layer.covers = request.covers.map { PortalRules.coverPixels(it, activity.resources.displayMetrics.density) }
    return null
  }

  /** The page of [paneId] starts again or goes: it reports from seq 1. True when it had a report. */
  fun forget(paneId: String): Boolean {
    sent.remove(paneId)
    return reports.remove(paneId) != null
  }

  /**
   * Puts each pane that a portal shows into its portal's frame, and every other pane at its home. [order]: the pane ids
   * of the layout. [busy]: the page of a grid keeps the touches. Call [sendStates] once the pause rules followed.
   */
  fun apply(order: List<String>, busy: (String) -> Boolean) {
    reports.keys.retainAll(views.filterValues { it.portals != null }.keys)
    val density = activity.resources.displayMetrics.density
    // A box outside its page never takes a pane: the page is wrong there.
    val pixels = mutableMapOf<PortalRules.Claim, Box>()
    val refused = mutableSetOf<PortalRules.Claim>()
    for ((hostId, report) in reports) {
      val (width, height) = views[hostId]?.pageSize() ?: continue
      for (box in report.items) {
        val claim = PortalRules.Claim(hostId, box.itemId, box.paneId)
        val place = PortalRules.pixels(box, density, width, height)
        if (place == null) refused += claim else pixels[claim] = place
      }
    }
    states = PortalRules.assign(pixels.keys.toList(), order.toSet(), order) + refused.associateWith { State.UNAVAILABLE }
    val shown = states.filterValues { it == State.SHOWN }.keys.associateBy { it.paneId }
    hosts = shown.mapValues { it.value.hostId }
    // Panes that leave their portal go home first, before their frame goes.
    for (paneId in host.portalPanes - shown.keys) host.setPortal(paneId, null)
    for ((hostId, view) in views) {
      val layer = view.portals ?: continue
      val boxes = reports[hostId]?.items.orEmpty().mapNotNull { box ->
        val claim = shown[box.paneId]?.takeIf { it.hostId == hostId && it.itemId == box.itemId } ?: return@mapNotNull null
        Triple(box.itemId, checkNotNull(pixels[claim]) to (box.radius * density).toFloat(), box.live)
      }
      val frames = layer.show(boxes, whenDrawn)
      for ((itemId, _, _) in boxes) {
        val box = reports[hostId]?.items?.first { it.itemId == itemId } ?: continue
        frames[itemId]?.let { host.setPortal(box.paneId, it) }
      }
      layer.pageBusy = busy(hostId)
    }
  }

  /** Each grid hears what its portals show. */
  fun sendStates() {
    for ((hostId, report) in reports) {
      sendStates(hostId, report, report.items.associate { box -> box.itemId to (states[PortalRules.Claim(hostId, box.itemId, box.paneId)] ?: State.UNAVAILABLE) })
    }
  }

  /**
   * Tells the grid [hostId] what its portals show for [report]. A shown portal counts as `shown` only once its pane drew
   * at its box, so the page keeps a picture until then; a pane that a mini pane borrows is `elsewhere`.
   */
  private fun sendStates(hostId: String, report: Request.Portals, states: Map<String, State>) {
    val final = states.mapValues { (itemId, state) -> if (state == State.SHOWN && host.isLent(report.items.first { it.itemId == itemId }.paneId)) State.ELSEWHERE else state }
    val text = "${report.seq}:" + final.entries.joinToString { "${it.key}=${it.value}" }
    if (sent[hostId] == text) return
    sent[hostId] = text
    val round = (rounds[hostId] ?: 0) + 1
    rounds[hostId] = round
    val waits = report.items.filter { it.live && final[it.itemId] == State.SHOWN }.mapNotNull { box -> views[hostId]?.portals?.frame(box.itemId)?.getChildAt(0) }
    var left = waits.size
    var done = false
    val send = {
      if (!done && rounds[hostId] == round) {
        done = true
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
    activity.window.decorView.postDelayed(Guard.runnable("portal states of $hostId") { send() }, PORTAL_DRAW_MS)
    for (view in waits) whenDrawn(view) { if (--left == 0) send() }
  }

  /** A picture of the portal [itemId] of the grid [paneId], as a `portalSnapshot` event: compressed off the UI thread. */
  fun snapshot(paneId: String, itemId: String) {
    fun answer(url: String?) {
      views[paneId]?.bridge?.send(BridgeMessages.event("portalSnapshot").put("itemId", itemId).put("url", url ?: JSONObject.NULL))
    }
    val layer = views[paneId]?.portals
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
    if (activity.isDestroyed || frame.width == 0 || frame.height == 0) {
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
      activity.runOnUiThread { if (!activity.isDestroyed) answer(url) }
    })
  }

  companion object {
    /** The longest wait for a portal's pane to draw before its grid hears `shown`. */
    private const val PORTAL_DRAW_MS = 500L
    /** WebP quality of portal pictures: they show only while a portal moves. */
    private const val PICTURE_QUALITY = 85
  }
}
