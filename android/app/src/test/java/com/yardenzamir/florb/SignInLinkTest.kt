package com.yardenzamir.florb

import java.util.Base64
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The sign-in answer of the browser (SignInLink.kt, docs/remote.md "Sign-in"). */
class SignInLinkTest {
  private val now = 1_000L
  private val pending = SignInLink.begin("https://sync.example")
  private val answer = "florb://session?state=${pending.state}"

  private fun session(claims: String) = "head.${Base64.getUrlEncoder().withoutPadding().encodeToString(claims.toByteArray())}.sign"

  private val good = session("""{"exp":1600}""")

  private fun refused(pending: SignInLink.Pending?, address: String, session: String?) {
    assertThrows(SignInLink.Refused::class.java) { SignInLink.cookie(pending, address, session, now) }
  }

  @Test
  fun `each sign-in has its own state, in the form that the server takes`() {
    assertTrue(Regex("[0-9a-f]{32}").matches(pending.state))
    assertNotEquals(pending.state, SignInLink.begin("https://sync.example").state)
    assertEquals("https://sync.example/phone?state=${pending.state}", pending.address)
  }

  @Test
  fun `the answer becomes a cookie that lives as long as the session`() {
    assertEquals("CF_Authorization=$good; Path=/; Max-Age=600; HttpOnly; Secure", SignInLink.cookie(pending, answer, good, now))
  }

  @Test
  fun `the dev server without TLS gets a cookie without Secure`() {
    val local = pending.copy(server = "http://localhost:8787")
    assertEquals("CF_Authorization=$good; Path=/; Max-Age=600; HttpOnly", SignInLink.cookie(local, answer, good, now))
  }

  @Test
  fun `an answer that Florb did not ask for is refused`() {
    refused(null, answer, good)
    refused(pending, "florb://session", good)
    refused(pending, "florb://session?state=${"0".repeat(32)}", good)
    refused(pending, "", good)
  }

  @Test
  fun `a session that is missing, broken or over is refused`() {
    refused(pending, answer, null)
    refused(pending, answer, "a.b.c; Domain=example.com")
    refused(pending, answer, "head.!!.sign")
    refused(pending, answer, "a.b.c")
    refused(pending, answer, session("""{"sub":"x"}"""))
    refused(pending, answer, session("""{"exp":1000}"""))
  }
}
