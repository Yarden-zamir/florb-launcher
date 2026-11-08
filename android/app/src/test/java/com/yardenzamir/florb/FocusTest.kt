package com.yardenzamir.florb

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Test

/** README R81: which focus mode is on, and the map cells of the panes in a mode. */
class FocusTest {
  private fun pane(id: String, x: Int?, y: Int?) =
    JSONObject().put("id", id).put("at", if (x == null || y == null) JSONObject.NULL else JSONObject().put("x", x).put("y", y)).put("label", id)
      .put("url", "${Pane.LAUNCHER_ORIGIN}/launcher/grid.html").put("appHosts", listOf(Pane.LAUNCHER_HOST)).put("signInHosts", emptyList<String>())
      .put("desktopMode", false).put("hiddenElements", emptyList<String>()).put("launcher", true)

  private fun layout(modes: String) =
    LauncherConfig.parse(
      JSONObject().put("version", 2)
        .put("panes", listOf(pane("home", 0, 0), pane("news", 1, 0), pane("work", null, null), pane("games", 0, 1)))
        .put("settings", JSONObject())
        .put("appData", JSONObject().put(Pane.LAUNCHER_ORIGIN, JSONObject().put("focus", JSONObject(modes))))
        .toString()
    )

  private fun cells(config: LauncherConfig) = config.panes.associate { it.id to (it.x to it.y) }

  @Test
  fun `a choice by hand holds until the rules pick another mode or its time ends`() {
    val ruled = FocusState().withRule("work")
    assertEquals("work", ruled.mode(0))
    val manual = ruled.withManual("night", until = 100)
    assertEquals("night", manual.mode(99))
    assertEquals("work", manual.mode(100))
    // "No mode" by hand wins over the rules too.
    assertNull(ruled.withManual(null, until = null).mode(0))
    // The same rule mode again keeps the choice; another one ends it.
    assertSame(manual, manual.withRule("work"))
    assertEquals(FocusState(rule = "weekend"), manual.withRule("weekend"))
    assertEquals(FocusState(rule = "work"), manual.at(100))
    assertEquals(100L, manual.nextEnd())
  }

  @Test
  fun `the state reads back, and a stored state that does not read is no state`() {
    val state = FocusState(FocusState.Manual(null, 5), "work", 9)
    assertEquals(state, FocusState.fromJson(state.toJson().toString()))
    assertEquals(FocusState(), FocusState.fromJson("{broken"))
    val page = state.pageJson(0)
    assertEquals(listOf(JSONObject.NULL, 9L, true), listOf(page.opt("mode"), page.getLong("allowAppsUntil"), page.getBoolean("byHand")))
  }

  @Test
  fun `a mode moves panes, puts off-map panes on the map, takes panes off it and can change Home`() {
    val config = layout("""{"modes":[{"id":"work","name":"Work","panes":{"work":{"x":0,"y":0},"home":{"x":-1,"y":0},"games":null},"grids":{},"hideApps":[]}]}""")
    val shown = FocusModes.display(config, "work")
    assertEquals(mapOf("home" to (-1 to 0), "news" to (1 to 0), "work" to (0 to 0)), cells(shown))
    assertEquals(listOf("games"), shown.offMap.map { it.id })
    // The layout order stays.
    assertEquals(listOf("home", "news", "work"), shown.panes.map { it.id })
  }

  @Test
  fun `a pane on a cell that the mode gives to another pane leaves the map`() {
    val config = layout("""{"modes":[{"id":"work","name":"Work","panes":{"work":{"x":1,"y":0}},"grids":{},"hideApps":[],"pageDots":{"shown":false,"holdMs":400}}]}""")
    val shown = FocusModes.display(config, "work")
    assertEquals(mapOf("home" to (0 to 0), "work" to (1 to 0), "games" to (0 to 1)), cells(shown))
    assertEquals(listOf("news"), shown.offMap.map { it.id })
    assertEquals(LauncherConfig.PageDots(false, 400), shown.pageDots)
  }

  @Test
  fun `a mode without a Home, an unknown mode and no mode show the layout as it is`() {
    val config = layout("""{"modes":[{"id":"bad","name":"Bad","panes":{"home":null},"grids":{},"hideApps":[]}]}""")
    val problems = mutableListOf<String>()
    assertEquals(cells(config), cells(FocusModes.display(config, "bad") { problems.add(it) }))
    assertEquals(1, problems.size)
    assertSame(config, FocusModes.display(config, "gone"))
    assertSame(config, FocusModes.display(config, null))
  }

  @Test
  fun `modes that do not read are broken, and the launcher shows the layout`() {
    val config = layout("""{"modes":[{"id":"Not An Id","name":"x","panes":{}}]}""")
    assertThrows(FocusModes.Broken::class.java) { FocusModes.modes(config) }
    assertSame(config, FocusModes.display(config, "x"))
  }

  @Test
  fun `the focus actions read back and refuse bad modes and times`() {
    for (action in listOf(FlorbAction.Focus("deep-work", null), FlorbAction.Focus("work", 90), FlorbAction.FocusOff, FlorbAction.NextFocus)) {
      assertEquals(action, FlorbActions.parse(action.uri))
    }
    for (text in listOf("florb://action/focus", "florb://action/focus?mode=Work", "florb://action/focus?mode=work&minutes=0", "florb://action/focus?mode=work&minutes=1441", "florb://action/focus?mode=work&x=1")) {
      assertThrows(text, FlorbActions.Refused::class.java) { FlorbActions.parse(text) }
    }
  }
}
