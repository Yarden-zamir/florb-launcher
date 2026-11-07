package com.yardenzamir.florb

import com.yardenzamir.florb.DotsGeometry.Sizes
import com.yardenzamir.florb.PageDotsView.Cell
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Where the page dots and the quick map put each pane, and which pane a finger picks. */
class PageDotsTest {
  // Yarden's map: a row of five with Home at 0, 0, and the app list below Home.
  private val cells = listOf(-3, -2, -1, 0, 1).map { Cell(it, 0, true) } + Cell(0, -1, true)
  private val sizes = Sizes(dot = 10f, gap = 5f)

  @Test
  fun `the map is as wide as its columns and as tall as its rows`() {
    assertEquals(5 * 10f + 4 * 5f to 2 * 10f + 5f, DotsGeometry.mapSize(cells, sizes))
    assertEquals(0f to 0f, DotsGeometry.mapSize(emptyList(), sizes))
  }

  @Test
  fun `a finger picks the cell under it, higher y on top`() {
    // Home is the fourth column of the top row; its centre is at 3 * 15 + 5, 5.
    assertEquals(Cell(0, 0, true), DotsGeometry.cellAt(cells, sizes, 0f, 0f, 50f, 5f, nearest = false))
    assertEquals(Cell(0, -1, true), DotsGeometry.cellAt(cells, sizes, 0f, 0f, 50f, 20f, nearest = false))
    // Below Home's left neighbour there is no pane.
    assertNull(DotsGeometry.cellAt(cells, sizes, 0f, 0f, 35f, 20f, nearest = false))
    assertNull(DotsGeometry.cellAt(cells, sizes, 0f, 0f, 500f, 5f, nearest = false))
  }

  @Test
  fun `collapsed, the dots are one height for every map, the current row and half of each neighbour`() {
    val dp = Sizes(dot = 6f, gap = 5f)
    // PAGE_DOTS_HEIGHT in src/config.ts: the window and 3 dp above and below.
    assertEquals(28f, DotsGeometry.collapsedWindow(dp) + 2 * 3f)
    assertEquals(listOf(1f, 0.45f, 0.45f, 0f), listOf(0, 1, -1, 2).map { DotsGeometry.rowFade(it) })
    // The app list row (y = -1) centred at 100: the top row sits one step above it.
    assertEquals(100f - 15f - 5f, DotsGeometry.topForRow(cells, sizes, -1, 100f))
    assertEquals(100f - 5f, DotsGeometry.topForRow(cells, sizes, 0, 100f))
  }

  @Test
  fun `a part of the map sits where it sits in the whole map`() {
    val bottomRow = cells.filter { it.y == -1 }
    assertEquals(3 * 15f, DotsGeometry.leftShift(cells, bottomRow, sizes))
    assertEquals(15f, DotsGeometry.topShift(cells, bottomRow, sizes))
  }

  @Test
  fun `a tap goes to the nearest dot`() {
    assertEquals(Cell(1, 0, true), DotsGeometry.cellAt(cells, sizes, 0f, 0f, 500f, 5f, nearest = true))
  }
}
