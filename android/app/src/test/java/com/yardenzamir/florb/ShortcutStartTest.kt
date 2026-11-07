package com.yardenzamir.florb

import com.yardenzamir.florb.ShortcutStart.Facts
import com.yardenzamir.florb.ShortcutStart.Way
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ShortcutStartTest {
  private val contacts = "com.google.android.contacts"
  private val key = "3589i7fcf7fd30a79999b.3789r1260-2B5B334133512B433B4D"

  @Test
  fun `the default Home app starts the shortcut first, then the contact, then the app`() {
    assertEquals(listOf(Way.Shortcut, Way.Contact(key, contacts), Way.App), ShortcutStart.ways(Facts(contacts, true, key, true)))
    assertEquals(listOf(Way.Shortcut, Way.App), ShortcutStart.ways(Facts("com.whatsapp", true, null, false)))
  }

  @Test
  fun `without the Home role the shortcut is never tried`() {
    assertEquals(listOf(Way.Contact(key, contacts), Way.App), ShortcutStart.ways(Facts(contacts, false, key, true)))
    assertEquals(listOf(Way.App), ShortcutStart.ways(Facts("com.whatsapp", false, null, false)))
  }

  @Test
  fun `a contact opens in the shortcut's app only when that app opens contacts`() {
    assertEquals(Way.Contact(key, null), ShortcutStart.ways(Facts("com.google.android.apps.messaging", false, key, false)).first())
  }

  @Test
  fun `the shortcut id is a contact key only when the address book has it, or the app opens contacts`() {
    assertEquals(key, ShortcutStart.contactKey(key, { it == key }, false))
    assertNull(ShortcutStart.contactKey("compose", { it == key }, true))
    // Without Contacts access: only for a contacts app.
    assertEquals(key, ShortcutStart.contactKey(key, null, true))
    assertNull(ShortcutStart.contactKey(key, null, false))
    assertNull(ShortcutStart.contactKey("", null, true))
    assertNull(ShortcutStart.contactKey("x".repeat(BridgeMessages.CONTACT_KEY_LIMIT + 1), null, true))
  }

  @Test
  fun `names what opened as the page reads it`() {
    assertEquals(listOf("shortcut", "contact", "app"), listOf(Way.Shortcut, Way.Contact(key, null), Way.App).map(ShortcutStart::name))
  }
}
