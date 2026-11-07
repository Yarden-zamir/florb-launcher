package com.yardenzamir.florb

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.animation.DecelerateInterpolator
import kotlin.math.abs
import kotlin.math.hypot

/**
 * The page map dots over every pane, just above the navigation bar. They float over the panes and take no space: the
 * panes end at the navigation bar. Collapsed, the dots have a fixed height ([overlayHeight]) whatever the map's size:
 * the row of the current pane, with the rows above and below it half visible and faded, and the rest cut off.
 * Launcher panes get that height as `insets.dots`, so they keep it clear. The view covers the pager, but it takes a
 * touch only on the dots or while the quick map is open, so every other touch reaches the pager.
 *
 * - A tap on the dots goes to the nearest dot's pane.
 * - A finger that holds the dots for [holdMs] grows them into the quick map. The cell under the finger lights up,
 *   with a tick on each change; lifting there shows that pane. Lifting outside the map does nothing.
 */
@SuppressLint("ViewConstructor")
class PageDotsView(context: Context, private val onPick: (x: Int, y: Int) -> Unit) : View(context) {

  data class Cell(val x: Int, val y: Int, val launcher: Boolean)

  private var cells: List<Cell> = emptyList()
  private var currentX = 0
  private var currentY = 0
  private var shown = true
  var holdMs = 400L

  /** Dark dots on a light page or wallpaper. */
  var lightBackground = false
    set(value) {
      if (field != value) {
        field = value
        invalidate()
      }
    }

  /** The navigation bar height in pixels: the dots bar sits on it. */
  var bottomInset = 0
    set(value) {
      if (field != value) {
        field = value
        invalidate()
      }
    }

  /** The keyboard is open: no dots. */
  var keyboardOpen = false
    set(value) {
      if (field != value) {
        field = value
        invalidate()
      }
    }

  private val density = resources.displayMetrics.density
  private val small = DotsGeometry.Sizes(dot = 6 * density, gap = 5 * density)
  private val large = DotsGeometry.Sizes(dot = 40 * density, gap = 8 * density)
  /** Above and below the collapsed dots. */
  private val padding = 3 * density
  /** The collapsed dots: the current row and half of each neighbour row ([DotsGeometry.collapsedWindow]). */
  private val window = DotsGeometry.collapsedWindow(small)
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop

  private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val panelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(235, 28, 28, 32) }
  private val rect = RectF()

  /** 0: the dots, 1: the quick map. */
  private var growth = 0f
  private var animator: ValueAnimator? = null
  private var open = false
  private var downX = 0f
  private var downY = 0f
  private var tracking = false
  private var hovered: Cell? = null
  private val hold = Runnable { openMap() }

  fun setMap(cells: List<Cell>, shown: Boolean, holdMs: Long) {
    this.cells = cells
    this.shown = shown
    this.holdMs = holdMs
    if (!visible()) closeMap(animate = false)
    invalidate()
  }

  fun setCurrent(x: Int, y: Int) {
    currentX = x
    currentY = y
    invalidate()
  }

  private fun visible(): Boolean = shown && cells.size > 1

  /**
   * The height that the collapsed dots cover above the navigation bar, in pixels; 0 without dots. The same for every
   * map (`PAGE_DOTS_HEIGHT` in src/config.ts, in dp).
   */
  fun overlayHeight(): Int = if (visible()) Math.round(window + padding * 2) else 0

  /** The bottom of the collapsed dots and of the map: the top of the navigation bar, above the padding. */
  private fun anchorY(): Float = height - bottomInset - padding

  /** The top of the map at the current growth: the current row centred in the collapsed window, or the whole map. */
  private fun mapTop(sizes: DotsGeometry.Sizes): Float {
    val collapsed = DotsGeometry.topForRow(cells, sizes, currentY, anchorY() - window / 2)
    return lerp(collapsed, anchorY() - DotsGeometry.mapSize(cells, sizes).second, growth)
  }

  private fun sizes(): DotsGeometry.Sizes = DotsGeometry.Sizes(lerp(small.dot, large.dot, growth), lerp(small.gap, large.gap, growth))

  private fun lerp(from: Float, to: Float, amount: Float) = from + (to - from) * amount

  override fun onDraw(canvas: Canvas) {
    if (!visible() || (keyboardOpen && !open)) return
    val sizes = sizes()
    val (mapWidth, mapHeight) = DotsGeometry.mapSize(cells, sizes)
    val left = (width - mapWidth) / 2
    val top = mapTop(sizes)
    val pad = 14 * density * growth
    // Collapsed, only the window shows; the clip opens to the whole map as it grows.
    canvas.save()
    canvas.clipRect(0f, lerp(anchorY() - window, top - pad, growth), width.toFloat(), lerp(anchorY(), top + mapHeight + pad, growth))
    if (growth > 0f) {
      panelPaint.alpha = (235 * growth).toInt()
      rect.set(left - pad, top - pad, left + mapWidth + pad, top + mapHeight + pad)
      canvas.drawRoundRect(rect, 22 * density * growth, 22 * density * growth, panelPaint)
    }
    val onPanel = growth > 0.5f
    val strong = if (lightBackground && !onPanel) Color.argb(230, 20, 20, 24) else Color.WHITE
    val weak = if (lightBackground && !onPanel) Color.argb(110, 20, 20, 24) else Color.argb(115, 255, 255, 255)
    for (cell in cells) {
      DotsGeometry.cellRect(cells, cell, sizes, left, top, rect)
      val current = cell.x == currentX && cell.y == currentY
      dotPaint.color = if (current || cell == hovered) strong else weak
      dotPaint.alpha = (Color.alpha(dotPaint.color) * lerp(DotsGeometry.rowFade(cell.y - currentY), 1f, growth)).toInt()
      if (cell == hovered && growth > 0f) {
        val grow = 4 * density * growth
        rect.inset(-grow, -grow)
      }
      // Launcher panes are round, website panes are square, as in the old web dots.
      val radius = if (cell.launcher) rect.width() / 2 else rect.width() * 0.25f
      canvas.drawRoundRect(rect, radius, radius, dotPaint)
    }
    canvas.restore()
  }

  /** The collapsed dots' own area, larger than the dots so a finger hits it. */
  private fun onDots(x: Float, y: Float): Boolean {
    val (mapWidth, _) = DotsGeometry.mapSize(cells, small)
    val slack = 12 * density
    val left = (width - mapWidth) / 2 - slack
    val top = anchorY() - window - padding
    return x >= left && x <= width - left && y >= top && y <= height - bottomInset
  }

  /** The cell under the finger. A tap on the collapsed dots picks among the rows that show: the current one and its neighbours. */
  private fun cellUnder(x: Float, y: Float, nearest: Boolean): Cell? {
    val sizes = sizes()
    val (mapWidth, _) = DotsGeometry.mapSize(cells, sizes)
    val shown = if (open) cells else cells.filter { DotsGeometry.rowFade(it.y - currentY) > 0f }
    return DotsGeometry.cellAt(shown, sizes, (width - mapWidth) / 2 + DotsGeometry.leftShift(cells, shown, sizes), mapTop(sizes) + DotsGeometry.topShift(cells, shown, sizes), x, y, nearest)
  }

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        if (!visible() || keyboardOpen || !onDots(event.x, event.y)) return false
        tracking = true
        downX = event.x
        downY = event.y
        postDelayed(hold, holdMs)
        return true
      }
      MotionEvent.ACTION_MOVE -> {
        if (!tracking) return false
        if (open) {
          val cell = cellUnder(event.x, event.y, nearest = false)
          if (cell != hovered) {
            hovered = cell
            if (cell != null) performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
            invalidate()
          }
        } else if (hypot(event.x - downX, event.y - downY) > touchSlop) {
          // A swipe that starts on the dots is not a press on them.
          removeCallbacks(hold)
        }
      }
      MotionEvent.ACTION_UP -> {
        if (!tracking) return false
        removeCallbacks(hold)
        tracking = false
        val pick =
          when {
            open -> hovered
            abs(event.x - downX) <= touchSlop && abs(event.y - downY) <= touchSlop -> cellUnder(event.x, event.y, nearest = true)
            else -> null
          }
        if (pick != null) {
          performHapticFeedback(if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY)
          onPick(pick.x, pick.y)
        }
        closeMap(animate = true)
      }
      MotionEvent.ACTION_CANCEL -> {
        removeCallbacks(hold)
        tracking = false
        closeMap(animate = true)
      }
    }
    return true
  }

  private fun openMap() {
    if (!tracking) return
    open = true
    parent?.requestDisallowInterceptTouchEvent(true)
    performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
    animateTo(1f)
  }

  private fun closeMap(animate: Boolean) {
    open = false
    hovered = null
    if (animate) animateTo(0f) else {
      animator?.cancel()
      growth = 0f
      invalidate()
    }
  }

  private fun animateTo(target: Float) {
    animator?.cancel()
    if (growth == target) return
    animator =
      ValueAnimator.ofFloat(growth, target).apply {
        duration = if (target > growth) 170 else 120
        interpolator = DecelerateInterpolator(1.6f)
        addUpdateListener {
          growth = it.animatedValue as Float
          invalidate()
        }
        start()
      }
  }

  override fun onDetachedFromWindow() {
    removeCallbacks(hold)
    animator?.cancel()
    super.onDetachedFromWindow()
  }
}

/** Where the dots of the page map sit. No Android types, so JVM tests cover it (PageDotsTest.kt). */
object DotsGeometry {
  data class Sizes(val dot: Float, val gap: Float)

  private fun bounds(cells: List<PageDotsView.Cell>): IntArray =
    intArrayOf(cells.minOf { it.x }, cells.maxOf { it.x }, cells.minOf { it.y }, cells.maxOf { it.y })

  /** The collapsed dots: the current row and half of each neighbour row, so the rows around it peek in. */
  fun collapsedWindow(sizes: Sizes): Float = sizes.dot + 2 * (sizes.gap + sizes.dot / 2)

  /** How much of a row shows when collapsed, by its distance in rows from the current row: whole, faded, none. */
  fun rowFade(distance: Int): Float =
    when (abs(distance)) {
      0 -> 1f
      1 -> 0.45f
      else -> 0f
    }

  /** The top of the map when the row [rowY] has its centre at [centreY]. Rows count down from the highest y. */
  fun topForRow(cells: List<PageDotsView.Cell>, sizes: Sizes, rowY: Int, centreY: Float): Float {
    if (cells.isEmpty()) return centreY
    val maxY = cells.maxOf { it.y }
    return centreY - (maxY - rowY) * (sizes.dot + sizes.gap) - sizes.dot / 2
  }

  /** The left edge of the map of [part] inside the map of [all]: a part has its own bounds. */
  fun leftShift(all: List<PageDotsView.Cell>, part: List<PageDotsView.Cell>, sizes: Sizes): Float =
    if (part.isEmpty()) 0f else (part.minOf { it.x } - all.minOf { it.x }) * (sizes.dot + sizes.gap)

  /** The top edge of the map of [part] inside the map of [all]. */
  fun topShift(all: List<PageDotsView.Cell>, part: List<PageDotsView.Cell>, sizes: Sizes): Float =
    if (part.isEmpty()) 0f else (all.maxOf { it.y } - part.maxOf { it.y }) * (sizes.dot + sizes.gap)

  /** Width and height of the whole map. Rows count down from the highest y, as the map shows them. */
  fun mapSize(cells: List<PageDotsView.Cell>, sizes: Sizes): Pair<Float, Float> {
    if (cells.isEmpty()) return 0f to 0f
    val (minX, maxX, minY, maxY) = bounds(cells).toList()
    val columns = maxX - minX + 1
    val rows = maxY - minY + 1
    return (columns * sizes.dot + (columns - 1) * sizes.gap) to (rows * sizes.dot + (rows - 1) * sizes.gap)
  }

  /** Writes the box of [cell] into [out], for a map whose top-left corner is [left], [top]. */
  fun cellRect(cells: List<PageDotsView.Cell>, cell: PageDotsView.Cell, sizes: Sizes, left: Float, top: Float, out: android.graphics.RectF) {
    val (minX, _, _, maxY) = bounds(cells).toList()
    val x = left + (cell.x - minX) * (sizes.dot + sizes.gap)
    val y = top + (maxY - cell.y) * (sizes.dot + sizes.gap)
    out.set(x, y, x + sizes.dot, y + sizes.dot)
  }

  /**
   * The cell under the point. A cell owns its box and half the gap around it. With [nearest], the closest cell to the
   * point, for taps on dots that are smaller than a finger.
   */
  fun cellAt(cells: List<PageDotsView.Cell>, sizes: Sizes, left: Float, top: Float, px: Float, py: Float, nearest: Boolean): PageDotsView.Cell? {
    if (cells.isEmpty()) return null
    val (minX, _, _, maxY) = bounds(cells).toList()
    val step = sizes.dot + sizes.gap
    fun centreX(cell: PageDotsView.Cell) = left + (cell.x - minX) * step + sizes.dot / 2
    fun centreY(cell: PageDotsView.Cell) = top + (maxY - cell.y) * step + sizes.dot / 2
    if (nearest) return cells.minBy { hypot(centreX(it) - px, centreY(it) - py) }
    return cells.firstOrNull { abs(centreX(it) - px) <= step / 2 && abs(centreY(it) - py) <= step / 2 }
  }
}
