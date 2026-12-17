package com.yardenzamir.florb

import org.json.JSONObject

/**
 * A drag that a launcher page hands to Home (README R87, `carryToHome`): an app from the app list follows the finger on
 * Home. From the hand-over until the finger lifts, [MainActivity] gives every touch of the window to this carry, never
 * to the views, and the carry sends it to Home's page as `carry` events in CSS pixels of that page.
 *
 * [toPage]: a point of the window in CSS pixels of Home's page now (the page can still slide in). [send]: to Home's page.
 */
class Carry(
  val homeId: String,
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
