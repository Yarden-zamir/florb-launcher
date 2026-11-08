package com.yardenzamir.florb

import org.json.JSONException
import org.json.JSONObject

/**
 * Automations (README R83): "when <context rule> then <Florb action>". web/launcher/src/focus.ts has the full shape for
 * the layout editor; the phone reads the part that it runs here. No Android types, so JVM tests cover it.
 */
object Automations {
  /** The same values as `AUTOMATION_LIMITS` of web/launcher/src/focus.ts. */
  const val EVERY_MS = 10 * 60_000L
  const val PER_HOUR = 10
  const val HOUR_MS = 60 * 60_000L
  /** How long an action waits for the launcher to show; then it is dropped. */
  const val WAIT_MS = 10 * 60_000L

  data class Automation(val id: String, val rule: FocusRules.Rule, val action: FlorbAction)

  /** Actions that run at once. The others wait until the launcher is on screen, so an automation never leaves an app. */
  fun runsAtOnce(action: FlorbAction): Boolean =
    action is FlorbAction.Focus || action == FlorbAction.FocusOff || action == FlorbAction.NextFocus || action == FlorbAction.Lock

  /** Throws [FocusModes.Broken] when an automation does not read or names an action that automations may not run. */
  fun parse(focus: JSONObject): List<Automation> {
    val list = focus.optJSONArray("automations") ?: return emptyList()
    return (0 until list.length()).map { index ->
      val what = "focus.automations[$index]"
      try {
        val json = list.getJSONObject(index)
        val id = json.getString("id")
        if (!FocusModes.isModeId(id)) throw FocusModes.Broken("$what.id is not an id")
        val action =
          try {
            FlorbActions.parse(json.getString("then"))
          } catch (error: FlorbActions.Refused) {
            throw FocusModes.Broken("$what.then is refused: ${error.message}")
          }
        if (action is FlorbAction.AddSite || action == FlorbAction.Editor || action == FlorbAction.ActionList) throw FocusModes.Broken("$what.then opens a screen that automations do not open")
        Automation(id, FocusRules.parse(json.getJSONObject("when"), "$what.when"), action)
      } catch (error: JSONException) {
        throw FocusModes.Broken("$what does not read: ${error.message}")
      }
    }
  }

  /** What [Gate.step] decides for one automation. */
  enum class Decision { NOTHING, RUN, TOO_SOON, HOUR_FULL }

  /**
   * The edges and the limits. An automation runs when its rule starts to match, not while it matches. The first test of
   * an automation (at start, or after a change of the layout) only learns whether it matches: a launcher that starts
   * on the office Wi-Fi does not run "on the office Wi-Fi" again.
   */
  class Gate {
    private val matching = mutableMapOf<String, Boolean>()
    private val lastRun = mutableMapOf<String, Long>()
    private val runs = ArrayDeque<Long>()

    fun step(id: String, matches: Boolean, now: Long): Decision {
      val before = matching.put(id, matches)
      if (before == null || before || !matches) return Decision.NOTHING
      while (runs.isNotEmpty() && now - runs.first() >= HOUR_MS) runs.removeFirst()
      if (lastRun[id]?.let { now - it < EVERY_MS } == true) return Decision.TOO_SOON
      if (runs.size >= PER_HOUR) return Decision.HOUR_FULL
      lastRun[id] = now
      runs.addLast(now)
      return Decision.RUN
    }

    /** Forgets automations that left the layout. */
    fun keep(ids: Set<String>) {
      matching.keys.retainAll(ids)
      lastRun.keys.retainAll(ids)
    }
  }
}
