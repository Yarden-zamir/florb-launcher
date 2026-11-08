package com.yardenzamir.florb

import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.ContactsContract
import android.provider.ContactsContract.CommonDataKinds
import org.json.JSONArray
import org.json.JSONObject
import java.util.Collections

/**
 * Contacts in search with their details (README R53). The caller checks the Contacts permission first. Runs on the UI
 * thread: the bridge answers there, and each query reads a local database with an index. Revisit if search stutters
 * with a large address book.
 */
class ContactSearch(private val context: Context) {
  private val resolver = context.contentResolver
  /**
   * The app that opens the data rows of a MIME type, or null when none does. Apps rarely change this while Florb runs.
   * Search reads it off the UI thread, an open of a contact on it.
   */
  private val appOfMime: MutableMap<String, String?> = Collections.synchronizedMap(mutableMapOf())

  private data class Found(val id: Long, val key: String, val name: String)

  /**
   * Contacts that match [query] in the name, a nickname, a number (digits only, any format), an email, an address,
   * the organization or a website, best first ([ContactDetails.rank]), at most [limit], each with its details.
   */
  fun search(query: String, limit: Int): JSONArray {
    val found = LinkedHashMap<Long, Found>()
    // The name and the nickname: the provider's own name search, as the contacts app does.
    collect(found, Uri.withAppendedPath(ContactsContract.Contacts.CONTENT_FILTER_URI, Uri.encode(query)), ContactsContract.Contacts._ID, null, null)
    val digits = query.count { it in '0'..'9' }
    if (digits >= MIN_DIGITS && SearchRules.isPhoneNumber(query.trim())) {
      // The provider compares numbers without their format.
      collect(found, Uri.withAppendedPath(CommonDataKinds.Phone.CONTENT_FILTER_URI, Uri.encode(query.trim())), CommonDataKinds.Phone.CONTACT_ID, null, null)
    }
    val like = "%" + query.trim().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
    val mimes = listOf(ContactDetails.EMAIL_MIME, ContactDetails.ADDRESS_MIME, ContactDetails.ORGANIZATION_MIME, ContactDetails.NICKNAME_MIME, ContactDetails.WEBSITE_MIME)
    collect(
      found,
      ContactsContract.Data.CONTENT_URI,
      ContactsContract.Data.CONTACT_ID,
      "${ContactsContract.Data.MIMETYPE} IN (${mimes.joinToString { "?" }}) AND (${ContactsContract.Data.DATA1} LIKE ? ESCAPE '\\' OR ${ContactsContract.Data.DATA4} LIKE ? ESCAPE '\\')",
      (mimes + like + like).toTypedArray(),
    )
    val best = found.values.withIndex().sortedWith(compareBy({ ContactDetails.rank(it.value.name, query) }, { it.index })).map { it.value }.take(limit)
    val rows = rowsOf(best.map { it.id })
    return JSONArray(best.map { contact -> groupJson(contact, rows[contact.id].orEmpty()) })
  }

  /** Reads the contacts of [uri] into [found], at most [CANDIDATES], in the provider's order. */
  private fun collect(found: LinkedHashMap<Long, Found>, uri: Uri, idColumn: String, selection: String?, args: Array<String>?) {
    val columns = arrayOf(idColumn, ContactsContract.Contacts.LOOKUP_KEY, ContactsContract.Contacts.DISPLAY_NAME_PRIMARY)
    resolver.query(uri, columns, selection, args, null)?.use { cursor ->
      while (found.size < CANDIDATES && cursor.moveToNext()) {
        val id = cursor.getLong(0)
        val key = cursor.getString(1) ?: continue
        val name = cursor.getString(2) ?: continue
        if (key.length <= BridgeMessages.CONTACT_KEY_LIMIT && id !in found) found[id] = Found(id, key, name)
      }
    }
  }

  private data class Header(val organization: String?, val nickname: String?)

  /** The data rows of these contacts, by contact id, and their organization and nickname. */
  private fun rowsOf(ids: List<Long>): Map<Long, List<Pair<ContactDetails.Row?, Header>>> {
    if (ids.isEmpty()) return emptyMap()
    val columns =
      arrayOf(
        ContactsContract.Data._ID,
        ContactsContract.Data.CONTACT_ID,
        ContactsContract.Data.MIMETYPE,
        ContactsContract.Data.IS_SUPER_PRIMARY,
        ContactsContract.Data.DATA1,
        ContactsContract.Data.DATA2,
        ContactsContract.Data.DATA3,
        ContactsContract.Data.DATA4,
      )
    val selection = "${ContactsContract.Data.CONTACT_ID} IN (${ids.joinToString { "?" }})"
    val result = mutableMapOf<Long, MutableList<Pair<ContactDetails.Row?, Header>>>()
    resolver.query(ContactsContract.Data.CONTENT_URI, columns, selection, ids.map { it.toString() }.toTypedArray(), null)?.use { cursor ->
      while (cursor.moveToNext()) {
        val dataId = cursor.getLong(0)
        val mime = cursor.getString(2) ?: continue
        val primary = cursor.getInt(3) != 0
        val data1 = cursor.getString(4)?.trim().orEmpty()
        val type = if (cursor.isNull(5)) 0 else cursor.getString(5).toIntOrNull() ?: 0
        val data2 = cursor.getString(5)
        val data3 = cursor.getString(6)
        val data4 = cursor.getString(7)
        val entry: Pair<ContactDetails.Row?, Header> =
          when (mime) {
            ContactDetails.ORGANIZATION_MIME -> null to Header(listOfNotNull(data1.ifEmpty { null }, data4?.trim()?.ifEmpty { null }).joinToString(" · ").ifEmpty { null }, null)
            ContactDetails.NICKNAME_MIME -> null to Header(null, data1.ifEmpty { null })
            else -> rowOf(dataId, mime, primary, data1, type, data2, data3) to Header(null, null)
          }
        result.getOrPut(cursor.getLong(1)) { mutableListOf() }.add(entry)
      }
    }
    return result
  }

  private fun rowOf(dataId: Long, mime: String, primary: Boolean, value: String, type: Int, data2: String?, data3: String?): ContactDetails.Row? {
    val resources = context.resources
    fun row(label: CharSequence) = ContactDetails.Row(dataId, mime, primary, value, label.toString())
    return when (mime) {
      ContactDetails.PHONE_MIME -> row(CommonDataKinds.Phone.getTypeLabel(resources, type, data3))
      ContactDetails.EMAIL_MIME -> row(CommonDataKinds.Email.getTypeLabel(resources, type, data3))
      ContactDetails.ADDRESS_MIME -> row(CommonDataKinds.StructuredPostal.getTypeLabel(resources, type, data3))
      ContactDetails.WEBSITE_MIME -> row(ContactDetails.websiteLabel(type, data3))
      ContactDetails.EVENT_MIME ->
        row(if (type == CommonDataKinds.BaseTypes.TYPE_CUSTOM && !data3.isNullOrBlank()) data3 else resources.getString(CommonDataKinds.Event.getTypeResource(type)))
      ContactDetails.NOTE_MIME -> row("Note")
      // Android's own kinds without a row in search (names, photos, groups…) need no app.
      else -> if (ContactDetails.skipped(mime)) null else ContactDetails.Row(dataId, mime, primary, value, "", appFor(mime, dataId), data3 ?: data2)
    }
  }

  /** The app that opens rows of [mime] (WhatsApp, Signal, Telegram…), or null. */
  private fun appFor(mime: String, dataId: Long): String? =
    appOfMime.getOrPut(mime) {
      context.packageManager.queryIntentActivities(appIntent(dataId, mime), 0).firstOrNull()?.activityInfo?.packageName
    }

  private fun appIntent(dataId: Long, mime: String) = Intent(Intent.ACTION_VIEW).setDataAndType(ContentUris.withAppendedId(ContactsContract.Data.CONTENT_URI, dataId), mime)

  private fun groupJson(contact: Found, entries: List<Pair<ContactDetails.Row?, Header>>): JSONObject {
    val details = ContactDetails.details(entries.mapNotNull { it.first })
    val organization = entries.firstNotNullOfOrNull { it.second.organization }
    val nickname = entries.firstNotNullOfOrNull { it.second.nickname }
    return JSONObject()
      .put("key", contact.key)
      .put("name", contact.name)
      .put("details", JSONArray(details.map { it.toJson() }))
      .also { json ->
        if (organization != null) json.put("organization", organization.take(ContactDetails.VALUE_LIMIT))
        if (nickname != null) json.put("nickname", nickname.take(ContactDetails.VALUE_LIMIT))
      }
  }

  /** The contact card. */
  fun card(key: String): Intent = Intent(Intent.ACTION_VIEW, lookupUri(key))

  /** True when the address book has a contact with the lookup key [key]. */
  fun exists(key: String): Boolean = contactUri(key) != null

  /** The contact of the lookup key [key], or null when the address book has none ([unlessInvalidKey]). */
  private fun contactUri(key: String): Uri? = unlessInvalidKey { ContactsContract.Contacts.lookupContact(resolver, lookupUri(key)) }

  /**
   * The intent of a detail of the contact [key] ([ContactDetails.Ref]), built from the contact's own data. Null when
   * the contact or the detail is gone. The caller checked that the kind allows [action].
   */
  fun intentFor(key: String, ref: ContactDetails.Ref, action: ContactDetails.Action, installed: Set<String>): Intent? {
    val contact = contactUri(key) ?: return null
    val id = ContentUris.parseId(contact)
    val rows = rowsOf(listOf(id))[id].orEmpty().mapNotNull { it.first }
    val detail = ContactDetails.find(ContactDetails.details(rows), ref) ?: return null
    check(ContactDetails.allowed(ref.kind, action)) { "${ref.kind} does not allow ${action.json}" }
    return when (ref.kind) {
      ContactDetails.Kind.PHONE -> if (action == ContactDetails.Action.CALL) SearchIntents.dial(detail.value) else SearchIntents.message(detail.value)
      ContactDetails.Kind.EMAIL -> SearchIntents.email(detail.value)
      ContactDetails.Kind.ADDRESS -> if (action == ContactDetails.Action.WAZE) SearchIntents.waze(detail.value, installed) else SearchIntents.maps(detail.value)
      ContactDetails.Kind.WEBSITE -> ContactDetails.webAddress(detail.value)?.let { SearchIntents.browse(it) }
      ContactDetails.Kind.EVENT, ContactDetails.Kind.NOTE -> card(key)
      ContactDetails.Kind.APP -> appIntent(detail.dataId, detail.mime)
    }
  }

  companion object {
    fun lookupUri(key: String): Uri = Uri.withAppendedPath(ContactsContract.Contacts.CONTENT_LOOKUP_URI, Uri.encode(key))

    /**
     * [lookup], or null when the contacts provider refuses the key. The provider throws IllegalArgumentException
     * ("Invalid lookup id") for a key that is not a lookup key, for example the shortcut id `manifest-shortcut-wifi`
     * that [ShortcutStart.contactKey] checks. Such a key names no contact. Other errors still throw.
     */
    fun <T> unlessInvalidKey(lookup: () -> T?): T? =
      try {
        lookup()
      } catch (_: IllegalArgumentException) {
        null
      }

    /** Contacts that each query reads at most before the ranking. */
    private const val CANDIDATES = 50
    /** A query with fewer digits does not search numbers. */
    private const val MIN_DIGITS = 3
  }
}
