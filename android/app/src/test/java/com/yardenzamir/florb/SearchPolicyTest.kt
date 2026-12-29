package com.yardenzamir.florb

import com.yardenzamir.florb.SearchPolicy.Choice
import com.yardenzamir.florb.SearchPolicy.Kind
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class SearchPolicyTest {
  private val gmail = "com.google.android.gm"
  private val outlook = "com.microsoft.office.outlook"
  private val proton = "ch.protonmail.android"

  private fun handlers(json: String) = SearchPolicy.parse(JSONObject(json)).handlers

  @Test
  fun `the person's default app comes first, then Android's default`() {
    val none = SearchPolicy.DEFAULTS.handlers
    assertEquals(Choice.AndroidDefault, SearchPolicy.choose(Kind.EMAIL, listOf(gmail, outlook), gmail, none))
    val outlookFirst = handlers("""{"handlers":{"defaults":{"email":"$outlook"}}}""")
    assertEquals(Choice.App(outlook), SearchPolicy.choose(Kind.EMAIL, listOf(gmail, outlook), gmail, outlookFirst))
    // A default that cannot open it (not installed): Android's default.
    assertEquals(Choice.AndroidDefault, SearchPolicy.choose(Kind.EMAIL, listOf(gmail), gmail, outlookFirst))
  }

  @Test
  fun `a blocked or hidden app never opens it`() {
    val noGmail = handlers("""{"handlers":{"blocked":{"email":["$gmail"]}}}""")
    assertEquals(Choice.App(outlook), SearchPolicy.choose(Kind.EMAIL, listOf(gmail, outlook), gmail, noGmail))
    assertEquals(Choice.Chooser(listOf(outlook, proton)), SearchPolicy.choose(Kind.EMAIL, listOf(gmail, outlook, proton), gmail, noGmail))
    assertEquals(Choice.Nobody, SearchPolicy.choose(Kind.EMAIL, listOf(gmail), gmail, noGmail))
    // Blocked for email only.
    assertEquals(Choice.AndroidDefault, SearchPolicy.choose(Kind.LINK, listOf(gmail), gmail, noGmail))
    val hidden = handlers("""{"handlers":{"hidden":["$gmail"]}}""")
    assertFalse(hidden.allows(Kind.LINK, gmail))
    assertTrue(hidden.allows(Kind.LINK, outlook))
  }

  @Test
  fun `without a default Android asks only when no app is left out`() {
    val none = SearchPolicy.DEFAULTS.handlers
    assertEquals(Choice.AndroidDefault, SearchPolicy.choose(Kind.EMAIL, listOf(gmail, outlook), null, none))
    val noProton = handlers("""{"handlers":{"blocked":{"email":["$proton"]}}}""")
    assertEquals(Choice.Chooser(listOf(gmail, outlook)), SearchPolicy.choose(Kind.EMAIL, listOf(gmail, outlook, proton), null, noProton))
  }

  @Test
  fun `the web search engine fills its template`() {
    val encode = { text: String -> java.net.URLEncoder.encode(text, "UTF-8").replace("+", "%20") }
    assertEquals("https://www.google.com/search?q=a%20b", SearchPolicy.webAddress(SearchPolicy.DEFAULTS.webTemplate, "a b", encode))
    val kagi = SearchPolicy.parse(JSONObject("""{"engine":{"kind":"kagi"}}""")).webTemplate
    assertEquals("https://kagi.com/search?q=x", SearchPolicy.webAddress(kagi, "x", encode))
    val custom = SearchPolicy.parse(JSONObject("""{"engine":{"kind":"custom","template":"https://s.example/?q=%s&l=he"}}""")).webTemplate
    assertEquals("https://s.example/?q=x&l=he", SearchPolicy.webAddress(custom, "x", encode))
  }

  @Test
  fun `refuses settings of another shape`() {
    for (bad in listOf(
      """{"engine":{"kind":"custom","template":"http://s.example/?q=%s"}}""",
      """{"engine":{"kind":"custom","template":"https://s.example/"}}""",
      """{"handlers":{"blocked":{"email":["not a package"]}}}""",
      """{"handlers":{"hidden":"$gmail"}}""",
    )) assertThrows(bad, IllegalArgumentException::class.java) { SearchPolicy.parse(JSONObject(bad)) }
    assertEquals(SearchPolicy.DEFAULTS, SearchPolicy.parse(null))
    // A kind of a newer Florb falls back alone.
    assertEquals(SearchPolicy.DEFAULTS, SearchPolicy.parse(JSONObject("""{"engine":{"kind":"bing"},"handlers":{"defaults":{"fax":"$gmail"},"blocked":{"fax":["$gmail"]}}}""")))
    assertEquals(mapOf(Kind.EMAIL to gmail), handlers("""{"engine":{"kind":"bing"},"handlers":{"defaults":{"fax":"$gmail","email":"$gmail"}}}""").defaults)
    assertEquals(SearchPolicy.DEFAULTS, SearchPolicy.parse(JSONObject("""{"off":["maps"]}""")))
  }

  @Test
  fun `typed actions and contact details have their kind`() {
    assertEquals(Kind.MESSAGE, SearchPolicy.kindOf(SearchRules.QuickAction.WHATSAPP))
    assertEquals(Kind.NAVIGATE, SearchPolicy.kindOf(SearchRules.QuickAction.WAZE))
    assertEquals(Kind.CALL, SearchPolicy.kindOf(ContactDetails.Kind.PHONE, ContactDetails.Action.CALL))
    assertEquals(Kind.MESSAGE, SearchPolicy.kindOf(ContactDetails.Kind.APP, ContactDetails.Action.OPEN))
    assertEquals(null, SearchPolicy.kindOf(ContactDetails.Kind.NOTE, ContactDetails.Action.OPEN))
  }
}
