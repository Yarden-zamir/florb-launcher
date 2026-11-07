package com.yardenzamir.florb

/**
 * The rules of the search sources that act on typed text, settings pages and calendar events (README R54). No
 * Android types, so JVM tests cover it (SearchRulesTest.kt). SearchIntents.kt builds the intents.
 */
object SearchRules {
  /**
   * What a typed query can do (`quickAction`). The page gives only the text; the phone checks it ([valid]) and makes
   * the address with a fixed scheme.
   */
  enum class QuickAction(val json: String) {
    CALL("call"),
    MESSAGE("message"),
    WHATSAPP("whatsapp"),
    EMAIL("email"),
    BROWSE("browse"),
    MAPS("maps"),
    NAVIGATE("navigate"),
    WAZE("waze");

    companion object {
      fun of(json: String): QuickAction? = entries.firstOrNull { it.json == json }
    }
  }

  /** Android settings pages that search finds. MainActivity maps each to its `Settings.ACTION_…`. */
  enum class SettingsPage(val json: String) {
    WIFI("wifi"),
    BLUETOOTH("bluetooth"),
    BATTERY("battery"),
    DISPLAY("display"),
    SOUND("sound"),
    NOTIFICATIONS("notifications"),
    APPS("apps"),
    DEFAULT_APPS("defaultApps"),
    LOCATION("location"),
    SECURITY("security"),
    PRIVACY("privacy"),
    STORAGE("storage"),
    DATE("date"),
    LANGUAGE("language"),
    ACCESSIBILITY("accessibility"),
    NETWORK("network"),
    AIRPLANE("airplane"),
    NFC("nfc"),
    VPN("vpn"),
    CAST("cast"),
    NIGHT_LIGHT("nightLight"),
    DEVELOPER("developer"),
    ABOUT("about"),
    ALL("all");

    companion object {
      fun of(json: String): SettingsPage? = entries.firstOrNull { it.json == json }
    }
  }

  private const val PHONE_CHARS = "0123456789+-() ."
  const val PHONE_LIMIT = 40
  const val EMAIL_LIMIT = 254

  /** Digits, spaces, `+ - ( ) .`, a `+` only at the start, and 3 to 20 digits. */
  fun isPhoneNumber(text: String): Boolean {
    if (text.length > PHONE_LIMIT || text.any { it !in PHONE_CHARS } || text.indexOf('+', 1) >= 0) return false
    return text.count { it in '0'..'9' } in 3..20
  }

  /** One `@` with text on both sides, a dot in the domain, no spaces, no characters that change a mailto address. */
  fun isEmailAddress(text: String): Boolean {
    if (text.length > EMAIL_LIMIT || text.any { it <= ' ' || it == '\u007f' || it in "?&#/\\<>\"," }) return false
    val at = text.indexOf('@')
    if (at <= 0 || at != text.lastIndexOf('@')) return false
    val domain = text.substring(at + 1)
    return domain.length >= 3 && '.' in domain && !domain.startsWith('.') && !domain.endsWith('.')
  }

  /** True when [value] fits [action]. Maps, Navigate and Waze take any text of 1 to [BridgeMessages.QUERY_LIMIT] characters. */
  fun valid(action: QuickAction, value: String): Boolean =
    when (action) {
      QuickAction.CALL, QuickAction.MESSAGE -> isPhoneNumber(value)
      // wa.me needs the country code.
      QuickAction.WHATSAPP -> isPhoneNumber(value) && value.startsWith('+')
      QuickAction.EMAIL -> isEmailAddress(value)
      QuickAction.BROWSE -> BridgeMessages.isHttpsAddress(value)
      QuickAction.MAPS, QuickAction.NAVIGATE, QuickAction.WAZE -> value.isNotBlank() && value.length <= BridgeMessages.QUERY_LIMIT
    }

  /** Calendar events that search looks at: this many days back and ahead. */
  const val EVENT_DAYS_BACK = 28
  const val EVENT_DAYS_AHEAD = 56
  const val EVENTS_SHOWN = 6

  data class Event(val id: Long, val title: String, val begin: Long, val end: Long, val allDay: Boolean, val location: String?, val color: Int?)

  /** Events that are on now or to come first, soonest first; then past events, latest first. One row per event: its next instance. */
  fun orderEvents(events: List<Event>, now: Long): List<Event> {
    val (coming, past) = events.partition { it.end >= now }
    val ordered = coming.sortedBy { it.begin } + past.sortedByDescending { it.begin }
    return ordered.distinctBy { it.id }.take(EVENTS_SHOWN)
  }
}
