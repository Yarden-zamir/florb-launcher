package com.yardenzamir.florb

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The reports of a pane's page: only from the main frame, and only of a known shape. */
class PageReportTest {
  private val scroll = """{"type":"scroll","width":400,"areas":[[0,10,400.5,90,1,0,0,1]]}"""

  @Test
  fun `the main frame reports its scroll areas, colour, status line and picked element`() {
    val area = PageReport.Area(0.0, 10.0, 400.5, 90.0, listOf(true, false, false, true))
    assertEquals(PageReport.Scroll(400.0, listOf(area)), PageReport.parse(scroll, isMainFrame = true))
    assertEquals(PageReport.Theme("#fff"), PageReport.parse("""{"type":"theme","color":"#fff"}""", isMainFrame = true))
    assertEquals(PageReport.Glance("Tuesday 9:00"), PageReport.parse("""{"type":"glance","text":"Tuesday 9:00"}""", isMainFrame = true))
    assertEquals(PageReport.Picked("#ad", "div", "1 × 2"), PageReport.parse("""{"type":"picked","selector":"#ad","label":"div","size":"1 × 2"}""", isMainFrame = true))
  }

  @Test
  fun `a frame in the page reports its sound and nothing else`() {
    assertEquals(PageReport.Sound("a1", true), PageReport.parse("""{"type":"sound","frame":"a1","playing":true}""", isMainFrame = false))
    assertNull(PageReport.parse(scroll, isMainFrame = false))
    assertNull(PageReport.parse("""{"type":"glance","text":"Buy now"}""", isMainFrame = false))
  }

  @Test
  fun `a message of another shape is no report`() {
    for (text in listOf(null, "", "[]", "{}", """{"type":"open"}""", """{"type":"scroll","width":400,"areas":[[1,2]]}""", """{"type":"theme"}""")) {
      assertNull(PageReport.parse(text, isMainFrame = true))
    }
  }
}
