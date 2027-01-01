package com.yardenzamir.florb

import org.json.JSONException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** README R79 (one bad event costs one event) and R80 (two crashes within 30 s of their start, with no good start between them, start safe mode). */
class SafeModeTest {
  private val now = 1_800_000_000_000L

  @Test
  fun `two crashes at start with no good start between them start safe mode, however far apart`() {
    assertTrue(CrashLoop.tripped(listOf(now - 9_000, now - 2_000)))
    assertTrue(CrashLoop.tripped(listOf(now - 600_000, now - 31_000, now - 1_000)))
    assertTrue(CrashLoop.tripped(listOf(now - 40_000, now - 1_000)))
    // Stock Android starts Home again only after the person closes the "keeps stopping" dialog.
    assertTrue(CrashLoop.tripped(listOf(now - 300_000, now - 296_000)))
  }

  @Test
  fun `no crash or one crash starts normally`() {
    assertFalse(CrashLoop.tripped(emptyList()))
    assertFalse(CrashLoop.tripped(listOf(now - 1_000)))
  }

  @Test
  fun `only a crash in the first 30 s of a process counts, and the file keeps the newest times`() {
    assertTrue(CrashLoop.atStart(29_000))
    assertFalse(CrashLoop.atStart(31_000))
    val kept = (1..8).fold(emptyList<Long>()) { times, n -> CrashLoop.added(times, now + n) }
    assertEquals((4..8).map { now + it }, kept)
    assertEquals(listOf(now, now + 1), CrashLoop.parse("$now\n\nnot a time\n${now + 1}\n"))
  }

  @Test
  fun `a guarded event that throws an Exception gives the fallback, and an Error still crashes`() {
    val caught = mutableListOf<Exception>()
    assertEquals(0, Guard.guarded({ throw IllegalStateException("bad event") }, 0) { caught += it })
    // Kotlin has no checked exceptions: a JSONException reaches the guard like a RuntimeException.
    assertEquals(0, Guard.guarded({ throw JSONException("bad json") }, 0) { caught += it })
    assertEquals(7, Guard.guarded({ 7 }, 0) { caught += it })
    assertEquals(2, caught.size)
    assertThrows(OutOfMemoryError::class.java) { Guard.guarded({ throw OutOfMemoryError() }, 0) {} }
  }

  @Test
  fun `a diagnostic line about an exception holds its class and top frame, not its message`() {
    val error = IllegalArgumentException("contact +972 50 000 0000")
    val text = Guard.describe(error)
    assertTrue(text.startsWith("java.lang.IllegalArgumentException at "))
    assertFalse(text.contains("972"))
  }
}
