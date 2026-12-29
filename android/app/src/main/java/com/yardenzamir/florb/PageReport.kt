package com.yardenzamir.florb

import org.json.JSONException
import org.json.JSONObject

/**
 * What the page of a pane tells [PaneView]: the messages of `assets/pane/report.js` and `picker.js`. The only thing that
 * a website without the launcher bridge can say. No Android types, so JVM tests cover it (PageReportTest.kt).
 */
sealed interface PageReport {
  /** The areas that scroll, in CSS pixels of a viewport [width] CSS pixels wide. */
  data class Scroll(val width: Double, val areas: List<Area>) : PageReport

  /** The CSS colour of `<meta name="theme-color">`, or ''. */
  data class Theme(val color: String) : PageReport

  /** The content of `<meta name="florb-glance">`, or '' (README R74). */
  data class Glance(val text: String) : PageReport

  /** Picker mode selected an element: its CSS selector, a short description and its size. */
  data class Picked(val selector: String, val label: String, val size: String) : PageReport

  /** The frame [frame] of the page starts or stops to play sound ([PageSound]). */
  data class Sound(val frame: String, val playing: Boolean) : PageReport

  /** [takes]: by [LauncherPager.Direction.ordinal], the content can still move with a finger in that direction. */
  data class Area(val left: Double, val top: Double, val right: Double, val bottom: Double, val takes: List<Boolean>)

  companion object {
    private const val MAX_AREAS = 64
    private const val TEXT_LIMIT = 64 * 1024

    /**
     * The report of a message, or null for one that does not read. Only the main frame of the page reports more
     * than its sound: a frame of another site (an ad) could claim every swipe, change the bars or name an element to hide.
     */
    fun parse(text: String?, isMainFrame: Boolean): PageReport? {
      if (text == null || text.length > TEXT_LIMIT) return null
      return try {
        val json = JSONObject(text)
        val type = json.getString("type")
        if (type == "sound") return Sound(json.getString("frame").take(20), json.getBoolean("playing"))
        if (!isMainFrame) return null
        when (type) {
          "scroll" -> {
            val list = json.getJSONArray("areas")
            Scroll(json.getDouble("width"), (0 until minOf(list.length(), MAX_AREAS)).map { index ->
              val item = list.getJSONArray(index)
              Area(item.getDouble(0), item.getDouble(1), item.getDouble(2), item.getDouble(3), List(4) { item.getInt(4 + it) == 1 })
            })
          }
          "theme" -> Theme(json.getString("color"))
          "glance" -> Glance(json.getString("text"))
          "picked" -> Picked(json.getString("selector").take(500), json.getString("label").take(80), json.getString("size").take(40))
          else -> null
        }
      } catch (_: JSONException) {
        null
      }
    }
  }
}
