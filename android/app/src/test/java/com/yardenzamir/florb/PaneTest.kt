package com.yardenzamir.florb

import com.yardenzamir.florb.Pane.Destination
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class PaneTest {
  private val pane =
    Pane(
      id = "test",
      label = "Test",
      url = "https://app.example.com/",
      appHosts = setOf("app.example.com"),
      signInHosts = setOf("github.com", "*.cloudflareaccess.com"),
    )

  @Test
  fun `a pane must start on an https page of its app hosts`() {
    assertThrows(IllegalArgumentException::class.java) { pane.copy(url = "http://app.example.com/") }
    assertThrows(IllegalArgumentException::class.java) { pane.copy(url = "https://other.example.com/") }
  }

  @Test
  fun `app and sign-in pages stay inside, everything else goes outside`() {
    assertEquals(Destination.PAGE, pane.destination("https://APP.example.com/x?y#z"))
    assertEquals(Destination.SIGN_IN, pane.destination("https://github.com/login/oauth/authorize"))
    assertEquals(Destination.SIGN_IN, pane.destination("https://team.cloudflareaccess.com/cdn-cgi/access/login"))
    assertEquals(Destination.OUTSIDE, pane.destination("https://cloudflareaccess.com.evil.test/"))
    assertEquals(Destination.OUTSIDE, pane.destination("http://app.example.com/"))
    assertEquals(Destination.OUTSIDE, pane.destination("https://app.example.com.evil.test/"))
    assertEquals(Destination.OUTSIDE, pane.destination("https://app.example.com@evil.test/"))
    assertEquals(Destination.OUTSIDE, pane.destination("not a link"))
  }

  @Test
  fun `the origin matches the rule of src config ts, and bundled panes are launchers`() {
    assertEquals("https://app.example.com", pane.origin)
    assertEquals("https://example.com:8443", Pane.httpsOrigin("https://User@Example.com:8443/a"))
    assertEquals("https://example.com", Pane.httpsOrigin("https://example.com:443/a"))
    val bundled = pane.copy(url = "${Pane.LAUNCHER_ORIGIN}/launcher/grid.html", appHosts = setOf(Pane.LAUNCHER_HOST), launcher = true)
    assertThrows(IllegalArgumentException::class.java) { bundled.copy(launcher = false) }
    assertEquals(true, bundled.bundled)
  }

  @Test
  fun `own CSS goes in as quoted text, the script as it is, and both stay within the limit`() {
    assertEquals(emptyList<String>(), pane.codeScripts())
    val css = "a{content:\"</script>\"}"
    val scripts = pane.copy(css = css, script = "window.x=1").codeScripts()
    assertEquals(2, scripts.size)
    assertEquals(true, scripts[0].contains(org.json.JSONObject.quote(css)))
    assertEquals("window.x=1", scripts[1])
    assertThrows(IllegalArgumentException::class.java) { pane.copy(script = "x".repeat(Pane.CODE_LIMIT + 1)) }
  }
}
