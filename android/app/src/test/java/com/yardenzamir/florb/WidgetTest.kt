package com.yardenzamir.florb

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetTest {
  /** The same text as the policy test in __tests__/widget.test.ts: the two copies must stay equal. */
  @Test
  fun `the policy allows inline code and https loads only from the listed hosts`() {
    assertEquals(
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; " +
        "connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'",
      Widget("", emptyList()).policy(),
    )
    assertEquals(
      "default-src 'none'; script-src 'unsafe-inline' https://api.example.com https://*.cdn.net; style-src 'unsafe-inline' https://api.example.com https://*.cdn.net; " +
        "img-src data: blob: https://api.example.com https://*.cdn.net; font-src data: https://api.example.com https://*.cdn.net; " +
        "media-src data: blob: https://api.example.com https://*.cdn.net; connect-src https://api.example.com https://*.cdn.net; " +
        "frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'",
      Widget("", listOf("api.example.com", "*.cdn.net")).policy(),
    )
  }

  @Test
  fun `a host cannot add a directive or name a host of Florb`() {
    for (bad in listOf("a.com; script-src *", "A.com", "*", "*.com x", "-a.com", "appassets.androidplatform.net", "*.androidplatform.net", "x.widget.florb.invalid", "invalid", "")) {
      assertThrows(bad, IllegalArgumentException::class.java) { Widget("", listOf(bad)) }
    }
    assertThrows(IllegalArgumentException::class.java) { Widget("x".repeat(Widget.HTML_LIMIT + 1), emptyList()) }
  }

  @Test
  fun `requests go out only to the listed hosts over https`() {
    val widget = Widget("", listOf("api.example.com", "*.cdn.net"))
    assertTrue(widget.allows("https://api.example.com/x"))
    assertTrue(widget.allows("https://a.cdn.net/font.woff"))
    assertFalse(widget.allows("http://api.example.com/x"))
    assertFalse(widget.allows("https://cdn.net.evil.test/"))
    assertFalse(widget.allows("https://appassets.androidplatform.net/launcher/grid.html"))
  }

  @Test
  fun `each widget pane has its own origin and no bridge`() {
    val pane = Pane.widgetPane("clock", "Clock", Widget("<p>hi</p>", emptyList()))
    assertTrue(pane.origin.endsWith(".${Widget.DOMAIN}"))
    assertNotEquals(pane.origin, Pane.widgetPane("note", "Note", Widget("", emptyList())).origin)
    assertFalse(pane.launcher)
    assertEquals("widget", pane.kind)
    assertThrows(IllegalArgumentException::class.java) { pane.copy(launcher = true) }
    assertThrows(IllegalArgumentException::class.java) { pane.copy(script = "alert(1)") }
    assertThrows(IllegalArgumentException::class.java) { pane.copy(widget = null) }
  }

  @Test
  fun `a widget tile comes from the grid pane's items, and a broken one gives nothing`() {
    fun data(widget: JSONObject) =
      JSONObject().put("pane:home", JSONObject().put("items", JSONArray()
        .put(JSONObject().put("id", "a1").put("tile", JSONObject().put("kind", "app").put("packageName", "a.b")))
        .put(JSONObject().put("id", "w1").put("tile", JSONObject().put("kind", "widget").put("widget", widget)))))
    val good = data(JSONObject().put("html", "<p>hi</p>").put("hosts", JSONArray().put("a.com")))
    assertEquals(Widget("<p>hi</p>", listOf("a.com")), Widget.tile(good, "home", "w1"))
    assertEquals(null, Widget.tile(good, "home", "a1"))
    assertEquals(null, Widget.tile(good, "other", "w1"))
    assertEquals(null, Widget.tile(null, "home", "w1"))
    assertEquals(null, Widget.tile(data(JSONObject().put("html", "x").put("hosts", JSONArray().put("a.com; script-src *"))), "home", "w1"))
  }

  @Test
  fun `the configuration reads a widget pane`() {
    val home = JSONObject().put("id", "home").put("at", JSONObject().put("x", 0).put("y", 0)).put("label", "Home")
      .put("url", "${Pane.LAUNCHER_ORIGIN}/launcher/grid.html").put("appHosts", listOf(Pane.LAUNCHER_HOST)).put("signInHosts", emptyList<String>())
      .put("desktopMode", false).put("hiddenElements", emptyList<String>()).put("launcher", true)
    val clock = JSONObject().put("id", "clock").put("at", JSONObject().put("x", 1).put("y", 0)).put("label", "Clock")
      .put("widget", JSONObject().put("html", "<p>12:00</p>").put("hosts", listOf("api.example.com")))
    val config = JSONObject().put("version", 2).put("panes", listOf(home, clock)).put("settings", JSONObject()).put("appData", JSONObject())
    val pane = LauncherConfig.parse(config.toString()).paneAt(1, 0)!!.pane as Pane
    assertEquals(Widget("<p>12:00</p>", listOf("api.example.com")), pane.widget)
    assertEquals("${Widget.origin("clock")}/", pane.url)
  }
}
