package com.yardenzamir.florb.apps

import org.json.JSONException
import org.json.JSONObject

/**
 * The names of the apps, kept between runs. Android opens the resources of an app to read its name, which was most of
 * the time of a list read after a start. A name's [key] has the version of the app and the language, so it never gets old.
 */
class AppNames(stored: String?, private val store: (String) -> Unit) {
  private var saved: Map<String, String> = parse(stored)
  private val names = HashMap(saved)
  private val used = HashSet<String>()
  private val storable = HashSet<String>()

  fun key(language: String, stamp: String, className: String): String = AppCatalog.hash("$language|$stamp|$className")

  /** [keep]: the name may go into the file. False for an app of the private space. */
  fun get(key: String, keep: Boolean, read: () -> String): String {
    used.add(key)
    if (keep) storable.add(key)
    return names.getOrPut(key, read)
  }

  /** The end of a list read: forgets the names that it did not use, and stores the others when they changed. */
  fun done() {
    names.keys.retainAll(used)
    val next = names.filterKeys { it in storable }
    if (next != saved) {
      saved = next
      store(JSONObject(next).toString())
    }
    used.clear()
    storable.clear()
  }

  private fun parse(text: String?): Map<String, String> =
    try {
      val json = JSONObject(text ?: "{}")
      json.keys().asSequence().associateWith { json.getString(it) }
    } catch (_: JSONException) {
      // Android tells the names again.
      emptyMap()
    }
}
