package com.yardenzamir.florb

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.roundToInt

/** Cells `col`, `row` (0 is the top left) and `w` × `h` of a box on an Android widget grid. */
data class Span(val col: Int, val row: Int, val w: Int, val h: Int) {
  fun overlaps(other: Span): Boolean = col < other.col + other.w && other.col < col + w && row < other.row + other.h && other.row < row + h

  fun inside(columns: Int, rows: Int): Boolean = col >= 0 && row >= 0 && w >= 1 && h >= 1 && col + w <= columns && row + h <= rows
}

/**
 * One box of the grid. [widgets] are provider names (`package/class`); more than one is a stack, the first on top.
 * [padding] and [radiusDp] are null when the box takes the grid's value.
 */
data class WidgetBox(val id: String, val span: Span, val widgets: List<String>, val padding: Boolean? = null, val radiusDp: Int? = null) {
  init {
    require(id.length in AppWidgetGrid.ID_LENGTH) { "A widget box has a bad id" }
    require(widgets.size in AppWidgetGrid.STACK) { "Box '$id' holds ${widgets.size} widgets" }
    require(widgets.all(AppWidgetGrid::isProviderName)) { "Box '$id' has a bad Android widget provider name" }
    require(radiusDp == null || radiusDp in AppWidgetGrid.RADIUS_DP) { "Box '$id' has a bad corner radius" }
  }
}

/** The background of a whole Android widget pane (README R73): `background` of src/appWidgetGrid.ts. */
sealed interface PaneBackground {
  /** The colour of the launcher's cards and menus; a light card on a light wallpaper. */
  data object Card : PaneBackground

  /** [text] is `#RRGGBBAA` as the layout holds it, so the layout keeps its text through the phone. */
  data class Color(val text: String) : PaneBackground {
    init {
      require(isColor(text)) { "The background colour is not #RRGGBBAA" }
    }

    /** The colour as Android's `0xAARRGGBB`. */
    val argb: Int
      get() {
        val rgba = text.substring(1).toLong(16)
        return ((rgba and 0xFF) shl 24 or (rgba ushr 8)).toInt()
      }
  }

  companion object {
    /** The same rule as `isPaneColor` in src/appWidgetGrid.ts. */
    fun isColor(value: String): Boolean = value.length == 9 && value[0] == '#' && value.substring(1).all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }

    fun parse(value: String): PaneBackground = if (value == "card") Card else Color(value)

    fun toJson(value: PaneBackground): String =
      when (value) {
        Card -> "card"
        is Color -> value.text
      }
  }
}

/**
 * The cell grid of an Android widget pane (README R44, R59): `appWidgets` of src/config.ts, with the same rules as
 * src/appWidgetGrid.ts. Pure, so JVM tests cover the maths: places, overlap, snapping and resize limits in cells.
 */
data class AppWidgetGrid(
  val columns: Int,
  /** All rows. More rows than [screenRows]: the pane scrolls. */
  val rows: Int,
  /** The rows on one screen height: the cell height comes from it. */
  val screenRows: Int,
  val gapDp: Int,
  val marginDp: Int,
  /** Android's default widget padding. False: a widget fills its box. */
  val padding: Boolean,
  /** The corner radius that clips each box, 0 for none. */
  val radiusDp: Int,
  val boxes: List<WidgetBox>,
  /** Null: no background, the wallpaper shows. */
  val background: PaneBackground? = null,
) {
  init {
    require(columns in COLUMNS && rows in ROWS && screenRows in 1..rows) { "The widget grid has a bad size" }
    require(gapDp in GAP_DP && marginDp in MARGIN_DP && radiusDp in RADIUS_DP) { "The widget grid has a bad gap, margin or radius" }
    require(boxes.size <= ITEMS_LIMIT) { "The widget grid has more than $ITEMS_LIMIT boxes" }
    require(boxes.map { it.id }.toSet().size == boxes.size) { "Two widget boxes share an id" }
    boxes.forEachIndexed { index, box ->
      require(box.span.inside(columns, rows)) { "Box '${box.id}' leaves the grid" }
      require(boxes.take(index).none { it.span.overlaps(box.span) }) { "Box '${box.id}' covers another box" }
    }
  }

  fun box(id: String): WidgetBox? = boxes.firstOrNull { it.id == id }

  /**
   * The empty cell for a long press at [x], [y] (the units of [metrics]) that adds a widget: the free cell under the
   * finger, else the nearest free cell one gap away (the finger is in a gap or a margin). Null on a box, or with no
   * free cell that near.
   */
  fun emptyCellAt(metrics: Metrics, x: Float, y: Float): Pair<Int, Int>? {
    val reach = maxOf(metrics.gap, 1f)
    val steps = listOf(0f, -reach, reach)
    val near = steps.flatMap { dx -> steps.mapNotNull { dy -> metrics.cellAt(x + dx, y + dy, columns, rows) } }.distinct()
    return near
      .filter { (col, row) -> fits(Span(col, row, 1, 1)) }
      .minByOrNull { (col, row) -> kotlin.math.hypot(metrics.left(col) + metrics.cellWidth / 2 - x, metrics.top(row) + metrics.cellHeight / 2 - y) }
  }

  fun paddingOf(box: WidgetBox): Boolean = box.padding ?: padding

  fun radiusOf(box: WidgetBox): Int = box.radiusDp ?: radiusDp

  /** True when [span] is inside the grid and covers no box other than [except]. */
  fun fits(span: Span, except: String? = null): Boolean = span.inside(columns, rows) && boxes.none { it.id != except && it.span.overlaps(span) }

  /** The free place of [w] × [h] whose top left is nearest to [col], [row], or null when none is free. */
  fun nearestFree(col: Int, row: Int, w: Int, h: Int): Span? {
    var best: Span? = null
    var bestDistance = Int.MAX_VALUE
    for (top in 0..rows - h) {
      for (left in 0..columns - w) {
        val distance = kotlin.math.abs(left - col) + kotlin.math.abs(top - row)
        val span = Span(left, top, w, h)
        if (distance < bestDistance && fits(span)) {
          best = span
          bestDistance = distance
        }
      }
    }
    return best
  }

  fun with(box: WidgetBox): AppWidgetGrid = copy(boxes = if (box(box.id) == null) boxes + box else boxes.map { if (it.id == box.id) box else it })

  fun without(id: String): AppWidgetGrid = copy(boxes = boxes.filter { it.id != id })

  /** A box id that this grid does not use. */
  fun newId(): String = generateSequence(boxes.size + 1) { it + 1 }.map { "w$it" }.first { box(it) == null }

  fun toJson(): JSONObject =
    JSONObject()
      .put("columns", columns)
      .put("rows", rows)
      .put("screenRows", screenRows)
      .put("gap", gapDp)
      .put("margin", marginDp)
      .put("padding", padding)
      .put("radius", radiusDp)
      .also { json -> background?.let { json.put("background", PaneBackground.toJson(it)) } }
      .put(
        "items",
        JSONArray(
          boxes.map { box ->
            JSONObject().put("id", box.id).put("col", box.span.col).put("row", box.span.row).put("w", box.span.w).put("h", box.span.h).put("widgets", JSONArray(box.widgets)).also { item ->
              box.padding?.let { item.put("padding", it) }
              box.radiusDp?.let { item.put("radius", it) }
            }
          }
        ),
      )

  /**
   * The cell sizes of a grid in a viewport of [width] × [height]: one unit (pixels or dp) for every value. The grid is
   * [columns] wide and [screenRows] high in the viewport.
   */
  data class Metrics(val cellWidth: Float, val cellHeight: Float, val gap: Float, val margin: Float) {
    fun left(col: Int): Float = margin + col * (cellWidth + gap)

    fun top(row: Int): Float = margin + row * (cellHeight + gap)

    fun width(w: Int): Float = w * cellWidth + (w - 1) * gap

    fun height(h: Int): Float = h * cellHeight + (h - 1) * gap

    /** The box of [span], with whole edges, so two boxes keep the same gap however the cells round. */
    fun box(span: Span): Box {
      val left = left(span.col).roundToInt()
      val top = top(span.row).roundToInt()
      return Box(left, top, (left(span.col) + width(span.w)).roundToInt(), (top(span.row) + height(span.h)).roundToInt())
    }

    /** The height of all [rows]. */
    fun contentHeight(rows: Int): Float = 2 * margin + height(rows)

    /** The cell under [x], [y], or null in the margins or a gap past the last cell. */
    fun cellAt(x: Float, y: Float, columns: Int, rows: Int): Pair<Int, Int>? {
      val col = floor((x - margin) / (cellWidth + gap)).toInt()
      val row = floor((y - margin) / (cellHeight + gap)).toInt()
      return if (col in 0 until columns && row in 0 until rows) col to row else null
    }

    /** The top-left cell for a box of [w] × [h] whose top left is at [x], [y]: the nearest cell, inside the grid. */
    fun snap(x: Float, y: Float, w: Int, h: Int, columns: Int, rows: Int): Pair<Int, Int> =
      ((x - margin) / (cellWidth + gap)).roundToInt().coerceIn(0, columns - w) to ((y - margin) / (cellHeight + gap)).roundToInt().coerceIn(0, rows - h)

    fun scaled(factor: Float) = Metrics(cellWidth * factor, cellHeight * factor, gap * factor, margin * factor)

    companion object {
      fun of(width: Float, height: Float, columns: Int, screenRows: Int, gap: Float, margin: Float): Metrics =
        Metrics(
          cellWidth = ((width - 2 * margin - (columns - 1) * gap) / columns).coerceAtLeast(1f),
          cellHeight = ((height - 2 * margin - (screenRows - 1) * gap) / screenRows).coerceAtLeast(1f),
          gap = gap,
          margin = margin,
        )
    }
  }

  data class Box(val left: Int, val top: Int, val right: Int, val bottom: Int) {
    val width: Int
      get() = right - left

    val height: Int
      get() = bottom - top
  }

  /** The size rules of a provider, in dp. A max of 0 means no limit; target cells of 0 mean none. */
  data class Rules(
    val minWidthDp: Int,
    val minHeightDp: Int,
    val minResizeWidthDp: Int,
    val minResizeHeightDp: Int,
    val maxResizeWidthDp: Int,
    val maxResizeHeightDp: Int,
    val targetCellWidth: Int,
    val targetCellHeight: Int,
    val resizesHorizontally: Boolean,
    val resizesVertically: Boolean,
  )

  /** The smallest and largest spans that a box may take, in cells. */
  data class Limits(val minW: Int, val maxW: Int, val minH: Int, val maxH: Int) {
    val resizes: Boolean
      get() = minW < maxW || minH < maxH
  }

  /** A side or a corner of the resize frame. */
  enum class Handle(val left: Boolean, val top: Boolean, val right: Boolean, val bottom: Boolean) {
    LEFT(true, false, false, false),
    TOP(false, true, false, false),
    RIGHT(false, false, true, false),
    BOTTOM(false, false, false, true),
    TOP_LEFT(true, true, false, false),
    TOP_RIGHT(false, true, true, false),
    BOTTOM_LEFT(true, false, false, true),
    BOTTOM_RIGHT(false, false, true, true);

    val horizontal: Boolean
      get() = left || right

    val vertical: Boolean
      get() = top || bottom
  }

  companion object {
    /** The same values as `APP_WIDGET_GRID_LIMITS` and `APP_WIDGETS_LIMIT` in src/appWidgetGrid.ts. */
    const val ITEMS_LIMIT = 20
    val COLUMNS = 1..12
    val ROWS = 1..40
    val GAP_DP = 0..32
    val MARGIN_DP = 0..48
    val RADIUS_DP = 0..48
    val STACK = 1..6
    val ID_LENGTH = 1..40
    /** Android's widget size guideline for a cell count (`70 × n − 30` dp), for target cells of a provider. */
    private const val GUIDE_CELL_DP = 70
    private const val GUIDE_INSET_DP = 30

    /** The same rule as `isProviderName` in src/appWidgetGrid.ts. */
    fun isProviderName(value: String): Boolean {
      val parts = value.split('/')
      fun nameChar(char: Char) = char in 'a'..'z' || char in 'A'..'Z' || char in '0'..'9' || char == '.' || char == '_' || char == '$'
      return value.length <= 300 && parts.size == 2 && parts.all { part -> part.isNotEmpty() && part.all(::nameChar) }
    }

    /** The fewest cells of [cell] with [gap] between them that hold [size] (at least 1). */
    fun cellsFor(size: Float, cell: Float, gap: Float): Int = maxOf(1, ceil((size + gap) / (cell + gap) - EPSILON).toInt())

    /** The most cells of [cell] with [gap] between them that fit in [size] (at least 1). */
    fun maxCellsFor(size: Float, cell: Float, gap: Float): Int = maxOf(1, floor((size + gap) / (cell + gap) + EPSILON).toInt())

    private const val EPSILON = 0.001f

    /**
     * The span of a new widget on [grid] with cells of [metrics] (dp): its target cells (as the guideline's dp size),
     * at least its minimum size, within its limits and the grid. [padDp] is the widget padding on each axis.
     */
    fun defaultSpan(rules: Rules, metrics: Metrics, grid: AppWidgetGrid, padWidthDp: Int, padHeightDp: Int): Pair<Int, Int> {
      fun guide(cells: Int) = if (cells > 0) GUIDE_CELL_DP * cells - GUIDE_INSET_DP else 0
      val w = cellsFor((maxOf(rules.minWidthDp, guide(rules.targetCellWidth)) + padWidthDp).toFloat(), metrics.cellWidth, metrics.gap)
      val h = cellsFor((maxOf(rules.minHeightDp, guide(rules.targetCellHeight)) + padHeightDp).toFloat(), metrics.cellHeight, metrics.gap)
      val limits = limits(rules, metrics, grid, w, h, padWidthDp, padHeightDp)
      return w.coerceIn(limits.minW, limits.maxW) to h.coerceIn(limits.minH, limits.maxH)
    }

    /**
     * The spans that a widget may take on [grid] (cells of [metrics], dp), like Launcher3: a widget that does not resize
     * on an axis keeps its [currentW] or [currentH]; else from its `minResize` size (its min size when 0) to its
     * `maxResize` size (the whole grid when 0), always inside the grid.
     */
    fun limits(rules: Rules, metrics: Metrics, grid: AppWidgetGrid, currentW: Int, currentH: Int, padWidthDp: Int, padHeightDp: Int): Limits {
      fun axis(resizes: Boolean, current: Int, minResize: Int, min: Int, maxResize: Int, cell: Float, pad: Int, cells: Int): IntRange {
        if (!resizes) return current.coerceIn(1, cells).let { it..it }
        val low = cellsFor(((if (minResize > 0) minResize else min) + pad).toFloat(), cell, metrics.gap).coerceAtMost(cells)
        val high = if (maxResize > 0) maxCellsFor((maxResize + pad).toFloat(), cell, metrics.gap).coerceIn(low, cells) else cells
        return low..high
      }
      val w = axis(rules.resizesHorizontally, currentW, rules.minResizeWidthDp, rules.minWidthDp, rules.maxResizeWidthDp, metrics.cellWidth, padWidthDp, grid.columns)
      val h = axis(rules.resizesVertically, currentH, rules.minResizeHeightDp, rules.minHeightDp, rules.maxResizeHeightDp, metrics.cellHeight, padHeightDp, grid.rows)
      return Limits(w.first, w.last, h.first, h.last)
    }

    /**
     * The span while [handle] of the box [start] moves by [dx], [dy] (the units of [metrics]): the moved edges snap to
     * the nearest cell edge, the other edges stay, and the size stays within [limits] and the grid.
     */
    fun resize(start: Span, handle: Handle, dx: Float, dy: Float, metrics: Metrics, limits: Limits, columns: Int, rows: Int): Span {
      fun axis(col: Int, w: Int, low: Boolean, high: Boolean, delta: Float, step: Float, cells: Int, min: Int, max: Int): Pair<Int, Int> =
        when {
          high -> {
            val end = (col + w + (delta / step).roundToInt()).coerceIn(col + min, minOf(col + max, cells))
            col to end - col
          }
          low -> {
            val end = col + w
            val begin = (col + (delta / step).roundToInt()).coerceIn(maxOf(end - max, 0), end - min)
            begin to end - begin
          }
          else -> col to w.coerceIn(min, max)
        }
      val (col, w) = axis(start.col, start.w, handle.left, handle.right, dx, metrics.cellWidth + metrics.gap, columns, limits.minW, limits.maxW)
      val (row, h) = axis(start.row, start.h, handle.top, handle.bottom, dy, metrics.cellHeight + metrics.gap, rows, limits.minH, limits.maxH)
      return Span(col, row, w, h)
    }

    /**
     * The place for a new widget that the person adds at [col], [row]: its default size there (moved left and up to
     * stay inside the grid), else its smallest size there, else the nearest free place of either size. Null: no room.
     */
    fun placeNew(grid: AppWidgetGrid, col: Int, row: Int, default: Pair<Int, Int>, limits: Limits): Span? {
      for ((w, h) in listOf(default, limits.minW to limits.minH)) {
        val span = Span(col.coerceAtMost(grid.columns - w).coerceAtLeast(0), row.coerceAtMost(grid.rows - h).coerceAtLeast(0), w, h)
        if (grid.fits(span)) return span
      }
      return grid.nearestFree(col, row, default.first, default.second) ?: grid.nearestFree(col, row, limits.minW, limits.minH)
    }

    /** Throws [IllegalArgumentException] for a grid that src/config.ts would refuse. */
    fun fromJson(value: JSONObject): AppWidgetGrid =
      try {
        val items = value.getJSONArray("items")
        AppWidgetGrid(
          columns = value.getInt("columns"),
          rows = value.getInt("rows"),
          screenRows = value.getInt("screenRows"),
          gapDp = value.getInt("gap"),
          marginDp = value.getInt("margin"),
          padding = value.getBoolean("padding"),
          radiusDp = value.getInt("radius"),
          boxes =
            (0 until items.length()).map { index ->
              val item = items.getJSONObject(index)
              val widgets = item.getJSONArray("widgets")
              WidgetBox(
                id = item.getString("id"),
                span = Span(item.getInt("col"), item.getInt("row"), item.getInt("w"), item.getInt("h")),
                widgets = (0 until widgets.length()).map { widgets.getString(it) },
                padding = if (item.has("padding")) item.getBoolean("padding") else null,
                radiusDp = if (item.has("radius")) item.getInt("radius") else null,
              )
            },
          background = if (value.has("background")) PaneBackground.parse(value.getString("background")) else null,
        )
      } catch (error: JSONException) {
        throw IllegalArgumentException("The Android widget grid is not valid: ${error.message}", error)
      }
  }
}
