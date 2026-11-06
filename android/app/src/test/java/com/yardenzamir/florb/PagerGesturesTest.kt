package com.yardenzamir.florb

import com.yardenzamir.florb.PagerGestures.Axis
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PagerGesturesTest {
  private val slop = 20

  @Test
  fun `small and diagonal moves wait, clear moves pick an axis`() {
    assertNull(PagerGestures.axis(10f, 5f, slop))
    assertNull(PagerGestures.axis(30f, 28f, slop))
    assertEquals(Axis.HORIZONTAL, PagerGestures.axis(-40f, 10f, slop))
    assertEquals(Axis.VERTICAL, PagerGestures.axis(5f, 30f, slop))
    assertEquals(Axis.VERTICAL, PagerGestures.axis(20f, -60f, slop))
  }

  private fun settle(start: Int, scroll: Int, velocity: Float, lowest: Int = start - 1, highest: Int = start + 1) =
    PagerGestures.settle(start, scroll, pageSize = 1000, velocity = velocity, minFlingVelocity = 400, lowest = lowest, highest = highest)

  @Test
  fun `a slow release goes to the nearest page, also after a long hold or a reversed drag`() {
    assertEquals(1, settle(start = 1, scroll = 1400, velocity = 0f))
    assertEquals(2, settle(start = 1, scroll = 1600, velocity = 0f))
    assertEquals(1, settle(start = 1, scroll = 1100, velocity = 100f))
  }

  @Test
  fun `a fling goes one page in its direction and never past a missing page`() {
    assertEquals(2, settle(start = 1, scroll = 1100, velocity = -900f))
    assertEquals(0, settle(start = 1, scroll = 900, velocity = 900f))
    assertEquals(2, settle(start = 1, scroll = 2000, velocity = -5000f))
    // No page on the right: a fling toward it stays.
    assertEquals(1, settle(start = 1, scroll = 1200, velocity = -5000f, highest = 1))
    // A fling against the drag direction returns to the start page.
    assertEquals(1, settle(start = 1, scroll = 1300, velocity = 900f))
  }

  @Test
  fun `finds the cells on screen while settled and during a drag`() {
    val cells = listOf(0 to 0, -1 to 0, 1 to 0, 0 to -1)
    // minX = -1, maxY = 0: Home sits at (1000, 0) on a 1000 x 2000 pager.
    org.junit.Assert.assertEquals(setOf(0 to 0), PagerGestures.onScreen(cells, 1000, 0, 1000, 2000, -1, 0))
    org.junit.Assert.assertEquals(setOf(0 to 0, -1 to 0), PagerGestures.onScreen(cells, 999, 0, 1000, 2000, -1, 0))
    org.junit.Assert.assertEquals(setOf(0 to 0, 0 to -1), PagerGestures.onScreen(cells, 1000, 1, 1000, 2000, -1, 0))
  }
}
