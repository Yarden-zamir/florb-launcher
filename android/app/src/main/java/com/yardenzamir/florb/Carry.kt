package com.yardenzamir.florb

import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import org.json.JSONObject

/**
 * A drag that a launcher page hands to Home (README R87, `carryToHome`): an app from the app list follows the finger on
 * Home. From the hand-over until the finger lifts, [Carries] gives every touch of the window to this carry, never
 * to the views, and the carry sends it to Home's page as `carry` events in CSS pixels of that page.
 *
 * [toPage]: a point of the window in CSS pixels of Home's page now (the page can still slide in). [send]: to Home's page.
 */
class Carry(
  private val packageName: String,
  private val toPage: (Float, Float) -> Pair<Double, Double>,
  private val send: (JSONObject) -> Unit,
) {
  enum class Touch { MOVE, UP, CANCEL }

  private var x = 0f
  private var y = 0f
  private var last: Pair<Double, Double>? = null

  /** True after `end` or `cancel`: then the carry sends nothing more. */
  var ended = false
    private set

  fun start(windowX: Float, windowY: Float) {
    x = windowX
    y = windowY
    send(event("start", toPage(x, y)).put("packageName", packageName))
  }

  /** A touch of the window, in window pixels. */
  fun touch(touch: Touch, windowX: Float, windowY: Float) {
    if (ended) return
    x = windowX
    y = windowY
    when (touch) {
      Touch.MOVE -> moved()
      Touch.UP -> {
        ended = true
        send(event("end", toPage(x, y)))
      }
      Touch.CANCEL -> cancel()
    }
  }

  /**
   * Home's page moved under a finger that did not move (the pager slides to Home): the same window point is another
   * point of the page. Sends a move only when it changed.
   */
  fun moved() {
    if (ended) return
    val point = toPage(x, y)
    if (point != last) send(event("move", point))
  }

  /** The system took the touch, the launcher left the screen, or Home's page is gone. */
  fun cancel() {
    if (ended) return
    ended = true
    send(BridgeMessages.event("carry").put("phase", "cancel"))
  }

  private fun event(phase: String, point: Pair<Double, Double>): JSONObject {
    last = point
    return BridgeMessages.event("carry").put("phase", phase).put("x", point.first).put("y", point.second)
  }
}

/**
 * The finger on the launcher's window, and the drag of an app that a page hands to Home (README R87). The launcher gives
 * it every touch first ([takes]).
 */
class Carries(private val launcher: MainActivity) {
  private var carry: Carry? = null
  /** True from a finger down in the window until it lifts: a hand-over after the lift starts no drag. */
  private var fingerDown = false
  /** The newest finger point, in window pixels. */
  private var touchAt = 0f to 0f

  /** True when the drag takes [event], so the views get nothing of it. */
  fun takes(event: MotionEvent): Boolean {
    touchAt = event.x to event.y
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> fingerDown = true
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> fingerDown = false
    }
    val carrying = carry ?: return false
    when (event.actionMasked) {
      MotionEvent.ACTION_MOVE -> carrying.touch(Carry.Touch.MOVE, event.x, event.y)
      MotionEvent.ACTION_UP -> carrying.touch(Carry.Touch.UP, event.x, event.y)
      MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_DOWN -> carrying.cancel()
    }
    if (carrying.ended) carry = null
    // A new finger down after a lost lift starts a touch of its own.
    return event.actionMasked != MotionEvent.ACTION_DOWN
  }

  /**
   * Hands the touch of [source]'s page to Home's page: the views get ACTION_CANCEL (the press in the app list ends, the
   * pager does not swipe), a mini pane closes, the pager shows Home, and the finger goes to Home's page from now on.
   * Answers false when no drag starts.
   */
  fun start(source: Pane, packageName: String): Boolean {
    val home = launcher.config.paneAt(0, 0)?.pane as? Pane
    val homeView = home?.let { launcher.bridgedView(it.id) }
    if (!fingerDown || carry != null || home == null || homeView == null || home.kind != "grid" || home.id == source.id) return false
    val now = SystemClock.uptimeMillis()
    val cancel = MotionEvent.obtain(now, now, MotionEvent.ACTION_CANCEL, touchAt.first, touchAt.second, 0)
    launcher.dispatchToViews(cancel)
    cancel.recycle()
    launcher.closeMiniPane()
    val density = homeView.resources.displayMetrics.density
    val carrying =
      Carry(packageName, { x, y ->
        val origin = IntArray(2)
        homeView.getLocationInWindow(origin)
        ((x - origin[0]) / density).toDouble() to ((y - origin[1]) / density).toDouble()
      }) { event -> launcher.send(home.id, event) }
    carry = carrying
    launcher.showPage(0, 0)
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

  /** Another screen covers the launcher. */
  fun cancel() {
    carry?.cancel()
    carry = null
  }
}
