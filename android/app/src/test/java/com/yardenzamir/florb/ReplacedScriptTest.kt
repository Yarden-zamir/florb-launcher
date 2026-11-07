package com.yardenzamir.florb

import org.junit.Assert.assertEquals
import org.junit.Test

/** A page that starts at any moment of a replace gets an init script, and the newest one wins ("half a bridge"). */
class ReplacedScriptTest {
  @Test
  fun `a page that starts between the add and the remove still gets a script`() {
    val registered = mutableListOf<String>()
    /** What a page that starts now sees: the scripts run in order, so the last one sets `__florbInit`. */
    val pageStarts = mutableListOf<String?>()
    fun pageStarts() = pageStarts.add(registered.lastOrNull())
    val slot =
      ReplacedScript(
        add = { script -> pageStarts().also { registered += script }.let { script } },
        remove = { script -> pageStarts().also { registered -= script } },
      )
    slot.replace("state 1")
    slot.replace("state 2")
    slot.replace("state 3")
    pageStarts()
    // The first start comes before any script (the pane loads only after its first replace). Every later one sees a script.
    assertEquals(listOf(null, "state 1", "state 2", "state 2", "state 3", "state 3"), pageStarts)
    assertEquals(listOf("state 3"), registered)
  }
}
