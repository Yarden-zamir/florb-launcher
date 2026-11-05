package com.yardenzamir.quietlauncher

import com.yardenzamir.quietlauncher.PagerGestures.Claim
import org.junit.Assert.assertEquals
import org.junit.Test

class PagerGesturesTest {
  private val slop = 20

  private fun claim(dx: Float, dy: Float, hasPage: Boolean = true, contentTakes: Boolean = false) =
    PagerGestures.claim(dx, dy, slop, hasPage, contentTakes)

  @Test
  fun `small moves wait, vertical moves belong to the content`() {
    assertEquals(Claim.UNDECIDED, claim(10f, 5f))
    assertEquals(Claim.CONTENT, claim(5f, 30f))
    assertEquals(Claim.CONTENT, claim(30f, 30f))
  }

  @Test
  fun `a clear sideways move belongs to the pager unless content or the edge takes it`() {
    assertEquals(Claim.PAGER, claim(-40f, 10f))
    assertEquals(Claim.CONTENT, claim(-40f, 10f, contentTakes = true))
    assertEquals(Claim.CONTENT, claim(40f, 10f, hasPage = false))
  }

  @Test
  fun `a diagonal move waits until one direction is clear`() {
    assertEquals(Claim.UNDECIDED, claim(30f, 28f))
    assertEquals(Claim.UNDECIDED, claim(25f, 22f))
    assertEquals(Claim.PAGER, claim(60f, 22f))
  }

  private fun settle(start: Int, scrollX: Int, velocity: Float) =
    PagerGestures.settlePage(start, scrollX, pageWidth = 1000, velocityX = velocity, minFlingVelocity = 400, pageCount = 3)

  @Test
  fun `a slow release goes to the nearest page, also after a long hold or a reversed drag`() {
    assertEquals(1, settle(start = 1, scrollX = 1400, velocity = 0f))
    assertEquals(2, settle(start = 1, scrollX = 1600, velocity = 0f))
    assertEquals(1, settle(start = 1, scrollX = 1100, velocity = 100f))
  }

  @Test
  fun `a fling goes one page in its direction, never more and never past the ends`() {
    assertEquals(2, settle(start = 1, scrollX = 1100, velocity = -900f))
    assertEquals(0, settle(start = 1, scrollX = 900, velocity = 900f))
    assertEquals(2, settle(start = 1, scrollX = 2000, velocity = -5000f))
    assertEquals(0, settle(start = 0, scrollX = 0, velocity = 5000f))
    // A fling against the drag direction returns to the start page.
    assertEquals(1, settle(start = 1, scrollX = 1300, velocity = 900f))
  }
}
