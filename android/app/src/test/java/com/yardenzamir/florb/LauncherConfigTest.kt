package com.yardenzamir.florb

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** README R67: a layout that the phone cannot read shows what failed, never an empty screen. */
class LauncherConfigTest {
  private fun home() =
    JSONObject().put("id", "home").put("at", JSONObject().put("x", 0).put("y", 0)).put("label", "Home")
      .put("url", "${Pane.LAUNCHER_ORIGIN}/launcher/grid.html").put("appHosts", listOf(Pane.LAUNCHER_HOST)).put("signInHosts", emptyList<String>())
      .put("desktopMode", false).put("hiddenElements", emptyList<String>()).put("launcher", true)

  private fun layout(vararg panes: JSONObject) =
    JSONObject().put("version", 2).put("panes", panes.toList()).put("settings", JSONObject()).put("appData", JSONObject()).toString()

  /** An Android widget pane of Florb 2.9 or earlier: a list of providers, before `convert-widget-grid`. */
  private val oldWidgetPane =
    JSONObject().put("id", "widgets").put("at", JSONObject().put("x", 0).put("y", 2)).put("label", "Widgets")
      .put("appWidgets", JSONArray(listOf("com.google.android.keep/.WidgetProvider")))

  @Test
  fun `an Android widget pane that the phone cannot read shows a problem, and the rest of the layout shows`() {
    val json = layout(home(), oldWidgetPane)
    val config = LauncherConfig.forDisplay(json)
    assertTrue(config.complete)
    assertTrue(config.pane("home") is Pane)
    val problem = config.pane("widgets") as ProblemPane
    assertEquals("appWidgets", problem.kind)
    assertTrue(problem.problem.contains("convert-widget-grid"))
    // A layout that is stored still has to be valid.
    assertThrows(IllegalArgumentException::class.java) { LauncherConfig.parse(json) }
  }

  @Test
  fun `a layout that the phone cannot read shows a problem as Home, and keeps everything on the phone`() {
    val config = LauncherConfig.forDisplay(layout(oldWidgetPane))
    assertFalse(config.complete)
    val home = config.paneAt(0, 0)?.pane as ProblemPane
    assertTrue(home.problem.contains("no Home pane"))
    assertFalse(LauncherConfig.forDisplay("{").complete)
    assertSame(LauncherConfig.FALLBACK, LauncherConfig.forDisplay(""))
  }

  @Test
  fun `closed websites show a problem with a retry, and Home and its data stay (README R79)`() {
    val site = JSONObject(home().toString()).put("id", "news").put("at", JSONObject().put("x", 1).put("y", 0)).put("url", "https://news.example/").put("appHosts", JSONArray(listOf("news.example"))).put("launcher", false)
    val config = LauncherConfig.parse(layout(home(), site)).withoutWebsites("It crashed")
    assertTrue(config.pane("home") is Pane)
    assertEquals(ProblemPane("news", "Home", "site", "It crashed", retry = true), config.paneAt(1, 0)?.pane)
    assertTrue(config.complete)
  }
}
