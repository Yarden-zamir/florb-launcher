package com.yardenzamir.florb

/** `visible` of a launcher pane (protocol.ts), without Android types, so JVM tests cover it (PaneVisibilityTest.kt). */
object PaneVisibility {
  /** True when the person sees the pane [paneId]: it is the pane of the current page ([current]) or in the mini pane ([mini]). */
  fun shown(paneId: String, current: String?, mini: String?): Boolean = paneId == current || paneId == mini
}
