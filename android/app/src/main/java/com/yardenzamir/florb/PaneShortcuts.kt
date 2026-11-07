package com.yardenzamir.florb

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import org.json.JSONObject

/**
 * The dynamic shortcuts of Florb's own icon (README R60): "Go to <pane>" for the panes that the person shows most,
 * next to the static Search, Add site and Florb settings. The counts stay on the phone.
 */
object PaneShortcuts {
  private const val PREFS = "florb-pane-shows"
  private const val KEY = "counts"
  const val SHOWN = 2

  /** The pane [paneId] came on screen. Home is not counted: Home is one press away. */
  fun shown(context: Context, paneId: String) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val counts = JSONObject(prefs.getString(KEY, null) ?: "{}")
    counts.put(paneId, counts.optInt(paneId) + 1)
    prefs.edit().putString(KEY, counts.toString()).apply()
  }

  /** The most shown panes of [panes] (id to cell), most first, at most [SHOWN]. No Android types: JVM tests. */
  fun top(counts: Map<String, Int>, panes: Map<String, Pair<Int, Int>>): List<String> =
    counts.filterKeys { it in panes && panes[it] != (0 to 0) }.entries.sortedWith(compareBy({ -it.value }, { it.key })).take(SHOWN).map { it.key }

  /** Publishes the shortcuts for the panes of [config]. Panes that left the map lose theirs. */
  fun publish(context: Context, config: LauncherConfig) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val stored = JSONObject(prefs.getString(KEY, null) ?: "{}")
    val counts = stored.keys().asSequence().associateWith { stored.optInt(it) }
    val cells = config.panes.associate { it.id to (it.x to it.y) }
    val shortcuts =
      top(counts, cells).map { id ->
        val entry = checkNotNull(config.entry(id))
        val action = FlorbAction.Pane(entry.x, entry.y)
        ShortcutInfoCompat.Builder(context, "pane:$id")
          .setShortLabel(entry.pane.label.take(BridgeMessages.LABEL_LIMIT))
          .setIcon(IconCompat.createWithResource(context, R.mipmap.ic_launcher))
          .setIntent(Intent(Intent.ACTION_VIEW, Uri.parse(action.uri)).setClass(context, FlorbActionActivity::class.java))
          .build()
      }
    ShortcutManagerCompat.setDynamicShortcuts(context, shortcuts)
  }
}
