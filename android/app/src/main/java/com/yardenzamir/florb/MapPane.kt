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
 * An Android widget pane (README R44): real Android app widgets in a native column ([AppWidgetPaneView]). [providers]
 * is the layout's hint of what the column holds (`package/class`, top to bottom). The widget ids belong to this phone
 * ([AppWidgets] keeps them).
 */
data class AppWidgetPane(override val id: String, override val label: String, val providers: List<String>) : MapPane {
  override val launcher: Boolean
    get() = false

  override val onWallpaper: Boolean
    get() = true

  override val kind: String
    get() = "appWidgets"

  init {
    require(providers.size <= AppWidgetSlots.LIMIT) { "Pane '$id' has more than ${AppWidgetSlots.LIMIT} Android widgets" }
    providers.forEach { require(AppWidgetSlots.isProviderName(it)) { "Pane '$id' has a bad Android widget provider name" } }
  }
}
