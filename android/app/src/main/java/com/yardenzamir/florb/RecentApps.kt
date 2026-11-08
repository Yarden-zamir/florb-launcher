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
 * The apps that the person used last and how long (`Recents` and `AppUsage` of web/launcher/src/protocol.ts), from
 * [UsageStatsManager]. Android gives them only after the person allows usage access for Florb (Settings > Usage
 * access). Only launcher panes get them (MainActivity.stateFor); they never go to websites or to the sync server.
 */
object RecentApps {
  /** The same as `RECENTS_LIMIT` in protocol.ts. */
  const val LIMIT = 20

  private const val DAY_MS = 24L * 60 * 60 * 1000

  /** How far back the list looks. Apps that the person did not open in this time do not show. */
  private const val WINDOW_MS = 3L * DAY_MS

  /** The foreground time windows of `AppUsage`: the same names as `USAGE_WINDOWS` in protocol.ts, with their days. */
  val WINDOWS = listOf("day" to 1, "week" to 7, "month" to 30)

  val NO_ACCESS: JSONObject
    get() = JSONObject().put("access", false).put("apps", JSONArray()).put("usage", JSONObject())

  /** The use of one app: its last time on screen, and its milliseconds on screen in each of [WINDOWS]. */
  data class Usage(val last: Long, val foreground: Map<String, Long>)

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
    val allowed = installed - context.packageName
    val apps = newestFirst(opened, allowed)
    val stats = WINDOWS.associate { (name, days) -> name to usage.queryAndAggregateUsageStats(now - days * DAY_MS, now) }
    val lastUsed = stats.getValue("month").mapValues { it.value.lastTimeUsed }
    val foreground = stats.mapValues { (_, byApp) -> byApp.mapValues { it.value.totalTimeInForeground } }
    val byApp = usageOf(opened, lastUsed, foreground, allowed)
    val json = JSONObject()
    for ((packageName, use) in byApp) {
      json.put(packageName, JSONObject().put("last", use.last).also { entry -> WINDOWS.forEach { (name, _) -> entry.put(name, use.foreground.getValue(name)) } })
    }
    return JSONObject().put("access", true).put("apps", JSONArray(apps)).put("usage", json)
  }

  /**
   * The use of each [allowed] app that was on screen: the last time is the newer of the events ([opened]) and the
   * stats ([lastUsed]); the foreground time of each window comes from [foreground] by window name, 0 when missing.
   * No Android types: JVM tests.
   */
  fun usageOf(opened: List<Pair<String, Long>>, lastUsed: Map<String, Long>, foreground: Map<String, Map<String, Long>>, allowed: Set<String>): Map<String, Usage> {
    val last = HashMap<String, Long>()
    for ((packageName, time) in opened + lastUsed.toList()) {
      if (packageName in allowed && time > 0 && time > (last[packageName] ?: 0L)) last[packageName] = time
    }
    return last.mapValues { (packageName, time) -> Usage(time, WINDOWS.associate { (name, _) -> name to (foreground[name]?.get(packageName) ?: 0L) }) }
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
