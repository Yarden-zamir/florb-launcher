package com.yardenzamir.florb

/**
 * Whether a website pane goes on behind another app or the lock screen (README R37): only while it plays sound. The frames
 * of the page say when they play (`assets/pane/sound.js`), and Android says whether anything on the phone plays: a frame
 * that claims sound but plays none does not keep its pane awake. No Android types: JVM tests (PageSoundTest.kt).
 */
class PageSound {
  private val frames = mutableSetOf<String>()
  /** The last time that the page played, or null. */
  private var heardAt: Long? = null

  /** The frame [frame] starts or stops its sound. */
  fun report(frame: String, playing: Boolean, now: Long) {
    val changed = if (playing) frames.size < FRAMES_LIMIT && frames.add(frame) else frames.remove(frame)
    if (changed) heardAt = now
  }

  /** Another page loads in the pane. */
  fun pageGone() {
    frames.clear()
    heardAt = null
  }

  /**
   * True while the pane must go on at [now]. A silence shorter than [QUIET_MS] counts as sound: the next song loads. A
   * call ([inCall]) that interrupts the sound holds that state, because the page plays on after it.
   */
  fun keepsAwake(now: Long, phonePlays: Boolean, inCall: Boolean): Boolean {
    val heard = heardAt ?: return false
    val recent = now - heard < QUIET_MS
    if ((frames.isNotEmpty() && phonePlays) || (recent && inCall)) {
      heardAt = now
      return true
    }
    return recent
  }

  companion object {
    const val QUIET_MS = 15_000L
    private const val FRAMES_LIMIT = 50
  }
}
