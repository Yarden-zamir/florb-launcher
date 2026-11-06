package com.yardenzamir.florb

import android.app.Notification
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Launcher3's rules for the dots: which notifications count, and how much. */
class NotificationsTest {
  private fun entry(packageName: String, count: Int) =
    Notifications.Entry("k-$packageName-$count", packageName, "t", "x", 0, count, clearable = true, autoCancel = false, intent = null)

  @Test
  fun `hides group summaries and notifications without words`() {
    assertTrue(Notifications.hidden(Notification.FLAG_GROUP_SUMMARY, "Chat", "3 new messages"))
    assertTrue(Notifications.hidden(0, " ", ""))
    assertFalse(Notifications.hidden(0, "Dana", ""))
    assertFalse(Notifications.hidden(Notification.FLAG_AUTO_CANCEL, "", "Build finished"))
  }

  @Test
  fun `adds up the counts of each app`() {
    assertEquals(mapOf("com.chat" to 4, "com.mail" to 1), Notifications.counts(listOf(entry("com.chat", 1), entry("com.chat", 3), entry("com.mail", 1))))
  }
}
