package com.yardenzamir.florb

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** README R67 (always a way to the settings) and R79 (a page that ends its renderer again and again). */
class HomeGuardsTest {
  @Test
  fun `four quick presses of Home open the card, and a double press does not`() {
    val presses = HomePresses()
    assertEquals(listOf(false, false, false, true), listOf(0L, 400L, 800L, 1200L).map(presses::press))
    // The next press starts to count again.
    assertFalse(presses.press(1600))
  }

  @Test
  fun `slow presses of Home never open the card`() {
    val presses = HomePresses()
    assertFalse((0L..20L).any { presses.press(it * 1500) })
  }

  @Test
  fun `the third crash of the renderer in a minute closes the websites`() {
    val crashes = RendererCrashes()
    assertFalse(crashes.crashed(0))
    // The other panes of the same renderer.
    assertFalse((1L..10L).any { crashes.crashed(it) })
    assertFalse(crashes.crashed(5_000))
    assertTrue(crashes.crashed(10_000))
    assertFalse(crashes.crashed(15_000))
  }

  @Test
  fun `crashes far apart load the page again each time`() {
    val crashes = RendererCrashes()
    assertFalse((0L..10L).any { crashes.crashed(it * 31_000) })
  }
}
