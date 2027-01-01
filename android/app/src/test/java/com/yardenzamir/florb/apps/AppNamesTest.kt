package com.yardenzamir.florb.apps

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AppNamesTest {
  private var file: String? = null
  private var writes = 0
  private var reads = 0

  private fun open() = AppNames(file) { file = it; writes++ }

  private fun AppNames.name(app: String, language: String = "en", keep: Boolean = true) =
    get(key(language, app, "$app.Main"), keep) { reads++; "$app in $language" }

  @Test
  fun `a name is read once, also over a restart, and again for another language or version`() {
    open().apply { assertEquals("a1 in en", name("a1")); done() }
    open().apply { assertEquals("a1 in en", name("a1")); done() }
    assertEquals(1, reads)
    assertEquals(1, writes)
    open().apply { assertEquals("a1 in he", name("a1", "he")); assertEquals("a2 in en", name("a2")); done() }
    assertEquals(3, reads)
  }

  @Test
  fun `a private name is never stored and goes when its app is not listed`() {
    val names = open()
    names.name("a")
    names.name("secret", keep = false)
    names.done()
    assertFalse("secret" in file!!)
    assertTrue("a in en" in file!!)
    names.name("a")
    names.done()
    names.name("secret", keep = false)
    assertEquals(3, reads)
  }

  @Test
  fun `a broken file reads the names again`() {
    file = "{"
    assertEquals("a in en", open().name("a"))
  }
}
