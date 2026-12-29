package com.yardenzamir.florb

import org.junit.Assert.assertEquals
import org.junit.Assume.assumeFalse
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** README R69: the diagnostic log after a new start. */
class DiagnosticsTest {
  @get:Rule val folder = TemporaryFolder()

  @Test
  fun `keeps the lines that read, and counts a missing or unreadable log as empty`() {
    val log = folder.newFile("log.jsonl")
    val line = Diagnostics.Line(7, 1_800_000_000_000, Diagnostics.Tag.CRASH, "a line")
    log.writeText("${line.toJson()}\nhalf a li")
    assertEquals(listOf(line), Diagnostics.kept(log))
    assertEquals(emptyList<Diagnostics.Line>(), Diagnostics.kept(folder.root.resolve("none")))
    log.setReadable(false)
    assumeFalse("This user reads every file", log.canRead())
    assertEquals(emptyList<Diagnostics.Line>(), Diagnostics.kept(log))
  }
}
