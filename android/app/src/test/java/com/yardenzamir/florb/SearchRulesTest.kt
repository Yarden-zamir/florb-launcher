package com.yardenzamir.florb

import com.yardenzamir.florb.SearchRules.QuickAction
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SearchRulesTest {
  @Test
  fun `takes only text that fits each quick action`() {
    assertTrue(SearchRules.valid(QuickAction.CALL, "054-123 4567"))
    assertTrue(SearchRules.valid(QuickAction.WHATSAPP, "+972 54 123 4567"))
    assertFalse(SearchRules.valid(QuickAction.WHATSAPP, "054 123 4567"))
    assertFalse(SearchRules.valid(QuickAction.CALL, "*21#"))
    assertFalse(SearchRules.valid(QuickAction.CALL, "54+1"))
    assertTrue(SearchRules.valid(QuickAction.EMAIL, "dana@example.com"))
    for (bad in listOf("dana@example.com?bcc=x@y.z", "a@b", "@example.com", "a b@example.com", "a@@example.com")) assertFalse(bad, SearchRules.valid(QuickAction.EMAIL, bad))
    assertTrue(SearchRules.valid(QuickAction.BROWSE, "https://florb.app"))
    assertFalse(SearchRules.valid(QuickAction.BROWSE, "intent://x#Intent;end"))
    assertTrue(SearchRules.valid(QuickAction.MAPS, "12 Herzl St, Tel Aviv"))
    assertFalse(SearchRules.valid(QuickAction.NAVIGATE, " "))
  }

  @Test
  fun `orders events to come first, soonest first, then past ones, latest first, one row per event`() {
    fun event(id: Long, begin: Long) = SearchRules.Event(id, "E$id", begin, begin + 10, false, null, null)
    val now = 1000L
    val ordered = SearchRules.orderEvents(listOf(event(1, 500), event(2, 2000), event(3, 1500), event(4, 800), event(2, 3000)), now)
    assertEquals(listOf(3L, 2L, 4L, 1L), ordered.map { it.id })
    assertEquals(1500L, ordered[0].begin)
  }
}
