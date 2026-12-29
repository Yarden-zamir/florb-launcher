package com.yardenzamir.florb

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PageLocksTest {
  private val bundled = setOf("home", "drawer")

  @Test
  fun `a hold that a cancelled long press left on ends with its finger`() {
    val locks = PageLocks()
    locks.hold("drawer", true)
    assertTrue(locks.busy("drawer"))
    assertTrue(locks.fingerGone(bundled))
    assertFalse(locks.holdsPager("drawer"))
    // Its portals take touches again (README R68).
    assertFalse(locks.busy("drawer"))
    assertFalse(locks.fingerGone(bundled))
  }

  @Test
  fun `an open folder holds the pager between touches, until the page closes it`() {
    val locks = PageLocks()
    locks.hold("home", true)
    locks.layer("home", true)
    assertFalse(locks.fingerGone(bundled))
    assertTrue(locks.holdsPager("home"))
    locks.layer("home", false)
    assertTrue(locks.fingerGone(bundled))
  }

  @Test
  fun `a website that acts as a launcher keeps its hold`() {
    val locks = PageLocks()
    locks.hold("game", true)
    assertFalse(locks.fingerGone(bundled))
    assertTrue(locks.holdsPager("game"))
  }
}
