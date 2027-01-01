package com.yardenzamir.florb

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The phone builds every field of `LauncherState` (web/launcher/src/protocol.ts), in one place. */
class LauncherStateTest {
  private val protocol = File("../../web/launcher/src/protocol.ts").readText()

  private fun fields(type: String): Set<String> {
    val body = protocol.substringAfter("export type $type = {").substringBefore("\n};")
    return Regex("""(?m)^  readonly (\w+)\??:""").findAll(body).map { it.groupValues[1] }.toSet()
  }

  @Test
  fun `every field of the state is there`() {
    val kotlin = File("src/main/java/com/yardenzamir/florb/LauncherState.kt").readText().substringAfter("fun of(").substringBefore("fun panes(")
    // The launcher adds the last two (ProfileApps.addTo), and the sheet has none: nobody tells it when the private space locks.
    val built = Regex("""\.put\("(\w+)"""").findAll(kotlin).map { it.groupValues[1] }.toSet() + setOf("profiles", "privateApps")
    assertTrue("protocol.ts changed its shape", fields("LauncherState").size > 10)
    assertEquals(fields("LauncherState"), built)
    assertFalse("ProfileApps" in File("src/main/java/com/yardenzamir/florb/SheetActivity.kt").readText() + kotlin)
  }

  @Test
  fun `only LauncherState builds the state of a page`() {
    val sources = File("src/main/java/com/yardenzamir/florb").walk().filter { it.extension == "kt" }
    assertEquals(listOf("LauncherState.kt"), sources.filter { """.put("protocol"""" in it.readText() }.map { it.name }.toList())
  }
}
