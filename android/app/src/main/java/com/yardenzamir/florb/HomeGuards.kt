package com.yardenzamir.florb

/**
 * True for the event that makes [count] of them within [windowMs]; then it counts again from none. Events closer than
 * [apartMs] are one. No Android types: JVM tests (HomeGuardsTest.kt).
 */
class Burst(private val count: Int, private val windowMs: Long, private val apartMs: Long = 0) {
  private val times = ArrayDeque<Long>()

  fun hit(now: Long): Boolean {
    if (times.isEmpty() || now - times.last() >= apartMs) times.addLast(now)
    while (now - times.first() > windowMs) times.removeFirst()
    if (times.size < count) return false
    times.clear()
    return true
  }

  companion object {
    /** Presses of Home that open the way to the settings (README R67). A double press runs an action (README R27). */
    fun homePresses() = Burst(count = 4, windowMs = 3_000)

    /**
     * Crashes of the renderer process, which all pages share: a website that crashes it at each load takes Home down each
     * time (README R79). The views of the other panes that end with it are the same crash.
     */
    fun rendererCrashes() = Burst(count = 3, windowMs = 60_000, apartMs = 500)
  }
}
