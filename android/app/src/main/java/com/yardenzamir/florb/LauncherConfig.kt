package com.yardenzamir.florb

import android.content.Context
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * The parts of the launcher configuration that the native side needs: the panes on the page map, one setting and
 * the stored data of launcher panes. JavaScript owns the full schema (`src/config.ts`) and stores it as JSON through
 * [FlorbModule.setConfig]. [LauncherBridge] writes the stored data here directly.
 */
data class LauncherConfig(
  val panes: List<PaneEntry>,
  val swipeDownNotifications: Boolean,
  /** `appData`: the stored data by origin. Each value is a JSON object of keys. Do not change these objects. */
  val appData: Map<String, JSONObject>,
) {

  /** One pane on the page map. Home is at 0, 0; x grows to the right, y grows up. */
  data class PaneEntry(val x: Int, val y: Int, val pane: Pane) {
    val id: String
      get() = pane.id
  }

  fun paneAt(x: Int, y: Int): PaneEntry? = panes.firstOrNull { it.x == x && it.y == y }

  companion object {
    private const val PREFS = "florb"
    private const val KEY = "config"
    const val VERSION = 2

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
        swipeDownNotifications = true,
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
        val entries = (0 until list.length()).map { parsePane(list.getJSONObject(it)) }
        require(entries.any { it.x == 0 && it.y == 0 }) { "The configuration has no Home pane at 0, 0" }
        require(entries.map { it.x to it.y }.toSet().size == entries.size) { "Two panes share a map position" }
        require(entries.map { it.id }.toSet().size == entries.size) { "Two panes share an id" }
        val settings = root.getJSONObject("settings")
        val data = root.getJSONObject("appData")
        val appData = data.keys().asSequence().associateWith { origin -> data.getJSONObject(origin) }
        return LauncherConfig(entries, settings.getBoolean("swipeDownNotifications"), appData)
      } catch (error: JSONException) {
        throw IllegalArgumentException("The configuration is not valid: ${error.message}", error)
      }
    }

    private fun parsePane(value: JSONObject): PaneEntry {
      val at = value.getJSONObject("at")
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
        )
      return PaneEntry(at.getInt("x"), at.getInt("y"), pane)
    }

    private fun JSONArray.strings(): List<String> = (0 until length()).map { getString(it) }
  }
}
