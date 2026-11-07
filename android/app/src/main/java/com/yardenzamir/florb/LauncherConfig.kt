package com.yardenzamir.florb

import android.content.Context
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * The parts of the launcher configuration that the native side needs: the panes on the page map (web pages and Android
 * widget panes) and the stored data
 * of launcher panes. JavaScript owns the full schema (`src/config.ts`) and stores it as JSON through
 * [FlorbModule.setConfig]. [LauncherBridge] writes the stored data here directly.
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

  companion object {
    private const val PREFS = "florb"
    private const val KEY = "config"
    const val VERSION = 2
    /** `DEFAULT_PAGE_DOTS` and `PAGE_DOTS_HOLD_MS` of src/config.ts. */
    val DEFAULT_PAGE_DOTS = PageDots(shown = true, holdMs = 400)
    private val HOLD_MS = 200L..1500L

    /** Used until JavaScript saves the first configuration, and when the stored one cannot be read: an empty Home grid. */
    val FALLBACK =
      LauncherConfig(
        listOf(
          PaneEntry(
            0,
            0,
            Pane("home", "Home", "${Pane.LAUNCHER_ORIGIN}/launcher/grid.html", setOf(Pane.LAUNCHER_HOST), emptySet(), launcher = true),
          )
        ),
        offMap = emptyList(),
        pageDots = DEFAULT_PAGE_DOTS,
        appData = emptyMap(),
      )

    fun readJson(context: Context): String =
      context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "") ?: ""

    fun writeJson(context: Context, json: String) {
      context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, json).apply()
    }

    fun load(context: Context): LauncherConfig {
      val json = readJson(context)
      return if (json.isEmpty()) FALLBACK else parse(json)
    }

    /** Throws [IllegalArgumentException] for a configuration that the launcher cannot show. */
    fun parse(json: String): LauncherConfig {
      try {
        val root = JSONObject(json)
        require(root.getInt("version") == VERSION) { "The configuration is not version $VERSION" }
        val list = root.getJSONArray("panes")
        val parsed = (0 until list.length()).map { parsePane(list.getJSONObject(it)) }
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

    /** A pane and its map cell, or null for an off-map pane (`at: null`). A missing `at` is a broken layout. */
    private fun parsePane(value: JSONObject): Pair<Pair<Int, Int>?, MapPane> {
      require(value.has("at")) { "A pane has no at" }
      val cell = if (value.isNull("at")) null else value.getJSONObject("at").let { it.getInt("x") to it.getInt("y") }
      val grid = value.optJSONObject("appWidgets")
      if (grid != null) {
        return cell to AppWidgetPane(value.getString("id"), value.getString("label"), AppWidgetGrid.fromJson(grid))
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
