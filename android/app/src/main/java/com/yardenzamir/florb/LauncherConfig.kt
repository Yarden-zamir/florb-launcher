package com.yardenzamir.florb

import android.content.Context
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * The parts of the launcher configuration that the native side needs. JavaScript owns the full schema
 * (`src/config.ts`) and stores it as JSON through [FlorbModule.setConfig].
 */
data class LauncherConfig(val pages: List<PageEntry>, val swipeDownNotifications: Boolean) {

  /** One page of the map. Home is at 0, 0; x grows to the right, y grows up. */
  data class PageEntry(val id: String, val x: Int, val y: Int, val kind: Kind, val site: SitePage?) {
    enum class Kind { GRID, DRAWER, SITE }
  }

  fun pageAt(x: Int, y: Int): PageEntry? = pages.firstOrNull { it.x == x && it.y == y }

  companion object {
    private const val PREFS = "florb"
    private const val KEY = "config"

    /** Used until JavaScript saves the first configuration: Home only. */
    val FALLBACK =
      LauncherConfig(listOf(PageEntry("home", 0, 0, PageEntry.Kind.GRID, null)), swipeDownNotifications = true)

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
        val pages = root.getJSONArray("pages")
        val entries = (0 until pages.length()).map { parsePage(pages.getJSONObject(it)) }
        require(entries.any { it.x == 0 && it.y == 0 }) { "The configuration has no Home page at 0, 0" }
        require(entries.map { it.x to it.y }.toSet().size == entries.size) { "Two pages share a map position" }
        require(entries.map { it.id }.toSet().size == entries.size) { "Two pages share an id" }
        val settings = root.optJSONObject("settings")
        return LauncherConfig(entries, settings?.optBoolean("swipeDownNotifications", true) ?: true)
      } catch (error: JSONException) {
        throw IllegalArgumentException("The configuration is not valid: ${error.message}", error)
      }
    }

    private fun parsePage(page: JSONObject): PageEntry {
      val id = page.getString("id")
      val at = page.getJSONObject("at")
      val kind =
        when (val name = page.getString("kind")) {
          "grid" -> PageEntry.Kind.GRID
          "drawer" -> PageEntry.Kind.DRAWER
          "site" -> PageEntry.Kind.SITE
          else -> throw IllegalArgumentException("Unknown page kind '$name'")
        }
      val site =
        if (kind == PageEntry.Kind.SITE) {
          SitePage(
            id = id,
            label = page.getString("label"),
            url = page.getString("url"),
            appHosts = page.getJSONArray("appHosts").strings().map { it.lowercase() }.toSet(),
            signInHosts = page.getJSONArray("signInHosts").strings().map { it.lowercase() }.toSet(),
            desktopMode = page.optBoolean("desktopMode", false),
            hiddenElements = page.optJSONArray("hiddenElements")?.strings().orEmpty(),
          )
        } else null
      return PageEntry(id, at.getInt("x"), at.getInt("y"), kind, site)
    }

    private fun JSONArray.strings(): List<String> = (0 until length()).map { getString(it) }
  }
}
