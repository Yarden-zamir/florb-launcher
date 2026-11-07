package com.yardenzamir.florb

import com.yardenzamir.florb.ContactDetails.Kind
import com.yardenzamir.florb.ContactDetails.Ref
import com.yardenzamir.florb.ContactDetails.Row
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ContactDetailsTest {
  private val whatsapp = "vnd.android.cursor.item/vnd.com.whatsapp.profile"
  private val rows =
    listOf(
      Row(5, ContactDetails.EMAIL_MIME, primary = false, value = "dana@kindle.com", label = "kindle"),
      Row(4, ContactDetails.EMAIL_MIME, primary = true, value = "dana@gmail.com", label = "Home"),
      Row(1, ContactDetails.PHONE_MIME, primary = false, value = "054-123-4567", label = "Mobile"),
      // The same number from a second account, in another format.
      Row(9, ContactDetails.PHONE_MIME, primary = false, value = "+972 54 123 4567", label = "Mobile"),
      Row(2, ContactDetails.PHONE_MIME, primary = false, value = "03-555-0101", label = "Work"),
      Row(3, ContactDetails.ADDRESS_MIME, primary = false, value = "12 Herzl St\nTel Aviv", label = "Home"),
      Row(7, whatsapp, primary = false, value = "972541234567@s.whatsapp.net", label = "", packageName = "com.whatsapp", text = "Message +972 54-123-4567"),
      Row(8, "vnd.android.cursor.item/vnd.org.example.chat", primary = false, value = "dana-42", label = "", packageName = "org.example.chat", text = "Chat with dana-42"),
      Row(10, ContactDetails.NOTE_MIME, primary = false, value = "x".repeat(ContactDetails.NOTE_LIMIT + 1), label = "Note"),
      Row(11, ContactDetails.NOTE_MIME, primary = false, value = "Met at the climbing gym", label = "Note"),
      Row(12, "vnd.android.cursor.item/name", primary = false, value = "Dana Levi", label = ""),
      Row(13, ContactDetails.EVENT_MIME, primary = false, value = "--03-04", label = "Birthday"),
    )

  @Test
  fun `orders details by kind, default first, one per value, with the app rows of a number on that number`() {
    val details = ContactDetails.details(rows)
    assertEquals(
      listOf("054-123-4567", "03-555-0101", "dana@gmail.com", "dana@kindle.com", "12 Herzl St\nTel Aviv", "--03-04", "Met at the climbing gym", "Chat with dana-42"),
      details.map { it.value },
    )
    assertTrue(details[2].primary)
    assertEquals(listOf("Message +972 54-123-4567"), details[0].apps.map { it.value })
    assertEquals(Ref(Kind.APP, whatsapp, 0), details[0].apps[0].ref)
    assertEquals(Ref(Kind.APP, "vnd.android.cursor.item/vnd.org.example.chat", 0), details.last().ref)
  }

  @Test
  fun `counts the place of a detail among the same kind and label, and finds it again`() {
    val two = listOf(Row(1, ContactDetails.PHONE_MIME, false, "050-111-2222", "Mobile"), Row(2, ContactDetails.PHONE_MIME, false, "050-333-4444", "Mobile"))
    val details = ContactDetails.details(two)
    assertEquals(listOf(0, 1), details.map { it.ref.index })
    assertEquals("050-333-4444", ContactDetails.find(details, Ref(Kind.PHONE, "Mobile", 1))?.value)
    assertEquals(7L, ContactDetails.find(ContactDetails.details(rows), Ref(Kind.APP, whatsapp, 0))?.dataId)
    assertNull(ContactDetails.find(details, Ref(Kind.PHONE, "Mobile", 2)))
    assertNull(ContactDetails.find(details, Ref(Kind.EMAIL, "Mobile", 0)))
  }

  @Test
  fun `compares numbers without their format or country code`() {
    assertTrue(ContactDetails.sameNumber("054-123-4567", "+972 54 123 4567"))
    assertTrue(ContactDetails.sameNumber("972541234567@s.whatsapp.net", "054 123 4567"))
    assertFalse(ContactDetails.sameNumber("054-123-4567", "054-123-4568"))
    // Too short to be sure.
    assertFalse(ContactDetails.sameNumber("4567", "054-123-4567"))
  }

  @Test
  fun `allows only the actions of each kind`() {
    assertTrue(ContactDetails.allowed(Kind.PHONE, ContactDetails.Action.MESSAGE))
    assertTrue(ContactDetails.allowed(Kind.ADDRESS, ContactDetails.Action.WAZE))
    assertFalse(ContactDetails.allowed(Kind.EMAIL, ContactDetails.Action.CALL))
    assertFalse(ContactDetails.allowed(Kind.APP, ContactDetails.Action.BROWSE))
  }

  @Test
  fun `ranks the whole name first, then the start of the name, then a word`() {
    val names = listOf("Bob Dana", "Danny", "Dana", "Ayelet").sortedBy { ContactDetails.rank(it, "dana") }
    assertEquals(listOf("Dana", "Bob Dana", "Danny", "Ayelet"), names)
  }

  @Test
  fun `opens websites over http or https only`() {
    assertEquals("https://dana.example/a", ContactDetails.webAddress("dana.example/a"))
    assertEquals("http://dana.example", ContactDetails.webAddress("http://dana.example"))
    assertEquals("https://dana.example:8080", ContactDetails.webAddress("dana.example:8080"))
    for (bad in listOf("javascript:alert(1)", "intent://x", "mailto:a@b.c", "https://", "a b.example", "")) assertNull(bad, ContactDetails.webAddress(bad))
  }
}
