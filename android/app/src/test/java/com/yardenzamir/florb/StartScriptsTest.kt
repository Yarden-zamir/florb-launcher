package com.yardenzamir.florb

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Page changes and bursts of changes build the init script of a launcher pane once, and an old build never lands. */
class StartScriptsTest {
  @Test
  fun `a burst of changes needs one build`() {
    val rounds = InitRounds()
    rounds.lands(rounds.begin())
    assertFalse(rounds.needsBuild())
    assertTrue(rounds.changed())
    assertFalse(rounds.changed())
    assertFalse(rounds.changed())
    assertTrue(rounds.needsBuild())
  }

  @Test
  fun `a load during a build in the background builds again, and the older build does not land`() {
    val rounds = InitRounds()
    rounds.lands(rounds.begin())
    rounds.changed()
    val background = rounds.begin()
    // The state did not change again, but the background build did not land: a load must not start with the old script.
    assertTrue(rounds.needsBuild())
    val now = rounds.begin()
    assertTrue(rounds.lands(now))
    assertFalse(rounds.lands(background))
    assertFalse(rounds.needsBuild())
  }

  @Test
  fun `a change during a build needs another build`() {
    val rounds = InitRounds()
    val first = rounds.begin()
    assertTrue(rounds.changed())
    assertTrue(rounds.lands(first))
    assertTrue(rounds.needsBuild())
  }

  @Test
  fun `the font size of Android reaches a page between 1 and 2`() {
    fun value(scale: Float) = Regex("'--font-scale','([^']+)'").find(StartScripts.fontScale(scale))?.groupValues?.get(1)
    assertEquals(listOf("1.0", "1.0", "1.3", "2.0"), listOf(0.85f, 1f, 1.3f, 3f).map(::value))
  }

  @Test
  fun `visible is the pane of the page or of the mini pane`() {
    assertTrue(PaneVisibility.shown("home", "home", null, emptyMap(), inFront = true))
    assertTrue(PaneVisibility.shown("search", "home", "search", emptyMap(), inFront = true))
    assertFalse(PaneVisibility.shown("drawer", "home", "search", emptyMap(), inFront = true))
    assertFalse(PaneVisibility.shown("drawer", null, null, emptyMap(), inFront = true))
  }

  @Test
  fun `behind another app or the lock screen no pane is visible`() {
    assertFalse(PaneVisibility.shown("home", "home", null, emptyMap(), inFront = false))
    assertFalse(PaneVisibility.shown("search", "home", "search", emptyMap(), inFront = false))
  }

  @Test
  fun `a grid in a portal is visible while the grid of its portal is`() {
    val hosts = mapOf("work" to "home", "inner" to "work")
    assertTrue(PaneVisibility.shown("work", "home", null, hosts, inFront = true))
    assertTrue(PaneVisibility.shown("inner", "home", null, hosts, inFront = true))
    assertFalse(PaneVisibility.shown("work", "drawer", null, hosts, inFront = true))
    // The grid of the portal is in the mini pane.
    assertTrue(PaneVisibility.shown("work", "drawer", "home", hosts, inFront = true))
    // A pane on the map that a portal shows has left its cell: its page shows no pane.
    assertFalse(PaneVisibility.shown("work", "work", null, hosts, inFront = true))
  }
}
