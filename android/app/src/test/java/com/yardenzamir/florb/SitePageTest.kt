package com.yardenzamir.florb

import com.yardenzamir.florb.SitePage.Destination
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
      signInHosts = setOf("github.com", "*.cloudflareaccess.com"),
    )

  @Test
  fun `a site page must start on an https page of its app hosts`() {
    assertThrows(IllegalArgumentException::class.java) { page.copy(url = "http://app.example.com/") }
    assertThrows(IllegalArgumentException::class.java) { page.copy(url = "https://other.example.com/") }
  }

  @Test
  fun `app and sign-in pages stay inside, everything else goes outside`() {
    assertEquals(Destination.PAGE, page.destination("https://APP.example.com/x?y#z"))
    assertEquals(Destination.SIGN_IN, page.destination("https://github.com/login/oauth/authorize"))
    assertEquals(Destination.SIGN_IN, page.destination("https://team.cloudflareaccess.com/cdn-cgi/access/login"))
    assertEquals(Destination.OUTSIDE, page.destination("https://cloudflareaccess.com.evil.test/"))
    assertEquals(Destination.OUTSIDE, page.destination("http://app.example.com/"))
    assertEquals(Destination.OUTSIDE, page.destination("https://app.example.com.evil.test/"))
    assertEquals(Destination.OUTSIDE, page.destination("https://app.example.com@evil.test/"))
    assertEquals(Destination.OUTSIDE, page.destination("not a link"))
  }
}
