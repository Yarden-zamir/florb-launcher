package com.yardenzamir.florb

import org.json.JSONException
import org.json.JSONObject

/**
 * The context rules of focus modes (README R82): web/launcher/src/rules/context.ts has the types and the parser for
 * the layout editor; the phone tests them here, so Wi-Fi and Bluetooth names never leave it. No Android types, so JVM
 * tests cover it (FocusTest.kt).
 */
object FocusRules {
  const val DAY_MINUTES = 1440

  /** What the conditions read now. [weekday]: 0 is Sunday, as JavaScript's `Date.getDay`. */
  data class Facts(
    val minuteOfDay: Int,
    val weekday: Int,
    val wifi: String? = null,
    val bluetooth: Set<String> = emptySet(),
    val charging: Boolean = false,
    val headphones: Boolean = false,
  )

  sealed interface Condition {
    /** From [from] to [to] (minutes, [to] not included) on [days]; past midnight when [to] is before [from]. */
    data class Time(val from: Int, val to: Int, val days: Set<Int>) : Condition
    data class Wifi(val ssid: String) : Condition
    data class Bluetooth(val name: String) : Condition
    data object Charging : Condition
    data object Headphones : Condition
  }

  data class Rule(val all: Boolean, val conditions: List<Condition>) {
    /** The Android access that the rule needs: Location for Wi-Fi names, Nearby devices for Bluetooth names. */
    val needsLocation: Boolean
      get() = conditions.any { it is Condition.Wifi }
    val needsBluetooth: Boolean
      get() = conditions.any { it is Condition.Bluetooth }
  }

  /** Throws [FocusModes.Broken] when [json] is not a rule. The layout editor and the pages check the same. */
  fun parse(json: JSONObject, what: String): Rule {
    try {
      val match = json.getString("match")
      if (match != "all" && match != "any") throw FocusModes.Broken("$what.match is not all or any")
      val list = json.getJSONArray("conditions")
      if (list.length() == 0) throw FocusModes.Broken("$what has no conditions")
      val conditions =
        (0 until list.length()).map { index ->
          val condition = list.getJSONObject(index)
          when (val kind = condition.getString("kind")) {
            "time" -> {
              val days = condition.getJSONArray("days").let { days -> (0 until days.length()).map { days.getInt(it) }.toSet() }
              val from = condition.getInt("from")
              val to = condition.getInt("to")
              if (from !in 0 until DAY_MINUTES || to !in 0 until DAY_MINUTES || days.isEmpty() || days.any { it !in 0..6 }) throw FocusModes.Broken("$what.conditions[$index] is not a time window")
              Condition.Time(from, to, days)
            }
            "wifi" -> Condition.Wifi(condition.getString("ssid"))
            "bluetooth" -> Condition.Bluetooth(condition.getString("name"))
            "charging" -> Condition.Charging
            "headphones" -> Condition.Headphones
            else -> throw FocusModes.Broken("$what.conditions[$index].kind ${kind.take(20)} is unknown")
          }
        }
      return Rule(match == "all", conditions)
    } catch (error: JSONException) {
      throw FocusModes.Broken("$what does not read: ${error.message}")
    }
  }

  private fun same(a: String, b: String) = a.trim().equals(b.trim(), ignoreCase = true)

  fun matches(condition: Condition, facts: Facts): Boolean =
    when (condition) {
      is Condition.Time -> {
        val now = facts.minuteOfDay
        val yesterday = (facts.weekday + 6) % 7
        when {
          condition.from == condition.to -> facts.weekday in condition.days
          condition.from < condition.to -> facts.weekday in condition.days && now >= condition.from && now < condition.to
          // Past midnight: the evening part starts today, the morning part started yesterday.
          else -> (facts.weekday in condition.days && now >= condition.from) || (yesterday in condition.days && now < condition.to)
        }
      }
      is Condition.Wifi -> facts.wifi != null && same(facts.wifi, condition.ssid)
      is Condition.Bluetooth -> facts.bluetooth.any { same(it, condition.name) }
      Condition.Charging -> facts.charging
      Condition.Headphones -> facts.headphones
    }

  fun matches(rule: Rule, facts: Facts): Boolean = if (rule.all) rule.conditions.all { matches(it, facts) } else rule.conditions.any { matches(it, facts) }

  /** The mode that the rules pick: the first mode in the layout order whose rule matches, or null. */
  fun pick(modes: List<FocusModes.Mode>, facts: Facts): String? = modes.firstOrNull { mode -> mode.rule?.let { matches(it, facts) } == true }?.id

  /** Minutes from [minuteOfDay] to the next start or end of a time window of [modes], or null when they have none. */
  fun minutesToNextEdge(modes: List<FocusModes.Mode>, minuteOfDay: Int): Int? =
    modes
      .flatMap { it.rule?.conditions.orEmpty() }
      .filterIsInstance<Condition.Time>()
      .flatMap { listOf(it.from, it.to) }
      .map { edge -> Math.floorMod(edge - minuteOfDay - 1, DAY_MINUTES) + 1 }
      .minOrNull()
}
