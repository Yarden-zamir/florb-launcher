package com.yardenzamir.florb

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ContactSearchTest {
  /** The contacts provider of Android 16 for a key that is not a lookup key. */
  private fun refusingProvider(key: String): Nothing = throw IllegalArgumentException("Invalid lookup id: $key")

  @Test
  fun `a shortcut id that the provider refuses names no contact and does not throw`() {
    // Florb 3.1 to 3.4 crashed at each start here: the Search pane asks for all shortcuts, and Settings has the
    // shortcut `manifest-shortcut-wifi`. The Home app then started again and again.
    val isContact = { key: String -> ContactSearch.unlessInvalidKey { refusingProvider(key) } != null }
    assertNull(ShortcutStart.contactKey("manifest-shortcut-wifi", isContact, appOpensContacts = false))
  }

  @Test
  fun `a key that the provider accepts gives its answer`() {
    assertEquals("content://contact/1", ContactSearch.unlessInvalidKey { "content://contact/1" })
    assertNull(ContactSearch.unlessInvalidKey<String> { null })
  }

  @Test(expected = SecurityException::class)
  fun `other provider errors still throw`() {
    ContactSearch.unlessInvalidKey<String> { throw SecurityException("Contacts access is off") }
  }
}
