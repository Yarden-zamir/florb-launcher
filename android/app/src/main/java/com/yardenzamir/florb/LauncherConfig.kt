package com.yardenzamir.florb

import android.content.Context
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * The parts of the launcher configuration that the native side needs: the panes on the page map (web pages and Android
 * widget panes) and the stored data of launcher panes. JavaScript owns the full schema (`src/config.ts`). [LayoutStore]
 * stores the JSON and is the only writer of it (README R88).
 */
data class LauncherConfig(
  /** The panes on the page map. */
  val panes: List<PaneEntry>,
  /** The panes without a map cell (README R56): they show only as a mini pane ([MiniPane]). */
  val offMap: List<MapPane>,
  /** `settings.pageDots` of src/config.ts. */
  val pageDots: PageDots,
  /** `appData`: the stored data by origin. Each value is a JSON object of keys. Do not change these objects. */
  val appData: Map<String, JSONObject>,
  /**
   * False when the phone has no layout it can read: none yet ([FALLBACK]), or a stored one that it cannot read
   * ([unreadable]). Then nothing leaves the phone because a pane seems gone, for example the widgets of a pane.
   */
  val complete: Boolean = true,
) {

  /** One pane on the page map. Home is at 0, 0; x grows to the right, y grows up. */
  data class PaneEntry(val x: Int, val y: Int, val pane: MapPane) {
    val id: String
      get() = pane.id
  }

  fun paneAt(x: Int, y: Int): PaneEntry? = panes.firstOrNull { it.x == x && it.y == y }

  /** Every pane of the layout: on the map, then off it. */
  val allPanes: List<MapPane>
    get() = panes.map { it.pane } + offMap

  fun pane(id: String): MapPane? = allPanes.firstOrNull { it.id == id }

  fun entry(id: String): PaneEntry? = panes.firstOrNull { it.id == id }

  data class PageDots(val shown: Boolean, val holdMs: Long)

  /**
   * What safe mode shows (README R80): the Home pane alone when it is the bundled grid, else the empty Home grid of
   * [FALLBACK]. The stored data stays, so the grid shows its apps. Not [complete]: nothing leaves the phone because a
   * pane seems gone, for example the widgets of an Android widget pane.
   */
  fun safe(): LauncherConfig {
    val home = (paneAt(0, 0)?.pane as? Pane)?.takeIf { it.bundled && it.url == FALLBACK_GRID }
    return LauncherConfig(listOf(PaneEntry(0, 0, home ?: FALLBACK.panes.single().pane)), emptyList(), pageDots, appData, complete = false)
  }

  /** Each website and web widget shows [problem] and a button in its place; the bundled pages and Android widgets stay (README R79). */
  fun withoutWebsites(problem: String): LauncherConfig {
    fun closed(pane: MapPane) = if (pane is Pane && !pane.bundled) ProblemPane(pane.id, pane.label, pane.kind, problem, retry = true) else pane
    return copy(panes = panes.map { it.copy(pane = closed(it.pane)) }, offMap = offMap.map(::closed))
  }

  companion object {
    const val VERSION = 2
    /** `DEFAULT_PAGE_DOTS` and `PAGE_DOTS_HOLD_MS` of src/config.ts. */
    val DEFAULT_PAGE_DOTS = PageDots(shown = true, holdMs = 400)
    private val HOLD_MS = 200L..1500L
    /** The shape of `appWidgets` before the cell grid (README R59). */
    private const val OLD_WIDGET_PANE =
      "The pane has the layout of Florb 2.9 or earlier: a list of widgets, not a cell grid. Convert the layout once with bin/florb-remote.mjs convert-widget-grid (docs/remote.md)."

    private const val FALLBACK_GRID = "${Pane.LAUNCHER_ORIGIN}/launcher/grid.html"

    /** Used until JavaScript saves the first configuration, and when the stored one cannot be read: an empty Home grid. */
    val FALLBACK =
      LauncherConfig(
        listOf(
          PaneEntry(
            0,
            0,
            Pane("home", "Home", FALLBACK_GRID, setOf(Pane.LAUNCHER_HOST), emptySet(), launcher = true),
          )
        ),
        offMap = emptyList(),
        pageDots = DEFAULT_PAGE_DOTS,
        appData = emptyMap(),
        complete = false,
      )

    /** A stored layout that the phone cannot read: Home says so ([ProblemPane]), never an empty Home (README R67). */
    fun unreadable(reason: String): LauncherConfig =
      LauncherConfig(
        listOf(PaneEntry(0, 0, ProblemPane("home", "Home", "grid", "Florb cannot read the launcher layout, so it cannot show Home or the other panes.\n\n$reason"))),
        offMap = emptyList(),
        pageDots = DEFAULT_PAGE_DOTS,
        appData = emptyMap(),
        complete = false,
      )

    fun load(context: Context): LauncherConfig = forDisplay(LayoutStore.readJson(context))

    /**
     * The stored layout [json] as the launcher shows it. Never throws: an Android widget pane that the phone cannot read
     * becomes a [ProblemPane], and a layout that it cannot read at all becomes [unreadable]. Use [parse] to check a
     * layout before it is stored.
     */
    fun forDisplay(json: String): LauncherConfig {
      if (json.isEmpty()) return FALLBACK
      return try {
        parse(json, problemPanes = true)
      } catch (error: IllegalArgumentException) {
        unreadable(error.message ?: "The layout is not valid.")
      }
    }

    /** Throws [IllegalArgumentException] for a configuration that the launcher cannot show. */
    fun parse(json: String): LauncherConfig = parse(json, problemPanes = false)

    private fun parse(json: String, problemPanes: Boolean): LauncherConfig {
      try {
        val root = JSONObject(json)
        require(root.getInt("version") == VERSION) { "The configuration is not version $VERSION" }
        val list = root.getJSONArray("panes")
        val parsed = (0 until list.length()).map { parsePane(list.getJSONObject(it), problemPanes) }
        val entries = parsed.mapNotNull { (cell, pane) -> cell?.let { PaneEntry(it.first, it.second, pane) } }
        val offMap = parsed.filter { it.first == null }.map { it.second }
        require(entries.any { it.x == 0 && it.y == 0 }) { "The configuration has no Home pane at 0, 0" }
        require(entries.map { it.x to it.y }.toSet().size == entries.size) { "Two panes share a map position" }
        require(parsed.map { it.second.id }.toSet().size == parsed.size) { "Two panes share an id" }
        val data = root.getJSONObject("appData")
        val appData = data.keys().asSequence().associateWith { origin -> data.getJSONObject(origin) }
        val dots = root.getJSONObject("settings").optJSONObject("pageDots")
        val pageDots =
          if (dots == null) DEFAULT_PAGE_DOTS
          else PageDots(dots.getBoolean("shown"), dots.getLong("holdMs").also { require(it in HOLD_MS) { "settings.pageDots.holdMs is out of range" } })
        return LauncherConfig(entries, offMap, pageDots, appData)
      } catch (error: JSONException) {
        throw IllegalArgumentException("The configuration is not valid: ${error.message}", error)
      }
    }

    /**
     * A pane and its map cell, or null for an off-map pane (`at: null`). A missing `at` is a broken layout. With
     * [problemPanes], an Android widget pane that the phone cannot read becomes a [ProblemPane].
     */
    private fun parsePane(value: JSONObject, problemPanes: Boolean): Pair<Pair<Int, Int>?, MapPane> {
      require(value.has("at")) { "A pane has no at" }
      val cell = if (value.isNull("at")) null else value.getJSONObject("at").let { it.getInt("x") to it.getInt("y") }
      if (value.has("appWidgets")) {
        val id = value.getString("id")
        val label = value.getString("label")
        return try {
          val grid = value.get("appWidgets")
          require(grid !is JSONArray) { OLD_WIDGET_PANE }
          require(grid is JSONObject) { "appWidgets is not a cell grid" }
          cell to AppWidgetPane(id, label, AppWidgetGrid.fromJson(grid))
        } catch (error: IllegalArgumentException) {
          if (!problemPanes) throw error
          cell to ProblemPane(id, label, "appWidgets", "Florb cannot read the Android widget pane \"$label\". Its widgets stay on this phone.\n\n${error.message}")
        }
      }
      val widget = value.optJSONObject("widget")
      if (widget != null) {
        val parsed = Widget(widget.getString("html"), widget.getJSONArray("hosts").strings())
        return cell to Pane.widgetPane(value.getString("id"), value.getString("label"), parsed)
      }
      val pane =
        Pane(
          id = value.getString("id"),
          label = value.getString("label"),
          url = value.getString("url"),
          appHosts = value.getJSONArray("appHosts").strings().map { it.lowercase() }.toSet(),
          signInHosts = value.getJSONArray("signInHosts").strings().map { it.lowercase() }.toSet(),
          desktopMode = value.getBoolean("desktopMode"),
          hiddenElements = value.getJSONArray("hiddenElements").strings(),
          launcher = value.getBoolean("launcher"),
          css = if (value.has("css")) value.getString("css") else "",
          script = if (value.has("script")) value.getString("script") else "",
        )
      return cell to pane
    }

    private fun JSONArray.strings(): List<String> = (0 until length()).map { getString(it) }
  }
}
