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

/**
 * A pane that the phone cannot read (README R67): it shows [problem] in plain words and a button to Launcher
 * settings ([PaneProblemView]), never an empty screen. An Android widget pane that the phone cannot read is one, so
 * the rest of the layout still shows; a layout that the phone cannot read at all shows one as Home. [kind] is the
 * kind that the pane has in the layout. With [retry], a button opens the pane again (README R79).
 */
data class ProblemPane(override val id: String, override val label: String, override val kind: String, val problem: String, val retry: Boolean = false) : MapPane {
  override val launcher: Boolean
    get() = false

  override val onWallpaper: Boolean
    get() = true
}
