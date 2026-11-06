package com.yardenzamir.florb

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.os.Build
import android.os.Process
import org.json.JSONArray
import org.json.JSONObject

/**
 * The apps that the person used last (`Recents` of web/launcher/src/protocol.ts), from [UsageStatsManager]. Android
 * gives them only after the person allows usage access for Florb (Settings > Usage access). Only launcher panes get
 * the list (MainActivity.stateFor); it never goes to websites or to the sync server.
 */
object RecentApps {
  /** The same as `RECENTS_LIMIT` in protocol.ts. */
  const val LIMIT = 20

  /** How far back the list looks. Apps that the person did not open in this time do not show. */
  private const val WINDOW_MS = 3L * 24 * 60 * 60 * 1000

  val NO_ACCESS: JSONObject
    get() = JSONObject().put("access", false).put("apps", JSONArray())

  fun hasAccess(context: Context): Boolean {
    val ops = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
    val mode =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
      } else {
        @Suppress("DEPRECATION") ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
      }
    return mode == AppOpsManager.MODE_ALLOWED
  }

  /** `{access, apps}`. [installed] are the launchable apps; others (and Florb) never show. Call it off the UI thread. */
  fun read(context: Context, installed: Set<String>, now: Long = System.currentTimeMillis()): JSONObject {
    if (!hasAccess(context)) return NO_ACCESS
    val usage = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
    val events = usage.queryEvents(now - WINDOW_MS, now) ?: return NO_ACCESS
    val opened = mutableListOf<Pair<String, Long>>()
    val event = UsageEvents.Event()
    while (events.hasNextEvent()) {
      events.getNextEvent(event)
      if (event.eventType == resumed()) opened.add(event.packageName to event.timeStamp)
    }
    val apps = newestFirst(opened, installed - context.packageName)
    return JSONObject().put("access", true).put("apps", JSONArray(apps))
  }

  /** Each app once, at its last use, newest first, only [allowed] apps, at most [LIMIT]. No Android types: JVM tests. */
  fun newestFirst(opened: List<Pair<String, Long>>, allowed: Set<String>): List<String> {
    val last = HashMap<String, Long>()
    for ((packageName, time) in opened) {
      if (packageName in allowed && time > (last[packageName] ?: Long.MIN_VALUE)) last[packageName] = time
    }
    return last.entries.sortedByDescending { it.value }.take(LIMIT).map { it.key }
  }

  @Suppress("DEPRECATION")
  private fun resumed(): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) UsageEvents.Event.ACTIVITY_RESUMED else UsageEvents.Event.MOVE_TO_FOREGROUND
}
