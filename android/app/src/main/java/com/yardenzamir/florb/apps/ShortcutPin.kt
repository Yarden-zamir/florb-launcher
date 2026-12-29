package com.yardenzamir.florb.apps

import org.json.JSONArray
import org.json.JSONObject

/**
 * The tile of a shortcut that an app pins ("Add to Home screen"): a `ShortcutTile` of web/launcher/src/model.ts at the
 * first free cell, like `addTile` of web/launcher/src/grid.ts. No Android types, so JVM tests cover it.
 */
object ShortcutPin {
  /** The same as `TILE_LIMITS` in model.ts. */
  const val LABEL_LIMIT = 200
  const val ID_LIMIT = 500

  /** What to write: the key of a grid pane, and its data with the new tile. */
  data class Placed(val paneId: String, val value: JSONObject)

  /**
   * Places the tile on the first grid of [panes] with room. [data] is the stored data of the launcher pages. Null when
   * all are full. Throws [org.json.JSONException] for data that does not read: then nothing may be written over it.
   */
  fun place(data: JSONObject?, panes: List<String>, itemId: String, key: String, shortcutId: String, label: String): Placed? {
    require(shortcutId.length in 1..ID_LIMIT) { "The shortcut has no usable id" }
    // The sizes of `DEFAULT_GRID` until the person changes a grid setting.
    val grid = data?.optJSONObject("grid")
    val columns = grid?.getInt("columns") ?: 5
    val rows = grid?.getInt("rows") ?: 7
    for (pane in panes) {
      val stored = data?.takeIf { it.has("pane:$pane") }?.getJSONObject("pane:$pane")
      val next = if (stored == null) JSONObject().put("items", JSONArray()) else JSONObject(stored.toString())
      val items = next.getJSONArray("items")
      val taken = (0 until items.length()).map { items.getJSONObject(it) }.map { Box(it.getInt("col"), it.getInt("row"), it.getInt("w"), it.getInt("h")) }
      val cell = (0 until rows * columns).firstOrNull { index -> taken.none { it.covers(index % columns, index / columns) } } ?: continue
      val tile = JSONObject().put("kind", "shortcut").put("packageName", key).put("shortcutId", shortcutId).put("label", label.take(LABEL_LIMIT))
      items.put(JSONObject().put("id", itemId).put("col", cell % columns).put("row", cell / columns).put("w", 1).put("h", 1).put("tile", tile))
      return Placed(pane, next)
    }
    return null
  }

  private data class Box(val col: Int, val row: Int, val w: Int, val h: Int) {
    fun covers(x: Int, y: Int) = x in col until col + w && y in row until row + h
  }
}
