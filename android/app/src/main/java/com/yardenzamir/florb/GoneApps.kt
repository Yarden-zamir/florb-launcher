package com.yardenzamir.florb

import org.json.JSONArray
import org.json.JSONObject

/**
 * The write of README R86 (src/goneApps.ts): the launcher data without the tiles of uninstalled apps
 * ([LayoutStore.changeLauncherData]). apps/Uninstalls.kt decides which apps those are.
 */
object GoneApps {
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
