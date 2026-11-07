package com.yardenzamir.florb

import org.json.JSONArray
import org.json.JSONObject

/**
 * Pure rules of the Android widget pane (README R44), free of Android views so JVM tests cover them: which widget shows
 * in which place, the sizes, and the format of the widgets that this phone keeps.
 */
object AppWidgetSlots {
  /** The same as `APP_WIDGETS_LIMIT` in src/config.ts. */
  const val LIMIT = 20
  /** One cell of Android's widget size guideline (`70 × n − 30` dp for n cells): the step of Taller and Shorter. */
  const val CELL_DP = 70
  /** The space between two widgets in the column. */
  const val GAP_DP = 8

  /** A widget that this phone holds: Android's widget id, its provider (`package/class`) and its height. */
  data class Local(val appWidgetId: Int, val provider: String, val heightDp: Int) {
    init {
      require(isProviderName(provider)) { "A stored widget has a bad provider name" }
      require(heightDp > 0) { "A stored widget has no height" }
    }
  }

  /** One place of the column. */
  sealed interface Slot {
    val provider: String

    /** A real widget on this phone. */
    data class Bound(val widget: Local) : Slot {
      override val provider: String
        get() = widget.provider
    }

    /** A provider of the layout with no widget on this phone (a new phone, a reinstall): "Tap to add … again". */
    data class Missing(override val provider: String) : Slot
  }

  /**
   * The column: the layout's providers [hints] in their order, each with the first unused widget of this phone of that
   * provider, else [Slot.Missing]. Widgets of this phone that no hint names come last, so a layout from elsewhere never
   * drops a widget that the person set up here.
   */
  fun slots(hints: List<String>, local: List<Local>): List<Slot> {
    val unused = local.toMutableList()
    val placed =
      hints.map { provider ->
        val index = unused.indexOfFirst { it.provider == provider }
        if (index < 0) Slot.Missing(provider) else Slot.Bound(unused.removeAt(index))
      }
    return placed + unused.map { Slot.Bound(it) }
  }

  /** The widgets that this phone keeps for [slots], in column order, so [slots] gives the same column again. */
  fun localOf(slots: List<Slot>): List<Local> = slots.filterIsInstance<Slot.Bound>().map { it.widget }

  /** The providers that the layout keeps for [slots]. */
  fun hintsOf(slots: List<Slot>): List<String> = slots.map { it.provider }

  /** The size rules of a provider, in dp. A max of 0 means no limit. */
  data class Rules(
    val minHeightDp: Int,
    /** `AppWidgetProviderInfo.targetCellHeight` (Android 12 and later), 0 when the provider gives none. */
    val targetCells: Int,
    val minResizeHeightDp: Int,
    val maxResizeHeightDp: Int,
    val resizesVertically: Boolean,
    val maxResizeWidthDp: Int,
  )

  /** The height that the provider asks for: its target cells, at least its minimum height. */
  fun defaultHeight(rules: Rules): Int {
    val target = if (rules.targetCells > 0) CELL_DP * rules.targetCells - 30 else 0
    return maxOf(rules.minHeightDp, target, 1)
  }

  /** The heights that the widget allows. A widget that does not resize vertically has only its default height. */
  fun heights(rules: Rules): IntRange {
    val default = defaultHeight(rules)
    if (!rules.resizesVertically) return default..default
    val low = (if (rules.minResizeHeightDp > 0) rules.minResizeHeightDp else rules.minHeightDp).coerceIn(1, default)
    val high = if (rules.maxResizeHeightDp > 0) maxOf(rules.maxResizeHeightDp, default) else Int.MAX_VALUE
    return low..high
  }

  /** The free height of a column of [availableDp] that holds widgets of [heightsDp], with the gap before a new widget. */
  fun freeHeight(heightsDp: List<Int>, availableDp: Int): Int = availableDp - heightsDp.sum() - GAP_DP * heightsDp.size

  /**
   * The height for a new widget in [freeDp] of free space: its default height, else the most that fits when the widget
   * can be that short. Null: it does not fit.
   */
  fun placeHeight(rules: Rules, freeDp: Int): Int? {
    val range = heights(rules)
    val height = minOf(defaultHeight(rules), freeDp)
    return if (height >= range.first) height else null
  }

  /**
   * The height one cell taller ([cells] = 1) or shorter (-1), within the widget's heights and the free space, or null
   * when it cannot change.
   */
  fun resized(rules: Rules, currentDp: Int, cells: Int, freeDp: Int): Int? {
    val range = heights(rules)
    val wanted = (currentDp + cells * CELL_DP).coerceIn(range.first, range.last)
    val next = if (cells > 0) minOf(wanted, currentDp + maxOf(freeDp, 0)) else wanted
    return if (next == currentDp) null else next
  }

  /** The width of a widget in a column of [columnDp]: all of it, unless the provider has a smaller maximum. */
  fun width(rules: Rules, columnDp: Int): Int = if (rules.maxResizeWidthDp > 0) minOf(columnDp, rules.maxResizeWidthDp) else columnDp

  /** The same rule as `isProviderName` in src/config.ts. */
  fun isProviderName(value: String): Boolean {
    val parts = value.split('/')
    fun nameChar(char: Char) = char in 'a'..'z' || char in 'A'..'Z' || char in '0'..'9' || char == '.' || char == '_' || char == '$'
    return value.length <= 300 && parts.size == 2 && parts.all { part -> part.isNotEmpty() && part.all(::nameChar) }
  }

  fun toJson(widgets: List<Local>): String =
    JSONArray(widgets.map { JSONObject().put("id", it.appWidgetId).put("provider", it.provider).put("heightDp", it.heightDp) }).toString()

  /** Throws [IllegalArgumentException] for text that [toJson] did not write. */
  fun fromJson(json: String): List<Local> =
    try {
      val list = JSONArray(json)
      (0 until list.length()).map { index ->
        val item = list.getJSONObject(index)
        Local(item.getInt("id"), item.getString("provider"), item.getInt("heightDp"))
      }
    } catch (error: org.json.JSONException) {
      throw IllegalArgumentException("The stored Android widgets cannot be read: ${error.message}", error)
    }
}
