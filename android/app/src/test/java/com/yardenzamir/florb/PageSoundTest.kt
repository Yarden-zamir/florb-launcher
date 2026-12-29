package com.yardenzamir.florb

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** README R37: behind another app, a pane goes on only while it plays sound. */
class PageSoundTest {
  private val sound = PageSound()

  private fun awake(now: Long, phonePlays: Boolean = true, inCall: Boolean = false) = sound.keepsAwake(now, phonePlays, inCall)

  @Test
  fun `a silent page sleeps at once, also while another app plays`() = assertFalse(awake(0))

  @Test
  fun `a page that plays goes on, and sleeps after its sound ends`() {
    sound.report("main", playing = true, now = 0)
    assertTrue(awake(3_600_000))
    sound.report("main", playing = false, now = 3_600_000)
    assertTrue(awake(3_610_000))
    assertFalse(awake(3_615_000))
  }

  @Test
  fun `the gap between two songs keeps the page awake`() {
    sound.report("main", playing = true, now = 0)
    sound.report("main", playing = false, now = 100_000)
    assertTrue(awake(108_000, phonePlays = false))
    sound.report("main", playing = true, now = 110_000)
    assertTrue(awake(200_000))
  }

  @Test
  fun `a frame that claims sound while the phone is silent keeps nothing awake`() {
    sound.report("ad", playing = true, now = 0)
    assertTrue(awake(5_000, phonePlays = false))
    assertFalse(awake(20_000, phonePlays = false))
  }

  @Test
  fun `one of two frames that stops does not end the sound of the other`() {
    sound.report("player", playing = true, now = 0)
    sound.report("ad", playing = true, now = 0)
    sound.report("ad", playing = false, now = 1_000)
    assertTrue(awake(60_000))
  }

  @Test
  fun `a call that interrupts the sound does not put the page to sleep`() {
    sound.report("main", playing = true, now = 0)
    sound.report("main", playing = false, now = 100_000)
    for (now in 110_000L..600_000L step 10_000) assertTrue(awake(now, inCall = true))
    assertTrue(awake(605_000, phonePlays = false))
    assertFalse(awake(620_000, phonePlays = false))
  }

  @Test
  fun `another page in the pane starts silent`() {
    sound.report("main", playing = true, now = 0)
    sound.pageGone()
    assertFalse(awake(1))
  }
}
