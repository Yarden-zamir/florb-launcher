package com.yardenzamir.florb

import android.content.Context
import android.os.SystemClock
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.Arguments
import org.json.JSONObject

/**
 * Native changes of the stored layout outside the launcher's own requests: the add sheet (README R61) and its Undo.
 * Each change parses before it is stored, the launcher shows it at once, and JavaScript hears of it (the sync).
 */
object LayoutStore {
  /** The last change that Undo can take back, for [UNDO_MS] after it. */
  data class Undo(val label: String, val before: String, val after: String, val at: Long = SystemClock.elapsedRealtime()) {
    val fresh: Boolean
      get() = SystemClock.elapsedRealtime() - at < UNDO_MS
  }

  const val UNDO_MS = 8000L

  /** Set by [change] with an undo label; the launcher shows the Undo bar once and clears it. */
  @Volatile var undo: Undo? = null

  /** Changes the stored layout. Throws [IllegalArgumentException] when there is no layout or the result does not read. */
  fun change(context: Context, undoLabel: String?, change: (JSONObject) -> Unit): LauncherConfig {
    val before = LauncherConfig.readJson(context)
    require(before.isNotEmpty()) { "Florb has no layout yet. Open the launcher once first." }
    val root = JSONObject(before)
    change(root)
    val after = root.toString()
    val parsed = LauncherConfig.parse(after)
    store(context, after, parsed)
    undo = undoLabel?.let { Undo(it, before, after) }
    return parsed
  }

  /** Takes [undo] back when the layout did not change since. Returns false when it did, or when nothing is to undo. */
  fun takeBack(context: Context, undo: Undo): Boolean {
    if (LauncherConfig.readJson(context) != undo.after) return false
    store(context, undo.before, LauncherConfig.forDisplay(undo.before))
    if (this.undo == undo) this.undo = null
    return true
  }

  /**
   * Writes keys of the launcher data (README R86, `changeLauncherData` of specs/NativeFlorb.ts): `{before, after}`, each
   * by key. Writes only when each key of `before` still holds that value. Answers `stored`, `changed` (nothing written)
   * or `none` (no layout yet). Call it on the UI thread: the pages write their keys there (MainActivity `writeData`), so
   * no page write comes between the check and the write. It keeps [undo].
   */
  fun changeLauncherData(context: Context, change: JSONObject): String {
    val stored = LauncherConfig.readJson(context)
    if (stored.isEmpty()) return "none"
    val root = JSONObject(stored)
    val all = root.getJSONObject("appData")
    val next = GoneApps.applyIfSame(all.optJSONObject(Pane.LAUNCHER_ORIGIN), change.getJSONObject("before"), change.getJSONObject("after")) ?: return "changed"
    all.put(Pane.LAUNCHER_ORIGIN, next)
    val after = root.toString()
    store(context, after, LauncherConfig.parse(after))
    return "stored"
  }

  private fun store(context: Context, json: String, parsed: LauncherConfig) {
    LauncherConfig.writeJson(context, json)
    MainActivity.current?.applyConfig(parsed)
    (context.applicationContext as ReactApplication).reactHost?.currentReactContext?.emitDeviceEvent("florbConfigChanged", Arguments.createMap())
  }
}
