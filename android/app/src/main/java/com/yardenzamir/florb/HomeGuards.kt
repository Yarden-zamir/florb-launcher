package com.yardenzamir.florb

/**
 * The person presses Home [PRESSES] times within [WINDOW_MS]: the launcher shows its own card with the way to the settings
 * and to another launcher (README R67), whatever the panes do. No Android types: JVM tests (HomeGuardsTest.kt).
 */
class HomePresses {
  private val times = ArrayDeque<Long>()

  /** A press of Home at [now]. True when it is the last one that the card needs. */
  fun press(now: Long): Boolean {
    times.addLast(now)
    while (now - times.first() > WINDOW_MS) times.removeFirst()
    if (times.size < PRESSES) return false
    times.clear()
    return true
  }

  companion object {
    /** Home on Home runs an action (README R27), so a double press must stay free. */
    const val PRESSES = 4
    const val WINDOW_MS = 3000L
  }
}

/**
 * All pages share one renderer process, so a website that crashes it at each load takes Home's grid down each time. After
 * [LIMIT] crashes within [WINDOW_MS] the websites stay closed until the person opens them again. No Android types.
 */
class RendererCrashes {
  private val times = ArrayDeque<Long>()

  /** One crash at [now]; the views of the other panes that end with it do not count again. True when the websites must stay closed. */
  fun crashed(now: Long): Boolean {
    if (times.isEmpty() || now - times.last() > SAME_CRASH_MS) times.addLast(now)
    while (now - times.first() > WINDOW_MS) times.removeFirst()
    if (times.size < LIMIT) return false
    times.clear()
    return true
  }

  companion object {
    const val LIMIT = 3
    const val WINDOW_MS = 60_000L
    const val SAME_CRASH_MS = 500L
  }
}
