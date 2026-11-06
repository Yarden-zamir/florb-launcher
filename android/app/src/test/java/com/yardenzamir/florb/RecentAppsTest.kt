package com.yardenzamir.florb

import org.junit.Assert.assertEquals
import org.junit.Test

/** The order of the recent apps: each app once, at its last use, only launchable apps, at most [RecentApps.LIMIT]. */
class RecentAppsTest {
  @Test
  fun `keeps each app once at its last use, newest first`() {
    val opened = listOf("a" to 1L, "b" to 2L, "a" to 5L, "c" to 3L, "settings" to 9L)
    assertEquals(listOf("a", "c", "b"), RecentApps.newestFirst(opened, setOf("a", "b", "c")))
  }

  @Test
  fun `stops at the limit`() {
    val opened = (1..30).map { "app$it" to it.toLong() }
    val list = RecentApps.newestFirst(opened, opened.map { it.first }.toSet())
    assertEquals(RecentApps.LIMIT, list.size)
    assertEquals("app30", list.first())
  }
}
