package com.yardenzamir.florb

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** README R82: the phone tests the context rules of focus modes; the first mode that matches wins. */
class FocusRulesTest {
  private val friday = 5
  private val saturday = 6
  private fun at(hour: Int, minute: Int = 0, weekday: Int = friday) = FocusRules.Facts(hour * 60 + minute, weekday)

  private val night = FocusRules.Condition.Time(22 * 60, 6 * 60, setOf(friday))

  @Test
  fun `a time window holds from its start to its end, also past midnight on the next day`() {
    val work = FocusRules.Condition.Time(9 * 60, 17 * 60, setOf(1, 2, 3, 4, 5))
    assertTrue(FocusRules.matches(work, at(9)))
    assertFalse(FocusRules.matches(work, at(17)))
    assertFalse(FocusRules.matches(work, at(10, weekday = saturday)))
    assertTrue(FocusRules.matches(night, at(23)))
    assertTrue(FocusRules.matches(night, at(5, 59, weekday = saturday)))
    assertFalse(FocusRules.matches(night, at(5, 59)))
    assertFalse(FocusRules.matches(night, at(6, weekday = saturday)))
    assertTrue(FocusRules.matches(FocusRules.Condition.Time(0, 0, setOf(friday)), at(13)))
  }

  @Test
  fun `names compare in any case, and all and any combine`() {
    val facts = at(12).copy(wifi = "Office ", bluetooth = setOf("My CAR"), charging = true)
    assertTrue(FocusRules.matches(FocusRules.Condition.Wifi("office"), facts))
    assertTrue(FocusRules.matches(FocusRules.Condition.Bluetooth("my car"), facts))
    assertFalse(FocusRules.matches(FocusRules.Condition.Headphones, facts))
    val conditions = listOf(FocusRules.Condition.Charging, FocusRules.Condition.Headphones)
    assertFalse(FocusRules.matches(FocusRules.Rule(all = true, conditions), facts))
    assertTrue(FocusRules.matches(FocusRules.Rule(all = false, conditions), facts))
  }

  @Test
  fun `the first mode of the layout whose rule matches wins, and a mode without a rule never does`() {
    fun mode(id: String, rule: FocusRules.Rule?) = FocusModes.Mode(id, id, emptyMap(), null, rule)
    val charging = FocusRules.Rule(true, listOf(FocusRules.Condition.Charging))
    val modes = listOf(mode("hand", null), mode("night", FocusRules.Rule(true, listOf(night))), mode("desk", charging))
    assertEquals("night", FocusRules.pick(modes, at(23).copy(charging = true)))
    assertEquals("desk", FocusRules.pick(modes, at(12).copy(charging = true)))
    assertNull(FocusRules.pick(modes, at(12)))
  }

  @Test
  fun `the timer waits until the next start or end of a window`() {
    val modes = listOf(FocusModes.Mode("night", "Night", emptyMap(), null, FocusRules.Rule(true, listOf(night))))
    assertEquals(60, FocusRules.minutesToNextEdge(modes, 21 * 60))
    assertEquals(7 * 60, FocusRules.minutesToNextEdge(modes, 23 * 60))
    // At the edge itself: the next one, never 0.
    assertEquals(8 * 60, FocusRules.minutesToNextEdge(modes, 22 * 60))
    assertNull(FocusRules.minutesToNextEdge(emptyList(), 0))
  }

  @Test
  fun `a rule reads from the layout, and a broken one is refused`() {
    val rule =
      FocusRules.parse(JSONObject("""{"match":"any","conditions":[{"kind":"time","from":1320,"to":360,"days":[5]},{"kind":"wifi","ssid":"Office"},{"kind":"bluetooth","name":"Car"},{"kind":"charging"},{"kind":"headphones"}]}"""), "when")
    assertEquals(FocusRules.Rule(false, listOf(night, FocusRules.Condition.Wifi("Office"), FocusRules.Condition.Bluetooth("Car"), FocusRules.Condition.Charging, FocusRules.Condition.Headphones)), rule)
    assertTrue(rule.needsLocation && rule.needsBluetooth)
    for (text in listOf("""{"match":"all","conditions":[]}""", """{"match":"all","conditions":[{"kind":"place"}]}""", """{"match":"all","conditions":[{"kind":"time","from":0,"to":1440,"days":[1]}]}""")) {
      assertThrows(text, FocusModes.Broken::class.java) { FocusRules.parse(JSONObject(text), "when") }
    }
  }

  @Test
  fun `Auto ends the choice by hand, and the pages see who picked the mode`() {
    val state = FocusState(rule = "night").withManual("desk", until = null)
    fun fields(json: JSONObject) = listOf(json.opt("mode"), json.opt("allowAppsUntil"), json.getBoolean("byHand"), json.getJSONArray("missing").toString())
    assertEquals(listOf("desk", JSONObject.NULL, true, "[\"wifi\"]"), fields(state.pageJson(0, listOf("wifi"))))
    assertEquals(listOf("night", JSONObject.NULL, false, "[]"), fields(state.withoutManual().pageJson(0)))
  }
}
