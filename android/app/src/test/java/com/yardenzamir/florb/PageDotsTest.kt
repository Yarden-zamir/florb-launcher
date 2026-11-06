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
  fun `a tap goes to the nearest dot`() {
    assertEquals(Cell(1, 0, true), DotsGeometry.cellAt(cells, sizes, 0f, 0f, 500f, 5f, nearest = true))
  }
}
