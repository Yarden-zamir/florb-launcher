package com.yardenzamir.florb

import com.yardenzamir.florb.BridgeMessages.Refused
import com.yardenzamir.florb.BridgeMessages.Request
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** Off-map panes (README R56) and the mini pane (R57): the layout, the message and the place of the card. */
class PaneHostTest {
  /** A phone screen without bars: 1080 × 2400. */
  private val area = Box(0, 100, 1080, 2300)

  private fun card(width: Int, height: Int, anchor: Box?) = PaneHostGeometry.miniCard(area, width, height, anchor, margin = 30, gap = 20)

  @Test
  fun `without an anchor the card sits in the middle`() {
    assertEquals(Box(240, 900, 840, 1500), card(600, 600, null))
  }

  @Test
  fun `the card sits above the anchor, centred on it, else below it`() {
    val icon = Box(400, 1600, 560, 1760)
    assertEquals(Box(180, 980, 780, 1580), card(600, 600, icon))
    val nearTop = Box(400, 300, 560, 460)
    assertEquals(Box(180, 480, 780, 1080), card(600, 600, nearTop))
  }

  @Test
  fun `the card stays inside the area, its margin included`() {
    val leftEdge = Box(0, 1600, 160, 1760)
    assertEquals(30, card(600, 600, leftEdge).left)
    val rightEdge = Box(920, 1600, 1080, 1760)
    assertEquals(1050, card(600, 600, rightEdge).right)
  }

  @Test
  fun `a card too large for the room shrinks to it, and a tall card over the anchor stays inside`() {
    assertEquals(Box(30, 130, 1050, 2270), card(5000, 5000, null))
    val middle = Box(400, 1100, 560, 1260)
    val tall = card(600, 2000, middle)
    // Centred on the anchor's middle, as the room allows.
    assertEquals(Box(180, 180, 780, 2180), tall)
  }

  @Test
  fun `with the keyboard over the anchor, the card stays above the keyboard`() {
    // The keyboard covers the screen from 1300 down; the anchor (a dock icon) is under it.
    val withKeyboard = Box(0, 100, 1080, 1300)
    val dockIcon = Box(400, 2100, 560, 2260)
    assertEquals(Box(180, 670, 780, 1270), PaneHostGeometry.miniCard(withKeyboard, 600, 600, dockIcon, margin = 30, gap = 20))
  }

  /** README R72: the expand button never covers the pane, for example the gear of an app list at the card's top right. */
  @Test
  fun `the expand button sits above the card, outside it, and stays in the area`() {
    for (anchor in listOf(null, Box(400, 1600, 560, 1760), Box(400, 100, 560, 260), Box(920, 1600, 1080, 1760))) {
      for ((width, height) in listOf(600 to 600, 300 to 220, 5000 to 5000)) {
        val (card, button) = PaneHostGeometry.miniCardWithButton(area, width, height, anchor, margin = 30, gap = 20, button = 80, buttonGap = 16)
        assertEquals(card.top - 16, button.bottom)
        assertEquals(card.right, button.right)
        assertTrue("$button inside $area", button.top >= area.top + 30 && button.right <= area.right - 30)
      }
    }
  }

  @Test
  fun `an area smaller than the margins gives an empty card, not a crash`() {
    val tiny = PaneHostGeometry.miniCard(Box(0, 0, 40, 40), 600, 600, null, margin = 30, gap = 20)
    assertEquals(0, tiny.width)
    assertEquals(0, tiny.height)
  }

  @Test
  fun `reads openMiniPane and refuses sizes out of range`() {
    assertEquals(
      Request.OpenMiniPane(3, "calendar", 340, 400, BridgeMessages.Bounds(10.0, 20.0, 60.0, 60.0)),
      BridgeMessages.parse("""{"id":3,"type":"openMiniPane","paneId":"calendar","width":340,"height":400,"anchor":{"x":10,"y":20,"width":60,"height":60}}"""),
    )
    assertNull((BridgeMessages.parse("""{"id":3,"type":"openMiniPane","paneId":"c","width":120,"height":1200}""") as Request.OpenMiniPane).anchor)
    for (bad in listOf(
      """{"id":1,"type":"openMiniPane","paneId":"c","width":119,"height":400}""",
      """{"id":1,"type":"openMiniPane","paneId":"c","width":340,"height":1201}""",
      """{"id":1,"type":"openMiniPane","paneId":"c","width":340.5,"height":400}""",
      """{"id":1,"type":"openMiniPane","paneId":"","width":340,"height":400}""",
      """{"id":1,"type":"openMiniPane","paneId":"c","width":340,"height":400,"anchor":{"x":0,"y":0,"width":-1,"height":1}}""",
      """{"id":1,"type":"openMiniPane","width":340,"height":400}""",
    )) {
      assertEquals(1, assertThrows(Refused::class.java) { BridgeMessages.parse(bad) }.id)
    }
  }

  private fun site(id: String, at: Any) =
    JSONObject().put("id", id).put("at", at).put("label", id)
      .put("url", "${Pane.LAUNCHER_ORIGIN}/launcher/grid.html").put("appHosts", listOf(Pane.LAUNCHER_HOST)).put("signInHosts", emptyList<String>())
      .put("desktopMode", false).put("hiddenElements", emptyList<String>()).put("launcher", true)

  private fun layout(vararg panes: JSONObject) =
    JSONObject().put("version", 2).put("panes", panes.toList()).put("settings", JSONObject()).put("appData", JSONObject()).toString()

  @Test
  fun `an off-map pane is in the layout but not on the map`() {
    val home = site("home", JSONObject().put("x", 0).put("y", 0))
    val calendar = JSONObject().put("id", "calendar").put("at", JSONObject.NULL).put("label", "Calendar").put("appWidgets", AppWidgetGrid(4, 6, 6, 8, 8, padding = false, radiusDp = 0, boxes = emptyList()).toJson())
    val config = LauncherConfig.parse(layout(home, calendar))
    assertEquals(listOf("home"), config.panes.map { it.id })
    assertEquals(listOf("calendar"), config.offMap.map { it.id })
    assertEquals(listOf("home", "calendar"), config.allPanes.map { it.id })
    assertNull(config.entry("calendar"))
    assertEquals("Calendar", config.pane("calendar")?.label)
  }

  @Test
  fun `a pane without at, two panes with one id, and a layout with Home off the map are refused`() {
    val home = site("home", JSONObject().put("x", 0).put("y", 0))
    assertThrows(IllegalArgumentException::class.java) { LauncherConfig.parse(layout(home, site("lost", JSONObject.NULL).also { it.remove("at") })) }
    assertThrows(IllegalArgumentException::class.java) { LauncherConfig.parse(layout(home, site("home", JSONObject.NULL))) }
    assertThrows(IllegalArgumentException::class.java) { LauncherConfig.parse(layout(site("home", JSONObject.NULL))) }
  }
}
