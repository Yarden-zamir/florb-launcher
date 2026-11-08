package com.yardenzamir.florb

import com.yardenzamir.florb.AppWidgetGrid.Handle
import com.yardenzamir.florb.AppWidgetGrid.Limits
import com.yardenzamir.florb.AppWidgetGrid.Metrics
import com.yardenzamir.florb.AppWidgetGrid.Rules
import com.yardenzamir.florb.AppWidgetSlots.Card
import com.yardenzamir.florb.AppWidgetSlots.Local
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class AppWidgetGridTest {
  private val clock = "com.android.deskclock/com.android.alarmclock.DigitalAppWidgetProvider"
  private val calendar = "com.android.calendar/.widget.CalendarAppWidgetProvider"

  private fun grid(vararg boxes: WidgetBox) = AppWidgetGrid(columns = 4, rows = 6, screenRows = 6, gapDp = 8, marginDp = 8, padding = false, radiusDp = 0, boxes = boxes.toList())

  private fun box(id: String, col: Int, row: Int, w: Int, h: Int, vararg widgets: String) = WidgetBox(id, Span(col, row, w, h), widgets.toList().ifEmpty { listOf(clock) })

  /** Cells of 100 × 120 with gaps of 8 and margins of 8: a 4-column viewport of 440 × 776 and 6 screen rows. */
  private val metrics = Metrics.of(440f, 776f, 4, 6, 8f, 8f)

  @Test
  fun `cells take the viewport less margins and gaps, and boxes have whole edges`() {
    assertEquals(100f, metrics.cellWidth, 0.001f)
    assertEquals(120f, metrics.cellHeight, 0.001f)
    assertEquals(AppWidgetGrid.Box(116, 8, 324, 256), metrics.box(Span(1, 0, 2, 2)))
    assertEquals(776f, metrics.contentHeight(6), 0.001f)
    // More rows than the screen: the content is taller, so the pane scrolls.
    assertEquals(776f + 2 * 128f, metrics.contentHeight(8), 0.001f)
  }

  @Test
  fun `a point maps to its cell, and a dragged box snaps to the nearest cell inside the grid`() {
    assertEquals(0 to 0, metrics.cellAt(10f, 10f, 4, 6))
    assertEquals(3 to 5, metrics.cellAt(430f, 750f, 4, 6))
    assertNull(metrics.cellAt(2f, 10f, 4, 6))
    // Past half a cell to the right: the next column. A 2-wide box never leaves the grid.
    assertEquals(1 to 0, metrics.snap(8f + 60f, 8f, 1, 1, 4, 6))
    assertEquals(0 to 0, metrics.snap(8f + 40f, 8f, 1, 1, 4, 6))
    assertEquals(2 to 4, metrics.snap(1000f, 1000f, 2, 2, 4, 6))
    assertEquals(0 to 0, metrics.snap(-500f, -500f, 2, 2, 4, 6))
  }

  @Test
  fun `the grid refuses boxes that leave it, overlap or share an id`() {
    assertThrows(IllegalArgumentException::class.java) { grid(box("a", 3, 0, 2, 1)) }
    assertThrows(IllegalArgumentException::class.java) { grid(box("a", 0, 0, 2, 2), box("b", 1, 1, 1, 1)) }
    assertThrows(IllegalArgumentException::class.java) { grid(box("a", 0, 0, 1, 1), box("a", 1, 1, 1, 1)) }
    assertThrows(IllegalArgumentException::class.java) { box("a", 0, 0, 1, 1, *Array(7) { clock }) }
    val placed = grid(box("a", 0, 0, 2, 2))
    assertTrue(placed.fits(Span(2, 0, 2, 2)))
    assertFalse(placed.fits(Span(1, 1, 2, 2)))
    assertTrue(placed.fits(Span(1, 1, 2, 2), except = "a"))
    assertEquals("w2", placed.newId())
  }

  @Test
  fun `json keeps the grid as src config writes it`() {
    val value = grid(box("a", 0, 0, 4, 2, clock, calendar), box("b", 0, 2, 2, 2).copy(padding = true, radiusDp = 16))
    assertEquals(value, AppWidgetGrid.fromJson(JSONObject(value.toJson().toString())))
    assertFalse(value.toJson().getJSONArray("items").getJSONObject(0).has("padding"))
    assertThrows(IllegalArgumentException::class.java) { AppWidgetGrid.fromJson(JSONObject("{\"columns\":4}")) }
  }

  @Test
  fun `the pane background keeps its layout text and gives Android's colour`() {
    val colored = grid().copy(background = PaneBackground.Color("#11223380"))
    assertEquals(colored, AppWidgetGrid.fromJson(JSONObject(colored.toJson().toString())))
    assertEquals("#11223380", colored.toJson().getString("background"))
    assertEquals(0x80112233.toInt(), PaneBackground.Color("#11223380").argb)
    assertEquals(PaneBackground.Card, AppWidgetGrid.fromJson(grid().toJson().put("background", "card")).background)
    assertFalse(grid().toJson().has("background"))
    for (bad in listOf("#112233", "red", "#1122338g")) {
      assertThrows(IllegalArgumentException::class.java) { AppWidgetGrid.fromJson(grid().toJson().put("background", bad)) }
    }
  }

  // A clock of at least 180 × 100 dp that resizes both ways up to 400 × 250 dp; a fixed 2 × 1 widget.
  private val clockRules = Rules(minWidthDp = 180, minHeightDp = 100, minResizeWidthDp = 100, minResizeHeightDp = 50, maxResizeWidthDp = 330, maxResizeHeightDp = 250, targetCellWidth = 0, targetCellHeight = 0, resizesHorizontally = true, resizesVertically = true)
  private val fixedRules = Rules(minWidthDp = 140, minHeightDp = 40, minResizeWidthDp = 0, minResizeHeightDp = 0, maxResizeWidthDp = 0, maxResizeHeightDp = 0, targetCellWidth = 3, targetCellHeight = 1, resizesHorizontally = false, resizesVertically = false)

  @Test
  fun `cell counts hold a size, and limits follow the provider's resize sizes and mode`() {
    assertEquals(2, AppWidgetGrid.cellsFor(180f, 100f, 8f))
    assertEquals(1, AppWidgetGrid.cellsFor(100f, 100f, 8f))
    assertEquals(3, AppWidgetGrid.maxCellsFor(330f, 100f, 8f))
    assertEquals(2, AppWidgetGrid.maxCellsFor(310f, 100f, 8f))
    val empty = grid()
    assertEquals(Limits(minW = 1, maxW = 3, minH = 1, maxH = 2), AppWidgetGrid.limits(clockRules, metrics, empty, 2, 1, 0, 0))
    // Padding counts: the widget needs its size inside the padding.
    assertEquals(Limits(minW = 2, maxW = 3, minH = 1, maxH = 2), AppWidgetGrid.limits(clockRules, metrics, empty, 2, 1, 16, 16))
    // No resize mode: the current span only.
    assertEquals(Limits(3, 3, 1, 1), AppWidgetGrid.limits(fixedRules, metrics, empty, 3, 1, 0, 0))
    assertFalse(Limits(3, 3, 1, 1).resizes)
    // The default span: the minimum size, or the guideline size of the target cells (70 × 3 − 30 = 180 dp).
    assertEquals(2 to 1, AppWidgetGrid.defaultSpan(clockRules, metrics, empty, 0, 0))
    assertEquals(2 to 1, AppWidgetGrid.defaultSpan(fixedRules, metrics, empty, 0, 0))
  }

  @Test
  fun `a handle moves only its edges, snapping to cells within the limits and the grid`() {
    val limits = Limits(1, 3, 1, 4)
    val start = Span(1, 1, 2, 2)
    val step = 108f
    assertEquals(Span(1, 1, 3, 2), AppWidgetGrid.resize(start, Handle.RIGHT, step * 0.6f, 0f, metrics, limits, 4, 6))
    assertEquals(Span(1, 1, 2, 2), AppWidgetGrid.resize(start, Handle.RIGHT, step * 0.4f, 0f, metrics, limits, 4, 6))
    // At most 3 wide, and the grid ends at column 4.
    assertEquals(Span(1, 1, 3, 2), AppWidgetGrid.resize(start, Handle.RIGHT, step * 5, 0f, metrics, limits, 4, 6))
    // The left edge moves, the right edge stays.
    assertEquals(Span(0, 1, 3, 2), AppWidgetGrid.resize(start, Handle.LEFT, -step, 0f, metrics, limits, 4, 6))
    assertEquals(Span(2, 1, 1, 2), AppWidgetGrid.resize(start, Handle.LEFT, step * 3, 0f, metrics, limits, 4, 6))
    // A corner moves two edges; the vertical edge stops at the limit.
    assertEquals(Span(0, 0, 3, 3), AppWidgetGrid.resize(start, Handle.TOP_LEFT, -step, -130f, metrics, limits, 4, 6))
    assertEquals(Span(1, 1, 2, 4), AppWidgetGrid.resize(start, Handle.BOTTOM, 0f, 900f, metrics, limits, 4, 6))
  }

  @Test
  fun `a new widget goes to the long-pressed cell, moved to fit, else its smallest size, else the nearest free place`() {
    val limits = Limits(1, 4, 1, 2)
    val placed = grid(box("a", 0, 0, 4, 2))
    assertEquals(Span(2, 2, 2, 2), AppWidgetGrid.placeNew(placed, 3, 2, 2 to 2, limits))
    assertEquals(Span(0, 4, 2, 2), AppWidgetGrid.placeNew(placed, 0, 5, 2 to 2, limits))
    val crowded = grid(box("a", 0, 0, 4, 5), box("b", 0, 5, 3, 1))
    assertEquals(Span(3, 5, 1, 1), AppWidgetGrid.placeNew(crowded, 3, 5, 2 to 2, limits))
    assertNull(AppWidgetGrid.placeNew(grid(box("a", 0, 0, 4, 6)), 0, 0, 2 to 2, limits))
  }

  @Test
  fun `each card takes this phone's widget of its box, then of its provider, and the rest are orphans`() {
    val value = grid(box("a", 0, 0, 4, 2, clock, calendar), box("b", 0, 2, 4, 2, clock))
    val inA = Local(1, clock, "a")
    val moved = Local(2, calendar, "old")
    val gone = Local(3, "com.example/.Gone", "x")
    val match = AppWidgetSlots.match(value, listOf(gone, moved, inA))
    assertEquals(listOf(Card.Bound(inA), Card.Bound(moved)), match.placed[0].cards)
    assertEquals(listOf(Card.Missing(clock)), match.placed[1].cards)
    assertEquals(listOf(gone), match.orphans)
    // What the phone stores gives the same cards again, with the box that shows each widget.
    assertEquals(listOf(inA, moved.copy(boxId = "a")), match.local)
    val again = AppWidgetSlots.match(value, AppWidgetSlots.fromJson(AppWidgetSlots.toJson(match.local)))
    assertEquals(match.local, again.local)
    assertEquals(emptyList<Local>(), again.orphans)
    assertThrows(IllegalArgumentException::class.java) { AppWidgetSlots.fromJson("[{\"id\":1,\"provider\":\"$clock\",\"heightDp\":110}]") }
  }

  @Test
  fun `a long press adds on the free cell under the finger or one gap away, never on a box`() {
    val grid = grid(box("a", 1, 0, 2, 2))
    assertEquals(0 to 0, grid.emptyCellAt(metrics, 10f, 10f))
    assertEquals(3 to 1, grid.emptyCellAt(metrics, 430f, 200f))
    // The gap right of box "a" (x 324 to 332) belongs to box "a" by cell, so the free cell beside it takes the press.
    assertEquals(3 to 0, grid.emptyCellAt(metrics, 328f, 50f))
    // The left margin next to a free cell.
    assertEquals(0 to 0, grid.emptyCellAt(metrics, 2f, 10f))
    // On box "a", and in the margin next to a box with no free cell near.
    assertNull(grid.emptyCellAt(metrics, 200f, 200f))
    assertNull(grid(box("b", 0, 0, 1, 1)).emptyCellAt(metrics, 2f, 10f))
  }
}
