package com.yardenzamir.florb

import org.json.JSONArray
import org.json.JSONObject

/**
 * The details of a contact for search (README R53), from the rows of `ContactsContract.Data`. No Android types, so
 * JVM tests cover it (ContactDetailsTest.kt). ContactSearch.kt reads the rows and builds the intents.
 *
 * A page names a detail only by a [Ref]: its kind, its label and its place among the details of the same kind and
 * label. The phone finds the detail again here and builds the intent from the contact's own data, so a page never
 * names a number, an address or an intent.
 */
object ContactDetails {
  enum class Kind(val json: String) {
    PHONE("phone"),
    EMAIL("email"),
    ADDRESS("address"),
    WEBSITE("website"),
    EVENT("event"),
    NOTE("note"),
    /** A data row of an app (WhatsApp, Signal, Telegram…): its label is its MIME type. */
    APP("app");

    companion object {
      fun of(json: String): Kind? = entries.firstOrNull { it.json == json }
    }
  }

  enum class Action(val json: String) {
    CALL("call"),
    MESSAGE("message"),
    EMAIL("email"),
    NAVIGATE("navigate"),
    WAZE("waze"),
    BROWSE("browse"),
    /** The app's own screen for an app row; the contact card for an event or a note. */
    OPEN("open");

    companion object {
      fun of(json: String): Action? = entries.firstOrNull { it.json == json }
    }
  }

  /** The actions that each kind allows. A request with another pair is refused. */
  fun allowed(kind: Kind, action: Action): Boolean =
    when (kind) {
      Kind.PHONE -> action == Action.CALL || action == Action.MESSAGE
      Kind.EMAIL -> action == Action.EMAIL
      Kind.ADDRESS -> action == Action.NAVIGATE || action == Action.WAZE
      Kind.WEBSITE -> action == Action.BROWSE
      Kind.EVENT, Kind.NOTE, Kind.APP -> action == Action.OPEN
    }

  /** A detail as a page names it. [index] counts from 0 among the details with the same kind and label. */
  data class Ref(val kind: Kind, val label: String, val index: Int)

  /** A detail and what to do with it. [allowed] holds for the pair. */
  data class Target(val ref: Ref, val action: Action)

  const val PHONE_MIME = "vnd.android.cursor.item/phone_v2"
  const val EMAIL_MIME = "vnd.android.cursor.item/email_v2"
  const val ADDRESS_MIME = "vnd.android.cursor.item/postal-address_v2"
  const val WEBSITE_MIME = "vnd.android.cursor.item/website"
  const val EVENT_MIME = "vnd.android.cursor.item/contact_event"
  const val NOTE_MIME = "vnd.android.cursor.item/note"
  const val ORGANIZATION_MIME = "vnd.android.cursor.item/organization"
  const val NICKNAME_MIME = "vnd.android.cursor.item/nickname"

  /** Android's own kinds that search does not show (names, photos, groups, relations, chat addresses, SIP). */
  private val SKIPPED_ANDROID_MIMES =
    setOf(
      "vnd.android.cursor.item/name",
      "vnd.android.cursor.item/photo",
      "vnd.android.cursor.item/group_membership",
      "vnd.android.cursor.item/relation",
      "vnd.android.cursor.item/im",
      "vnd.android.cursor.item/sip_address",
      "vnd.android.cursor.item/identity",
      ORGANIZATION_MIME,
      NICKNAME_MIME,
    )

  /** True for Android's own kinds that search does not show. */
  fun skipped(mime: String): Boolean = mime in SKIPPED_ANDROID_MIMES

  /** A note shows only when it is short and one line. */
  const val NOTE_LIMIT = 80
  /** Characters of a value that a page gets. Longer values are cut. */
  const val VALUE_LIMIT = 300

  /**
   * One data row, read by ContactSearch.kt. [label] is the type label that Android gives (Mobile, Home, a custom
   * label); for an app row it is empty. [packageName] is the app that opens an app row, null for Android's own kinds
   * and for a row that no app opens. [text] is an app row's own text ("Message +972 54…").
   */
  data class Row(
    val dataId: Long,
    val mime: String,
    val primary: Boolean,
    val value: String,
    val label: String,
    val packageName: String? = null,
    val text: String? = null,
  )

  /** A detail that search shows. [apps]: for a phone, the app rows for the same number. */
  data class Detail(val ref: Ref, val dataId: Long, val mime: String, val value: String, val primary: Boolean, val packageName: String?, val apps: List<Detail>) {
    fun toJson(): JSONObject =
      JSONObject()
        .put("kind", ref.kind.json)
        .put("label", ref.label)
        .put("index", ref.index)
        .put("value", value.take(VALUE_LIMIT))
        .put("primary", primary)
        .also { json ->
          if (packageName != null) json.put("packageName", packageName)
          if (apps.isNotEmpty()) json.put("apps", JSONArray(apps.map { it.toJson() }))
        }
  }

  private fun kindOf(row: Row): Kind? =
    when (row.mime) {
      PHONE_MIME -> Kind.PHONE
      EMAIL_MIME -> Kind.EMAIL
      ADDRESS_MIME -> Kind.ADDRESS
      WEBSITE_MIME -> Kind.WEBSITE
      EVENT_MIME -> Kind.EVENT
      NOTE_MIME -> Kind.NOTE
      in SKIPPED_ANDROID_MIMES -> null
      else -> if (row.packageName != null) Kind.APP else null
    }

  /** The digits of a number, without leading zeros: "054-123 4567" and "+972 54 123 4567" give 541234567 and 972541234567. */
  fun digits(text: String): String = text.filter { it in '0'..'9' }.trimStart('0')

  /**
   * True when two numbers are the same phone: the shorter digits end the longer, with at least 7 digits. So a local
   * number and the same number with a country code match. Revisit if two different numbers of one contact share
   * their last 7 or more digits.
   */
  fun sameNumber(a: String, b: String): Boolean {
    val first = digits(a)
    val second = digits(b)
    val shorter = if (first.length <= second.length) first else second
    val longer = if (shorter === first) second else first
    return shorter.length >= MIN_NUMBER_DIGITS && longer.endsWith(shorter)
  }

  private const val MIN_NUMBER_DIGITS = 7

  private fun sameValue(kind: Kind, a: Row, b: Row): Boolean =
    when (kind) {
      Kind.PHONE -> sameNumber(a.value, b.value)
      Kind.EMAIL -> a.value.trim().equals(b.value.trim(), ignoreCase = true)
      Kind.APP -> a.mime == b.mime && a.value == b.value
      else -> a.value.trim() == b.value.trim()
    }

  /** True when an app row is for this phone number: its value (WhatsApp: "972…@s.whatsapp.net") or its text holds it. */
  private fun forNumber(app: Row, phone: Row): Boolean = sameNumber(app.value, phone.value) || (app.text != null && sameNumber(app.text, phone.value))

  /**
   * The details of one contact, in a fixed order: phones, emails, addresses, websites, events, notes, then app rows
   * for no phone; the default (super primary) one first within a kind, then by row id. One detail per value: a number
   * in two accounts shows once. App rows for a phone's number go with that phone ([Detail.apps]).
   */
  fun details(rows: List<Row>): List<Detail> {
    val kept = mutableListOf<Pair<Kind, Row>>()
    val sorted = rows.sortedWith(compareBy<Row>({ !it.primary }, { it.dataId }))
    for (row in sorted) {
      val kind = kindOf(row) ?: continue
      val value = row.value.trim()
      if (value.isEmpty()) continue
      if (kind == Kind.NOTE && (value.length > NOTE_LIMIT || '\n' in value)) continue
      if (kept.any { (other, kept) -> other == kind && sameValue(kind, kept, row) }) continue
      kept.add(kind to row)
    }
    val counts = mutableMapOf<Pair<Kind, String>, Int>()
    val all =
      kept
        .sortedBy { (kind) -> kind.ordinal }
        .map { (kind, row) ->
          val label = if (kind == Kind.APP) row.mime else row.label
          val index = counts.getOrDefault(kind to label, 0)
          counts[kind to label] = index + 1
          val shown = if (kind == Kind.APP) row.text?.takeIf { it.isNotBlank() } ?: row.value else row.value
          row to Detail(Ref(kind, label, index), row.dataId, row.mime, shown.trim(), row.primary, row.packageName, emptyList())
        }
    val apps = all.filter { (_, detail) -> detail.ref.kind == Kind.APP }
    val claimed = mutableSetOf<Ref>()
    val result =
      all
        .filter { (_, detail) -> detail.ref.kind != Kind.APP }
        .map { (row, detail) ->
          if (detail.ref.kind != Kind.PHONE) return@map detail
          val own = apps.filter { (appRow, app) -> app.ref !in claimed && forNumber(appRow, row) }.map { it.second }
          claimed.addAll(own.map { it.ref })
          detail.copy(apps = own)
        }
    return result + apps.map { it.second }.filter { it.ref !in claimed }
  }

  /** The detail that [ref] names, also an app row that goes with a phone. Null when the contact has no such detail any more. */
  fun find(details: List<Detail>, ref: Ref): Detail? = details.asSequence().flatMap { sequenceOf(it) + it.apps.asSequence() }.firstOrNull { it.ref == ref }

  /**
   * The order of contacts for a query: the whole name first, then a name that starts with it, then a word of the name
   * that does, then the rest (a match in a number, an email, an address…). The order of the provider stays within a
   * rank.
   */
  fun rank(name: String, query: String): Int {
    val needle = query.trim().lowercase()
    val text = name.trim().lowercase()
    return when {
      text == needle -> 0
      text.startsWith(needle) -> 1
      text.split(' ').any { it.startsWith(needle) } -> 2
      else -> 3
    }
  }

  /** The names of Android's `Website.TYPE_…`: Android has no label function for them. */
  fun websiteLabel(type: Int, custom: String?): String =
    when (type) {
      0 -> custom?.trim()?.takeIf { it.isNotEmpty() } ?: "Website"
      1 -> "Homepage"
      2 -> "Blog"
      3 -> "Profile"
      4 -> "Home"
      5 -> "Work"
      6 -> "FTP"
      else -> "Website"
    }

  /** The address of a contact's website: http and https stay, no scheme gets https, other schemes give null. */
  fun webAddress(value: String): String? {
    val text = value.trim()
    if (text.isEmpty() || text.any { it <= ' ' || it == '\u007f' }) return null
    // Letters before the first colon are a scheme ("mailto:", "javascript:"); "example.com:8080" has none.
    val colon = text.indexOf(':')
    val scheme = if (colon > 0 && text.substring(0, colon).all { it.isLetter() }) text.substring(0, colon).lowercase() else null
    return when (scheme) {
      null -> "https://$text"
      "http", "https" -> if (text.startsWith("$scheme://", ignoreCase = true) && text.length > scheme.length + 3) text else null
      else -> null
    }
  }
}
