package com.yardenzamir.florb

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** README R67 (always a way to the settings) and R79 (a page that ends its renderer again and again). */
class HomeGuardsTest {
  @Test
  fun `four quick presses of Home open the card, and a double press does not`() {
    val presses = Burst.homePresses()
    assertEquals(listOf(false, false, false, true), listOf(0L, 400L, 800L, 1200L).map(presses::hit))
    // The next press starts to count again.
    assertFalse(presses.hit(1600))
  }

  @Test
  fun `a person who keeps pressing Home always gets the card`() {
    for (count in 4..12) {
      val presses = Burst.homePresses()
      assertTrue("$count presses", (1..count).map { presses.hit(it * 200L) }.any { it })
    }
  }

  @Test
  fun `slow presses of Home never open the card`() {
    val presses = Burst.homePresses()
    assertFalse((0L..20L).any { presses.hit(it * 1500) })
  }

  @Test
  fun `the third crash of the renderer in a minute closes the websites`() {
    val crashes = Burst.rendererCrashes()
    assertFalse(crashes.hit(0))
    // The other panes of the same renderer.
    assertFalse((1L..10L).any { crashes.hit(it) })
    assertFalse(crashes.hit(5_000))
    assertTrue(crashes.hit(10_000))
    assertFalse(crashes.hit(15_000))
  }

  @Test
  fun `crashes far apart load the page again each time`() {
    val crashes = Burst.rendererCrashes()
    assertFalse((0L..10L).any { crashes.hit(it * 31_000) })
  }
}
