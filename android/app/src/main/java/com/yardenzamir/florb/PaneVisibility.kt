package com.yardenzamir.florb

/** `visible` of a launcher pane (protocol.ts), without Android types, so JVM tests cover it (StartScriptsTest.kt). */
object PaneVisibility {
  /** Portals never form a loop (PortalRules.assign); the depth only guards against a mistake there. */
  const val PORTAL_DEPTH = 8

  /**
   * True when the person sees the pane [paneId]: it is in the mini pane ([mini]), or in a portal ([portalHosts]: the
   * grid of each pane that a portal shows) of a pane that the person sees, or else the pane of the current page
   * ([current]). A pane that a portal shows has left its map cell (README R68). Never while another app or the lock screen
   * covers the launcher (not [inFront]): the page then stops its clocks and reads.
   */
  fun shown(paneId: String, current: String?, mini: String?, portalHosts: Map<String, String>, inFront: Boolean): Boolean {
    if (!inFront) return false
    var at = paneId
    repeat(PORTAL_DEPTH) {
      if (at == mini) return true
      at = portalHosts[at] ?: return at == current
    }
    return false
  }
}
