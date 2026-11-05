package com.yardenzamir.quietlauncher

import com.yardenzamir.quietlauncher.SitePage.Destination
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class SitePageTest {
  private val page =
    SitePage(
      id = "test",
      label = "Test",
      url = "https://app.example.com/",
      appHosts = setOf("app.example.com"),
      signInHosts = setOf("github.com"),
      themeColor = 0,
    )

  @Test
  fun `every site page starts on an https page of its app hosts`() {
    for (site in SitePage.ALL) {
      assertEquals(Destination.PAGE, site.destination(site.url))
    }
    assertThrows(IllegalArgumentException::class.java) { page.copy(url = "http://app.example.com/") }
  }

  @Test
  fun `app and sign-in pages stay inside, everything else goes outside`() {
    assertEquals(Destination.PAGE, page.destination("https://APP.example.com/x?y#z"))
    assertEquals(Destination.SIGN_IN, page.destination("https://github.com/login/oauth/authorize"))
    assertEquals(Destination.OUTSIDE, page.destination("http://app.example.com/"))
    assertEquals(Destination.OUTSIDE, page.destination("https://app.example.com.evil.test/"))
    assertEquals(Destination.OUTSIDE, page.destination("https://app.example.com@evil.test/"))
    assertEquals(Destination.OUTSIDE, page.destination("intent://x#Intent;scheme=https;end"))
    assertEquals(Destination.OUTSIDE, page.destination("not a link"))
  }
}
