package com.yardenzamir.florb

import android.content.pm.PackageManager
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject

/**
 * The phone's part of README R86 (src/goneApps.ts): which packages Android does not know, and the write of the launcher
 * data without the tiles of those apps ([LayoutStore.changeLauncherData]).
 */
object GoneApps {
  /** An installed app counts also when it is disabled, disabled until used, archived (see [installed]), or has no launcher entry. */
  private const val FLAGS = PackageManager.MATCH_DISABLED_COMPONENTS or PackageManager.MATCH_DISABLED_UNTIL_USED_COMPONENTS

  /** The names of [names] that Android does not know for this user. */
  fun missing(manager: PackageManager, names: List<String>): List<String> = names.filter { !installed(manager, it) }

  private fun installed(manager: PackageManager, name: String): Boolean =
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
        // Android 15 and later archive apps (also the Play Store's auto-archive): the app is gone until a tap restores
        // it, with its data. The default flags do not find an archived app, so without this flag its tiles would go.
        manager.getApplicationInfo(name, PackageManager.ApplicationInfoFlags.of(FLAGS.toLong() or PackageManager.MATCH_ARCHIVED_PACKAGES))
      } else {
        @Suppress("DEPRECATION")
        manager.getApplicationInfo(name, FLAGS)
      }
      true
    } catch (_: PackageManager.NameNotFoundException) {
      false
    }

  /**
   * The data of the launcher origin with the keys of [after] (a null value removes the key), or null when a key of
   * [before] holds another value in [data] now: then a page wrote that key since JavaScript read it.
   */
  fun applyIfSame(data: JSONObject?, before: JSONObject, after: JSONObject): JSONObject? {
    for (key in before.keys()) {
      if (!sameJson(data?.opt(key), before.opt(key))) return null
    }
    val next = if (data == null) JSONObject() else JSONObject(data.toString())
    for (key in after.keys()) {
      val value = after.opt(key)
      if (value == null || value == JSONObject.NULL) next.remove(key) else next.put(key, value)
    }
    return next
  }

  /** True for two JSON values with the same content, in any key order. Numbers compare by value. */
  fun sameJson(a: Any?, b: Any?): Boolean {
    val left = if (a == JSONObject.NULL) null else a
    val right = if (b == JSONObject.NULL) null else b
    return when {
      left is JSONObject && right is JSONObject ->
        left.length() == right.length() && left.keys().asSequence().all { right.has(it) && sameJson(left.opt(it), right.opt(it)) }
      left is JSONArray && right is JSONArray -> left.length() == right.length() && (0 until left.length()).all { sameJson(left.opt(it), right.opt(it)) }
      left is Number && right is Number -> left.toDouble() == right.toDouble()
      else -> left == right
    }
  }
}
