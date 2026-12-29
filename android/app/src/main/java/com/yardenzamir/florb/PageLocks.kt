package com.yardenzamir.florb

/**
 * The launcher panes that hold the pager (a drag, an open folder) and that have a layer open for Back, by pane id. No
 * Android types, so JVM tests cover it (PageLocksTest.kt).
 */
class PageLocks {
  private val holds = mutableSetOf<String>()
  private val layers = mutableSetOf<String>()

  fun hold(paneId: String, on: Boolean) {
    if (on) holds.add(paneId) else holds.remove(paneId)
  }

  fun layer(paneId: String, open: Boolean) {
    if (open) layers.add(paneId) else layers.remove(paneId)
  }

  fun holdsPager(paneId: String?): Boolean = paneId in holds

  fun hasLayer(paneId: String): Boolean = paneId in layers

  /** The page's own touches: its portals get none now (README R68). */
  fun busy(paneId: String): Boolean = paneId in holds || paneId in layers

  /**
   * No finger is down any more, or a new one comes down. A hold of a bundled page without an open layer belongs to the
   * finger that pressed: when the page lost that finger (Android cancelled the long press), it never ends the hold and
   * the pager would stick. A website that acts as a launcher keeps its hold: it can mean the whole page. Returns true
   * when a hold ended.
   */
  fun fingerGone(bundled: Set<String>): Boolean = holds.removeAll { it in bundled && it !in layers }

  fun forget(paneId: String) {
    holds.remove(paneId)
    layers.remove(paneId)
  }
}
