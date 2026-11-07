package com.yardenzamir.florb

/** What one cell of the page map shows: a web page ([Pane], in a [PaneView]) or Android widgets ([AppWidgetPane]). */
sealed interface MapPane {
  val id: String
  val label: String
  /** True for a pane that gets the launcher bridge. */
  val launcher: Boolean
  /** True for a pane that draws on the wallpaper. */
  val onWallpaper: Boolean
  /** `PaneKind` of protocol.ts. */
  val kind: String
}

/**
 * An Android widget pane (README R44, R59): real Android app widgets on a native cell grid ([AppWidgetPaneView]).
 * [grid] holds the boxes with their providers (`package/class`). The widget ids belong to this phone ([AppWidgets]
 * keeps them).
 */
data class AppWidgetPane(override val id: String, override val label: String, val grid: AppWidgetGrid) : MapPane {
  override val launcher: Boolean
    get() = false

  override val onWallpaper: Boolean
    get() = true

  override val kind: String
    get() = "appWidgets"
}
