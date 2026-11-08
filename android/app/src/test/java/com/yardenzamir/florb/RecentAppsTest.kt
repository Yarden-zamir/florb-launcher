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

  @Test
  fun `usage takes the newer last use and fills missing windows with 0`() {
    val opened = listOf("a" to 10L, "a" to 40L, "gone" to 50L)
    val lastUsed = mapOf("a" to 30L, "b" to 20L, "c" to 0L)
    val foreground = mapOf("day" to mapOf("a" to 5L), "week" to mapOf("a" to 7L, "b" to 3L))
    val usage = RecentApps.usageOf(opened, lastUsed, foreground, setOf("a", "b", "c"))
    assertEquals(setOf("a", "b"), usage.keys)
    assertEquals(RecentApps.Usage(40L, mapOf("day" to 5L, "week" to 7L, "month" to 0L)), usage["a"])
    assertEquals(RecentApps.Usage(20L, mapOf("day" to 0L, "week" to 3L, "month" to 0L)), usage["b"])
  }

  @Test
  fun `categories have the names of protocol ts`() {
    assertEquals("game", LauncherAppList.categoryName(0))
    assertEquals("accessibility", LauncherAppList.categoryName(8))
    assertEquals(null, LauncherAppList.categoryName(-1))
  }
}
