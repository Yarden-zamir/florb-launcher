package com.yardenzamir.florb

import android.content.Context
import android.os.Handler
import android.os.Looper
import org.json.JSONObject

/**
 * Which focus mode is on (README R81), and why. The phone keeps this state; it never goes to the sync server. The
 * modes themselves are in the layout ([FocusModes]).
 *
 * A mode is on by hand ([manual]) or because the rules picked it ([rule]). A manual choice holds until the rules pick
 * another mode, or until [Manual.until]. No Android types, so JVM tests cover it (FocusTest.kt).
 */
data class FocusState(
  /** The choice by hand: a mode id, or null for "No mode". Null when nobody chose. */
  val manual: Manual? = null,
  /** The mode that the rules pick now, or null. */
  val rule: String? = null,
  /** Until this time (milliseconds since 1970) the apps that the mode hides show again. */
  val allowAppsUntil: Long? = null,
) {
  data class Manual(val mode: String?, val until: Long?)

  /** The mode that shows at [now]. */
  fun mode(now: Long): String? {
    val choice = manual
    return if (choice != null && (choice.until == null || now < choice.until)) choice.mode else rule
  }

  /** The rules pick [mode]. A change of the rules' mode ends the choice by hand. */
  fun withRule(mode: String?): FocusState = if (mode == rule) this else copy(rule = mode, manual = null)

  /** The person picks [mode] (null: no mode), until [until] or until the rules pick another mode. */
  fun withManual(mode: String?, until: Long?): FocusState = copy(manual = Manual(mode, until), allowAppsUntil = null)

  /** The state without the parts that ended at [now]. The same state when none ended. */
  fun at(now: Long): FocusState {
    val manualEnded = manual?.until?.let { now >= it } == true
    val allowEnded = allowAppsUntil?.let { now >= it } == true
    if (!manualEnded && !allowEnded) return this
    return copy(manual = if (manualEnded) null else manual, allowAppsUntil = if (allowEnded) null else allowAppsUntil)
  }

  /** The next time at which [at] changes something, or null. */
  fun nextEnd(): Long? = listOfNotNull(manual?.until, allowAppsUntil).minOrNull()

  /** The person ends the choice by hand ("Auto"): the rules pick the mode again. */
  fun withoutManual(): FocusState = copy(manual = null)

  /**
   * `FocusState` of web/launcher/src/protocol.ts: what the launcher pages get. [missing]: the Android access that the
   * rules need and do not have (`wifi`, `bluetooth`).
   */
  fun pageJson(now: Long, missing: List<String> = emptyList()): JSONObject =
    JSONObject()
      .put("mode", mode(now) ?: JSONObject.NULL)
      .put("allowAppsUntil", allowAppsUntil ?: JSONObject.NULL)
      .put("byHand", manual?.let { it.until == null || now < it.until } == true)
      .put("missing", org.json.JSONArray(missing))

  fun toJson(): JSONObject =
    JSONObject().apply {
      manual?.let { put("manual", JSONObject().put("mode", it.mode ?: JSONObject.NULL).put("until", it.until ?: JSONObject.NULL)) }
      put("rule", rule ?: JSONObject.NULL)
      put("allowAppsUntil", allowAppsUntil ?: JSONObject.NULL)
    }

  companion object {
    /** A stored state that does not read counts as no state: a mode is never worth a crash at start. */
    fun fromJson(text: String): FocusState {
      if (text.isEmpty()) return FocusState()
      return try {
        val json = JSONObject(text)
        val manual = json.optJSONObject("manual")?.let { Manual(it.stringOrNull("mode"), it.longOrNull("until")) }
        FocusState(manual, json.stringOrNull("rule"), json.longOrNull("allowAppsUntil"))
      } catch (_: org.json.JSONException) {
        FocusState()
      }
    }

    private fun JSONObject.stringOrNull(name: String): String? = if (isNull(name)) null else getString(name)

    private fun JSONObject.longOrNull(name: String): Long? = if (isNull(name)) null else getLong(name)
  }
}

/** The stored [FocusState] and who hears of its changes. Use it on the UI thread. */
object Focus {
  /** The same values as `FOCUS_ALLOW_MINUTES` and `FOCUS_MINUTES` of web/launcher/src/focus.ts. */
  const val ALLOW_MINUTES = 5
  val MINUTES = 1..1440
  private const val PREFS = "florb.focus"
  private const val KEY = "state"
  private const val MINUTE_MS = 60_000L

  private var cached: FocusState? = null
  private val listeners = LinkedHashSet<(FocusState) -> Unit>()
  // Lazy: the JVM tests read [MINUTES] without a main looper.
  private val main by lazy { Handler(Looper.getMainLooper()) }
  private val expire = Runnable { refresh(appContext ?: return@Runnable) }
  private var appContext: Context? = null

  fun state(context: Context): FocusState {
    appContext = context.applicationContext
    return cached ?: FocusState.fromJson(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "") ?: "").also { cached = it }
  }

  /** The id of the mode that shows now, or null. */
  fun mode(context: Context): String? = state(context).mode(System.currentTimeMillis())

  /** Calls [listener] after each change. Returns the call that stops it. */
  fun listen(listener: (FocusState) -> Unit): () -> Unit {
    listeners.add(listener)
    return { listeners.remove(listener) }
  }

  /** Picks [mode] by hand (null: no mode), for [minutes] or until the rules pick another mode. */
  fun choose(context: Context, mode: String?, minutes: Int?) {
    val until = minutes?.let { System.currentTimeMillis() + it * MINUTE_MS }
    change(context) { it.withManual(mode, until) }
  }

  /** The rules pick [mode] ([FocusContext]). */
  fun ruleMode(context: Context, mode: String?) = change(context) { it.withRule(mode) }

  /** "Auto": the choice by hand ends. */
  fun auto(context: Context) = change(context) { it.withoutManual() }

  /** The apps that the mode hides show for [ALLOW_MINUTES]. */
  fun allowHiddenApps(context: Context) = change(context) { it.copy(allowAppsUntil = System.currentTimeMillis() + ALLOW_MINUTES * MINUTE_MS) }

  /** Drops the parts of the state that ended, at start and when the launcher comes back. */
  fun refresh(context: Context) = change(context) { it }

  private fun change(context: Context, change: (FocusState) -> FocusState) {
    val before = state(context)
    val now = System.currentTimeMillis()
    val after = change(before).at(now)
    main.removeCallbacks(expire)
    after.nextEnd()?.let { main.postDelayed(expire, (it - now).coerceAtLeast(0) + 50) }
    if (after == before) return
    cached = after
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, after.toJson().toString()).apply()
    listeners.toList().forEach { it(after) }
  }
}
