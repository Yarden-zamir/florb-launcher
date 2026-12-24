package com.yardenzamir.florb

import java.net.URI
import java.security.SecureRandom
import kotlin.io.encoding.Base64
import org.json.JSONException
import org.json.JSONObject

/** The addresses and checks of the Remote control sign-in ([SignInActivity]). No Android types: JVM tests cover it. */
object SignInLink {
  /** Why Florb does not take a session. The text goes into a toast. */
  class Refused(message: String) : Exception(message)

  /** A sign-in that Florb started and that has no answer yet. */
  data class Pending(val server: String, val state: String) {
    /** The page of server/phone.ts. */
    val address: String
      get() = "$server/phone?state=$state"
  }

  fun begin(server: String): Pending {
    val bytes = ByteArray(16).also(SecureRandom()::nextBytes)
    return Pending(server, bytes.joinToString("") { "%02x".format(it) })
  }

  /**
   * The `Set-Cookie` value for [Pending.server], from the address and the session that the browser sent. The cookie lives
   * as long as the session. Any web page can start [SignInActivity], so an answer without the state of [pending] stores
   * nothing. The server checks the signature on each request.
   */
  fun cookie(pending: Pending?, address: String, session: String?, nowSeconds: Long): String {
    if (pending == null) throw Refused("no sign-in is open")
    val query = runCatching { URI(address).rawQuery }.getOrNull()
    if (query != "state=${pending.state}") throw Refused("it is the answer to another sign-in")
    if (session == null || !TOKEN.matches(session)) throw Refused("it has no session")
    val expires =
      try {
        JSONObject(String(BASE64.decode(session.split('.')[1]), Charsets.UTF_8)).getLong("exp")
      } catch (_: IllegalArgumentException) {
        throw Refused("the session does not read")
      } catch (_: JSONException) {
        throw Refused("the session does not read")
      }
    if (expires <= nowSeconds) throw Refused("the session ended")
    // The dev server on this phone has no TLS (scripts/sync-dev-server.mjs).
    val secure = if (pending.server.startsWith("https://")) "; Secure" else ""
    return "CF_Authorization=$session; Path=/; Max-Age=${expires - nowSeconds}; HttpOnly$secure"
  }

  private val BASE64 = Base64.UrlSafe.withPadding(Base64.PaddingOption.ABSENT_OPTIONAL)
  private val TOKEN = Regex("[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+")
}
