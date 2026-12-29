package com.yardenzamir.florb

import android.annotation.SuppressLint
import android.content.Context
import android.view.MotionEvent
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.core.view.drawToBitmap
import kotlin.math.roundToInt

/**
 * The rules of portals (README R68) without Android types, so JVM tests cover them (PortalsTest.kt).
 *
 * A portal is a tile of a grid pane (the host) that shows another pane of the layout. The host's page reports the box
 * of each portal ([BridgeMessages.Request.Portals]); the pane's one view ([PaneHost]) then sits behind the host's
 * WebView at that box, in a [PaneFrame] of the host's [PortalLayer].
 */
object PortalRules {
  /** `PortalState` of protocol.ts. */
  enum class State(val json: String) {
    SHOWN("shown"),
    WAITING("waiting"),
    ELSEWHERE("elsewhere"),
    UNAVAILABLE("unavailable"),
  }

  /** One portal tile: [itemId] of the grid pane [hostId] shows the pane [paneId]. */
  data class Claim(val hostId: String, val itemId: String, val paneId: String)

  /**
   * Which portal shows each pane. A pane has one view, so the first portal of a pane shows it: by the order of the
   * hosts in the layout ([hostOrder]), then by the order of the host's portals. Later portals of that pane are
   * [State.ELSEWHERE]. A portal is [State.UNAVAILABLE] when the layout has no such pane, or when the pane holds its
   * host, also through other portals (a grid in its own portal). The result has every claim, with [State.SHOWN] for
   * the portals that show their pane.
   */
  fun assign(claims: List<Claim>, panes: Set<String>, hostOrder: List<String>): Map<Claim, State> {
    val rank = hostOrder.withIndex().associate { it.value to it.index }
    val ordered = claims.withIndex().sortedWith(compareBy({ rank[it.value.hostId] ?: Int.MAX_VALUE }, { it.index })).map { it.value }
    /** The pane whose portal holds each pane now: its parent in the tree of views. */
    val parent = mutableMapOf<String, String>()
    val result = mutableMapOf<Claim, State>()
    for (claim in ordered) {
      result[claim] =
        when {
          claim.paneId !in panes || claim.hostId !in panes -> State.UNAVAILABLE
          claim.paneId in parent -> State.ELSEWHERE
          holds(claim.paneId, claim.hostId, parent) -> State.UNAVAILABLE
          else -> {
            parent[claim.paneId] = claim.hostId
            State.SHOWN
          }
        }
    }
    return result
  }

  /** True when [host] is [pane], or sits inside it through portals. */
  private fun holds(pane: String, host: String, parent: Map<String, String>): Boolean {
    var at: String? = host
    val seen = mutableSetOf<String>()
    while (at != null && seen.add(at)) {
      if (at == pane) return true
      at = parent[at]
    }
    return false
  }

  /** A box of `covers` (README R77) in pixels of the WebView. */
  fun coverPixels(bounds: BridgeMessages.Bounds, density: Float): Box {
    val left = (bounds.x * density).roundToInt()
    val top = (bounds.y * density).roundToInt()
    return Box(left, top, ((bounds.x + bounds.width) * density).roundToInt(), ((bounds.y + bounds.height) * density).roundToInt())
  }

  /**
   * The box of a portal in pixels of its host's WebView, or null when the box leaves the page ([pageWidth] ×
   * [pageHeight] CSS pixels) by more than [SLACK] CSS pixels, or has no size. The page reports CSS pixels.
   */
  fun pixels(box: BridgeMessages.PortalBox, density: Float, pageWidth: Float, pageHeight: Float): Box? {
    if (box.width <= 0 || box.height <= 0) return null
    if (box.x < -SLACK || box.y < -SLACK || box.x + box.width > pageWidth + SLACK || box.y + box.height > pageHeight + SLACK) return null
    val left = (box.x * density).roundToInt()
    val top = (box.y * density).roundToInt()
    return Box(left, top, maxOf(left + 1, ((box.x + box.width) * density).roundToInt()), maxOf(top + 1, ((box.y + box.height) * density).roundToInt()))
  }

  /** A box may pass the edge of the page by this much (rounding, and a tile that the page moves at its edge). */
  const val SLACK = 2.0

  /**
   * Who gets a touch that starts at a point of the host page: the portal under it, while the page has no layer open
   * (a menu, a folder, a sheet) and holds no drag. Else the page alone. Returns the item id of the portal, or null.
   */
  fun touchTarget(x: Float, y: Float, shown: Map<String, Box>, pageBusy: Boolean, covers: List<Box> = emptyList()): String? {
    if (pageBusy) return null
    // A tile that draws over a portal takes its own touches (README R77).
    if (covers.any { x >= it.left && x < it.right && y >= it.top && y < it.bottom }) return null
    return shown.entries.firstOrNull { (_, box) -> x >= box.left && x < box.right && y >= box.top && y < box.bottom }?.key
  }
}

/**
 * The portals of one launcher pane (README R68): a layer behind its WebView with one [PaneFrame] per portal tile, at
 * the boxes that the page reports. The page draws a clear box there, so the pane shows through it. [MainActivity]
 * decides which pane goes into which frame ([PaneHost.setPortal]).
 *
 * Touches: the layer takes none of its own. [PaneView] gives a touch that starts in a shown portal to that frame as
 * well as to the page ([dispatchToPortal]); the page keeps the long press, and a long press or any layer of the page
 * cancels the touch in the portal ([cancelTouch]).
 */
@SuppressLint("ViewConstructor")
class PortalLayer(
  context: Context,
  /** Runs its argument once the page drew its newest frame: a view hides only after the page shows its picture. */
  private val whenPageDrawn: (() -> Unit) -> Unit,
) : FrameLayout(context) {
  /** [cover]: a picture of the pane over its new box after a move without a drag ([coverMove]). */
  private class Portal(val frame: PaneFrame, var box: Box, var live: Boolean, var cover: PaneFrame? = null)

  private val portals = linkedMapOf<String, Portal>()
  /** The portal that has the current touch, by item id. */
  private var touching: String? = null
  /** True while the current touch only ended a widget resize: neither the page nor a portal gets it. */
  private var ending = false

  /** True while the page has a layer open or holds the pager (a menu, a folder, a drag): touches go to the page only. */
  var pageBusy = false
    set(value) {
      field = value
      if (value) cancelTouch()
    }

  init {
    // Behind a transparent page: it draws nothing of its own.
    clipChildren = true
  }

  /** No touch reaches the frames on its own: [dispatchToPortal] sends them, next to the page. */
  @SuppressLint("ClickableViewAccessibility")
  override fun dispatchTouchEvent(event: MotionEvent): Boolean = false

  /**
   * Shows a frame for each of [boxes] (item id to its box in pixels, its corner in pixels and `live`), and removes the
   * others. A frame that is not live stays in place with alpha 0: the page shows a picture there. A live frame that
   * moves gets a picture until its pane drew at the new box ([whenDrawn]). Returns the frames.
   */
  fun show(boxes: List<Triple<String, Pair<Box, Float>, Boolean>>, whenDrawn: (View, () -> Unit) -> Unit): Map<String, PaneFrame> {
    val ids = boxes.map { it.first }.toSet()
    for (id in portals.keys - ids) {
      if (touching == id) cancelTouch()
      val portal = portals.remove(id)
      removeView(portal?.frame)
      removeView(portal?.cover)
    }
    for ((id, place, live) in boxes) {
      val (box, corner) = place
      val portal =
        portals.getOrPut(id) {
          Portal(PaneFrame(context, corner), box, live).also {
            it.frame.place(box)
            addView(it.frame)
          }
        }
      portal.frame.corner = corner
      if (portal.box != box) {
        if (portal.live && live) coverMove(portal, box, corner, whenDrawn)
        portal.frame.place(box)
      }
      // A drag: the page shows its own picture.
      if (!live) portal.cover?.let { cover ->
        removeView(cover)
        portal.cover = null
      }
      portal.box = box
      if (portal.live != live && !live && touching == id) cancelTouch()
      val hides = portal.live && !live
      portal.live = live
      when {
        live -> portal.frame.alpha = 1f
        // The page's frame with the picture can come a frame after this one: until then the view stays.
        hides -> whenPageDrawn { if (!portal.live) portal.frame.alpha = 0f }
        else -> portal.frame.alpha = 0f
      }
    }
    return portals.mapValues { it.value.frame }
  }

  fun frame(itemId: String): PaneFrame? = portals[itemId]?.frame

  /**
   * A live portal moves without a drag (a change of columns, Undo; README R68). The page has no picture then, and a
   * website shows empty for some frames at its new box. So a picture of the pane, taken at the old box, covers the new
   * box until the pane drew there, at most [COVER_MS]. A second move before that moves the same picture.
   */
  private fun coverMove(portal: Portal, box: Box, corner: Float, whenDrawn: (View, () -> Unit) -> Unit) {
    portal.cover?.let { cover ->
      cover.corner = corner
      cover.place(box)
      return
    }
    val content = portal.frame.getChildAt(0) ?: return
    if (portal.frame.width == 0 || portal.frame.height == 0) return
    val picture =
      try {
        portal.frame.drawToBitmap()
      } catch (_: IllegalStateException) {
        return
      }
    val cover = PaneFrame(context, corner).apply { place(box) }
    cover.addView(ImageView(context).apply { scaleType = ImageView.ScaleType.FIT_XY; setImageBitmap(picture) })
    addView(cover)
    portal.cover = cover
    val remove = Guard.runnable("portal cover") {
      if (portal.cover === cover) portal.cover = null
      removeView(cover)
    }
    postDelayed(remove, COVER_MS)
    // After the next frame: the pane then has its new box, and its next drawn frame is at that box.
    postOnAnimation(Guard.runnable("portal cover") { whenDrawn(content) { removeCallbacks(remove); remove.run() } })
  }

  /** Boxes of tiles of the page over its portals, in pixels: touches there stay with the page (README R77). */
  var covers: List<Box> = emptyList()

  /** The live portals that show a pane now, with their boxes: they take touches. */
  private fun shownBoxes(): Map<String, Box> = portals.filterValues { it.live && it.frame.childCount > 0 }.mapValues { it.value.box }

  /**
   * A touch down outside a portal that shows an Android widget pane with an open resize ends that resize (README R59,
   * R68), like a tap outside a mini pane card. Returns true while the current touch did only that: then it goes nowhere
   * else. Call it first with every event.
   */
  fun endsEditing(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_DOWN) {
      ending = false
      for (portal in portals.values) {
        val content = portal.frame.getChildAt(0) as? AppWidgetPaneView ?: continue
        val box = portal.box
        val inside = event.x >= box.left && event.x < box.right && event.y >= box.top && event.y < box.bottom
        if (!inside && content.endEditing()) ending = true
      }
    }
    val result = ending
    if (event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL) ending = false
    return result
  }

  /**
   * Gives [event] (in this layer's pixels) to the portal of its gesture. Call it with every event that the page gets.
   * Returns true when a portal has the gesture.
   */
  fun dispatchToPortal(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_DOWN) {
      // ViewGroup clears its "disallow intercept" flag only in its own dispatchTouchEvent, which this layer skips. A flag
      // left from an earlier scroll stops the next request of the pane at this layer, so the pager never hears it.
      requestDisallowInterceptTouchEvent(false)
      touching = PortalRules.touchTarget(event.x, event.y, shownBoxes(), pageBusy, covers)
    }
    val id = touching ?: return false
    val frame = portals[id]?.frame
    if (frame == null) {
      touching = null
      return false
    }
    send(frame, event)
    if (event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL) touching = null
    return true
  }

  /** Ends the touch in the portal: its views get ACTION_CANCEL, so a widget's button does not fire. */
  fun cancelTouch() {
    val id = touching ?: return
    touching = null
    val frame = portals[id]?.frame ?: return
    val now = android.os.SystemClock.uptimeMillis()
    val cancel = MotionEvent.obtain(now, now, MotionEvent.ACTION_CANCEL, 0f, 0f, 0)
    frame.dispatchTouchEvent(cancel)
    cancel.recycle()
  }

  /** The content of the portal at a point of this layer, and the point in its own pixels, or null. */
  fun contentAt(x: Float, y: Float): Triple<View, Float, Float>? {
    val id = PortalRules.touchTarget(x, y, shownBoxes(), pageBusy, covers) ?: return null
    val portal = portals[id] ?: return null
    val content = portal.frame.getChildAt(0) ?: return null
    return Triple(content, x - portal.box.left, y - portal.box.top)
  }

  private fun send(frame: View, event: MotionEvent) {
    val copy = MotionEvent.obtain(event)
    copy.offsetLocation(-frame.left.toFloat(), -frame.top.toFloat())
    frame.dispatchTouchEvent(copy)
    copy.recycle()
  }

  companion object {
    /** The longest time that a picture covers a portal after a move ([coverMove]). */
    const val COVER_MS = 500L
  }
}
