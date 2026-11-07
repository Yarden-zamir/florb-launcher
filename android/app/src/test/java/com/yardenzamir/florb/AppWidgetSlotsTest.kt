package com.yardenzamir.florb

import com.yardenzamir.florb.AppWidgetSlots.Local
import com.yardenzamir.florb.AppWidgetSlots.Rules
import com.yardenzamir.florb.AppWidgetSlots.Slot
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class AppWidgetSlotsTest {
  private val clock = "com.android.deskclock/com.android.alarmclock.DigitalAppWidgetProvider"
  private val calendar = "com.android.calendar/.widget.CalendarAppWidgetProvider"

  @Test
  fun `each provider of the layout takes the next widget of this phone, else waits for a tap`() {
    val a = Local(1, clock, 110)
    val b = Local(2, clock, 180)
    val slots = AppWidgetSlots.slots(listOf(clock, calendar, clock), listOf(a, b))
    assertEquals(listOf(Slot.Bound(a), Slot.Missing(calendar), Slot.Bound(b)), slots)
    // What the phone stores gives the same column again.
    assertEquals(slots, AppWidgetSlots.slots(AppWidgetSlots.hintsOf(slots), AppWidgetSlots.localOf(slots)))
  }

  @Test
  fun `a widget of this phone that the layout does not name stays, at the end`() {
    val a = Local(1, clock, 110)
    assertEquals(listOf(Slot.Missing(calendar), Slot.Bound(a)), AppWidgetSlots.slots(listOf(calendar), listOf(a)))
    assertEquals(listOf(Slot.Missing(clock)), AppWidgetSlots.slots(listOf(clock), emptyList()))
  }

  private val fixed = Rules(minHeightDp = 110, targetCells = 0, minResizeHeightDp = 0, maxResizeHeightDp = 0, resizesVertically = false, maxResizeWidthDp = 0)
  private val resizable = Rules(minHeightDp = 40, targetCells = 2, minResizeHeightDp = 40, maxResizeHeightDp = 250, resizesVertically = true, maxResizeWidthDp = 300)

  @Test
  fun `the default height comes from the target cells, at least the minimum height`() {
    assertEquals(110, AppWidgetSlots.defaultHeight(fixed))
    assertEquals(110, AppWidgetSlots.defaultHeight(resizable))
    assertEquals(180, AppWidgetSlots.defaultHeight(resizable.copy(targetCells = 3)))
    assertEquals(110..110, AppWidgetSlots.heights(fixed))
    assertEquals(40..250, AppWidgetSlots.heights(resizable))
  }

  @Test
  fun `a new widget fits at its default height, else as short as it allows, else not at all`() {
    assertEquals(110, AppWidgetSlots.placeHeight(fixed, 500))
    assertNull(AppWidgetSlots.placeHeight(fixed, 109))
    assertEquals(60, AppWidgetSlots.placeHeight(resizable, 60))
    assertNull(AppWidgetSlots.placeHeight(resizable, 39))
    // Two widgets of 100 dp and their gaps in a column of 300 dp.
    assertEquals(300 - 200 - 2 * AppWidgetSlots.GAP_DP, AppWidgetSlots.freeHeight(listOf(100, 100), 300))
  }

  @Test
  fun `taller and shorter go one cell within the widget's heights and the free space`() {
    assertEquals(180, AppWidgetSlots.resized(resizable, 110, 1, 500))
    assertEquals(130, AppWidgetSlots.resized(resizable, 110, 1, 20))
    assertNull(AppWidgetSlots.resized(resizable, 110, 1, 0))
    assertEquals(250, AppWidgetSlots.resized(resizable, 200, 1, 500))
    assertEquals(40, AppWidgetSlots.resized(resizable, 100, -1, 0))
    assertNull(AppWidgetSlots.resized(resizable, 40, -1, 0))
    assertNull(AppWidgetSlots.resized(fixed, 110, 1, 500))
  }

  @Test
  fun `a widget takes the column width, unless it allows less`() {
    assertEquals(400, AppWidgetSlots.width(fixed, 400))
    assertEquals(300, AppWidgetSlots.width(resizable, 400))
  }

  @Test
  fun `the stored widgets read back, and other text fails`() {
    val widgets = listOf(Local(7, clock, 110), Local(9, calendar, 250))
    assertEquals(widgets, AppWidgetSlots.fromJson(AppWidgetSlots.toJson(widgets)))
    assertThrows(IllegalArgumentException::class.java) { AppWidgetSlots.fromJson("{}") }
    assertThrows(IllegalArgumentException::class.java) { AppWidgetSlots.fromJson("""[{"id":1,"provider":"bad","heightDp":10}]""") }
  }

  @Test
  fun `the layout reads an Android widget pane with the same rules as config_ts`() {
    val home = JSONObject().put("id", "home").put("label", "Home").put("at", JSONObject().put("x", 0).put("y", 0)).put("widget", JSONObject().put("html", "").put("hosts", JSONArray()))
    fun layout(providers: List<String>) =
      JSONObject()
        .put("version", LauncherConfig.VERSION)
        .put("panes", JSONArray().put(home).put(JSONObject().put("id", "aw").put("label", "Widgets").put("at", JSONObject().put("x", 1).put("y", 0)).put("appWidgets", JSONArray(providers))))
        .put("settings", JSONObject())
        .put("appData", JSONObject())
        .toString()
    val pane = LauncherConfig.parse(layout(listOf(clock))).paneAt(1, 0)?.pane
    assertEquals(AppWidgetPane("aw", "Widgets", listOf(clock)), pane)
    assertEquals("appWidgets", pane?.kind)
    assertThrows(IllegalArgumentException::class.java) { LauncherConfig.parse(layout(listOf("no-slash"))) }
    assertThrows(IllegalArgumentException::class.java) { LauncherConfig.parse(layout(List(AppWidgetSlots.LIMIT + 1) { clock })) }
  }
}
