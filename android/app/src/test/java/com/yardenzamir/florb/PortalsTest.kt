package com.yardenzamir.florb

import com.yardenzamir.florb.BridgeMessages.PortalBox
import com.yardenzamir.florb.BridgeMessages.Refused
import com.yardenzamir.florb.BridgeMessages.Request
import com.yardenzamir.florb.PortalRules.Claim
import com.yardenzamir.florb.PortalRules.State
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** Portals (README R68): which portal shows a pane, the boxes, the touch rule and the bridge checks. */
class PortalsTest {
  private val panes = setOf("home", "second", "widgets", "site")
  private val order = listOf("home", "second", "widgets", "site")

  @Test
  fun `the first portal of a pane shows it, by layout order, and the others say elsewhere`() {
    val onSecond = Claim("second", "p1", "widgets")
    val onHome = Claim("home", "p2", "widgets")
    val again = Claim("home", "p3", "widgets")
    val site = Claim("home", "p4", "site")
    val states = PortalRules.assign(listOf(onSecond, onHome, again, site), panes, order)
    assertEquals(State.SHOWN, states[onHome])
    assertEquals(State.ELSEWHERE, states[again])
    assertEquals(State.ELSEWHERE, states[onSecond])
    assertEquals(State.SHOWN, states[site])
  }

  @Test
  fun `a missing pane, the grid itself and a loop of grids are unavailable`() {
    val missing = Claim("home", "p1", "gone")
    val self = Claim("home", "p2", "home")
    val secondOnHome = Claim("home", "p3", "second")
    val homeOnSecond = Claim("second", "p4", "home")
    val states = PortalRules.assign(listOf(missing, self, secondOnHome, homeOnSecond), panes, order)
    assertEquals(State.UNAVAILABLE, states[missing])
    assertEquals(State.UNAVAILABLE, states[self])
    assertEquals(State.SHOWN, states[secondOnHome])
    assertEquals(State.UNAVAILABLE, states[homeOnSecond])
    // A host that left the layout shows nothing.
    assertEquals(State.UNAVAILABLE, PortalRules.assign(listOf(Claim("old", "p", "widgets")), panes, order).values.single())
  }

  @Test
  fun `a box becomes pixels of the page, and a box outside the page or without a size is refused`() {
    fun box(x: Double, y: Double, width: Double, height: Double) = PortalBox("p", "widgets", x, y, width, height, 12.0, true)
    assertEquals(Box(20, 40, 820, 440), PortalRules.pixels(box(10.0, 20.0, 400.0, 200.0), 2f, 412f, 915f))
    // Within the slack at the edge.
    assertEquals(Box(-2, 0, 826, 200), PortalRules.pixels(box(-1.0, 0.0, 414.0, 100.0), 2f, 412f, 915f))
    assertNull(PortalRules.pixels(box(100.0, 800.0, 100.0, 200.0), 2f, 412f, 915f))
    assertNull(PortalRules.pixels(box(-10.0, 0.0, 100.0, 100.0), 2f, 412f, 915f))
    assertNull(PortalRules.pixels(box(0.0, 0.0, 0.0, 100.0), 2f, 412f, 915f))
  }

  @Test
  fun `a touch goes to the portal under it, unless the page has a layer open`() {
    val shown = mapOf("a" to Box(0, 0, 100, 100), "b" to Box(100, 0, 300, 100))
    assertEquals("a", PortalRules.touchTarget(10f, 10f, shown, pageBusy = false))
    assertEquals("b", PortalRules.touchTarget(100f, 99f, shown, pageBusy = false))
    assertNull(PortalRules.touchTarget(150f, 100f, shown, pageBusy = false))
    assertNull(PortalRules.touchTarget(10f, 10f, shown, pageBusy = true))
  }

  @Test
  fun `a touch on a tile over a portal goes to the page (README R77)`() {
    val shown = mapOf("a" to Box(0, 0, 100, 100))
    val covers = listOf(PortalRules.coverPixels(BridgeMessages.Bounds(10.0, 10.0, 20.0, 20.0), 2f))
    assertEquals(Box(20, 20, 60, 60), covers.single())
    assertNull(PortalRules.touchTarget(30f, 30f, shown, pageBusy = false, covers = covers))
    assertEquals("a", PortalRules.touchTarget(70f, 70f, shown, pageBusy = false, covers = covers))
  }

  private fun refusal(text: String): Refused = assertThrows(Refused::class.java) { BridgeMessages.parse(text) }

  @Test
  fun `reads portal reports and refuses bad boxes`() {
    val report = BridgeMessages.parse("""{"id":1,"type":"portals","seq":3,"items":[{"itemId":"p1","paneId":"widgets","x":4,"y":52.5,"width":200,"height":180,"radius":12,"live":true}]}""")
    assertEquals(Request.Portals(1, 3, listOf(PortalBox("p1", "widgets", 4.0, 52.5, 200.0, 180.0, 12.0, true))), report)
    assertTrue(BridgeMessages.bundledOnly(report))
    val item = """{"itemId":"p1","paneId":"widgets","x":0,"y":0,"width":10,"height":10,"radius":0,"live":true}"""
    assertTrue(refusal("""{"id":2,"type":"portals","seq":0,"items":[]}""").message!!.contains("seq"))
    assertTrue(refusal("""{"id":2,"type":"portals","seq":1,"items":[$item,$item]}""").message!!.contains("twice"))
    assertTrue(refusal("""{"id":2,"type":"portals","seq":1,"items":[${item.replace("\"radius\":0", "\"radius\":900")}]}""").message!!.contains("radius"))
    assertTrue(refusal("""{"id":2,"type":"portals","seq":1,"items":[${item.replace("\"live\":true", "\"live\":1")}]}""").message!!.contains("live"))
    val many = (1..41).joinToString(",") { item.replace("p1", "p$it") }
    assertTrue(refusal("""{"id":2,"type":"portals","seq":1,"items":[$many]}""").message!!.contains("at most"))
    assertEquals(Request.PortalSnapshot(3, "p1"), BridgeMessages.parse("""{"id":3,"type":"portalSnapshot","itemId":"p1"}"""))
  }

  @Test
  fun `a page adds off-map panes only, never a launcher pane`() {
    val added = BridgeMessages.parse("""{"id":1,"type":"addPane","pane":{"id":"widgets-1","at":null,"label":"Android widgets","appWidgets":{}}}""")
    assertTrue(added is Request.AddPane && BridgeMessages.bundledOnly(added))
    assertTrue(refusal("""{"id":2,"type":"addPane","pane":{"id":"w","at":{"x":1,"y":0},"label":"W"}}""").message!!.contains("off-map"))
    assertTrue(refusal("""{"id":2,"type":"addPane","pane":{"id":"w","label":"W"}}""").message!!.contains("off-map"))
    assertTrue(refusal("""{"id":2,"type":"addPane","pane":{"id":"s","at":null,"label":"S","url":"https://example.com","launcher":true}}""").message!!.contains("launcher"))
    assertTrue(refusal("""{"id":2,"type":"addPane","pane":"x"}""").message!!.contains("object"))
  }
}
