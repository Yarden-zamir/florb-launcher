package com.yardenzamir.florb

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** README R83: an automation runs when its rule starts to match, within its limits, and only Florb actions. */
class AutomationsTest {
  private val minute = 60_000L

  @Test
  fun `it runs on the edge, never on the first test or while the rule keeps matching`() {
    val gate = Automations.Gate()
    assertEquals(Automations.Decision.NOTHING, gate.step("a", true, 0))
    assertEquals(Automations.Decision.NOTHING, gate.step("a", true, minute))
    assertEquals(Automations.Decision.NOTHING, gate.step("a", false, 2 * minute))
    assertEquals(Automations.Decision.RUN, gate.step("a", true, 20 * minute))
    assertEquals(Automations.Decision.NOTHING, gate.step("a", true, 21 * minute))
  }

  @Test
  fun `at most once in 10 minutes per automation and 10 times an hour in all`() {
    val gate = Automations.Gate()
    gate.step("a", false, 0)
    assertEquals(Automations.Decision.RUN, gate.step("a", true, minute))
    gate.step("a", false, 2 * minute)
    assertEquals(Automations.Decision.TOO_SOON, gate.step("a", true, 3 * minute))
    gate.step("a", false, 4 * minute)
    assertEquals(Automations.Decision.RUN, gate.step("a", true, 11 * minute + 1))
    val busy = Automations.Gate()
    for (n in 0 until 11) busy.step("x$n", false, 0)
    val decisions = (0 until 11).map { busy.step("x$it", true, minute + it) }
    assertEquals(List(10) { Automations.Decision.RUN } + Automations.Decision.HOUR_FULL, decisions)
    busy.step("x10", false, 2 * minute)
    assertEquals(Automations.Decision.RUN, busy.step("x10", true, Automations.HOUR_MS + minute + 1))
  }

  @Test
  fun `an automation reads from the layout, and runs only Florb actions that open no screen to type in`() {
    fun focus(then: String) =
      JSONObject("""{"modes":[],"automations":[{"id":"car","name":"Car","when":{"match":"all","conditions":[{"kind":"bluetooth","name":"Car"}]},"then":"$then"}]}""")
    val parsed = Automations.parse(focus("florb://action/focus?mode=drive"))
    assertEquals(listOf(Automations.Automation("car", FocusRules.Rule(true, listOf(FocusRules.Condition.Bluetooth("Car"))), FlorbAction.Focus("drive", null))), parsed)
    assertEquals(FlorbAction.LastApp, Automations.parse(focus("florb://action/lastApp")).single().action)
    assertEquals(FlorbAction.App("com.spotify.music"), Automations.parse(focus("florb://action/app?package=com.spotify.music")).single().action)
    for (then in listOf("florb://add", "florb://action/editor", "https://example.com", "florb://action/list")) {
      assertThrows(then, FocusModes.Broken::class.java) { Automations.parse(focus(then)) }
    }
    assertEquals(emptyList<Automations.Automation>(), Automations.parse(JSONObject("""{"modes":[]}""")))
  }

  @Test
  fun `focus actions and Lock run at once, the others wait for the launcher`() {
    assertTrue(Automations.runsAtOnce(FlorbAction.Focus("work", null)))
    assertTrue(Automations.runsAtOnce(FlorbAction.Lock))
    assertFalse(Automations.runsAtOnce(FlorbAction.Pane("site-1")))
    assertFalse(Automations.runsAtOnce(FlorbAction.LastApp))
  }
}
