package com.yardenzamir.florb

import org.json.JSONException
import org.json.JSONObject

/**
 * The part of the focus modes (README R81) that the phone applies: the map cells of the panes and the page dots. The
 * modes are in the launcher data key `focus` (web/launcher/src/focus.ts owns the full shape and checks it). The
 * launcher pages apply the rest: tiles, the dock, colours and hidden apps. No Android types, so JVM tests cover it.
 */
object FocusModes {
  /** The same limits as `FOCUS_LIMITS` of web/launcher/src/focus.ts. */
  /** The launcher data key of the modes: a write of it changes what shows. */
  const val KEY = "focus"
  const val ID_LIMIT = 40
  private const val ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789-"

  /**
   * [panes]: a cell by pane id, or null to take the pane off the map. [pageDots]: null keeps the layout's. [rule]: the
   * context rule of `when` (README R82), or null for a mode by hand only.
   */
  data class Mode(val id: String, val name: String, val panes: Map<String, Pair<Int, Int>?>, val pageDots: LauncherConfig.PageDots?, val rule: FocusRules.Rule? = null)

  class Broken(message: String) : Exception(message)

  fun isModeId(value: String): Boolean = value.length in 1..ID_LIMIT && value.all { it in ID_CHARS }

  /** The automations of [config] (README R83). Throws [Broken] when they do not read. */
  fun automations(config: LauncherConfig): List<Automations.Automation> {
    val focus = config.appData[Pane.LAUNCHER_ORIGIN]?.opt(KEY) ?: return emptyList()
    return Automations.parse(focus as? JSONObject ?: throw Broken("focus is not an object"))
  }

  /** The modes of [config], in their order. Throws [Broken] when the key does not read. */
  fun modes(config: LauncherConfig): List<Mode> {
    val focus = config.appData[Pane.LAUNCHER_ORIGIN]?.opt(KEY) ?: return emptyList()
    try {
      val list = (focus as? JSONObject ?: throw Broken("focus is not an object")).getJSONArray("modes")
      return (0 until list.length()).map { index ->
        val mode = list.getJSONObject(index)
        val id = mode.getString("id")
        if (!isModeId(id)) throw Broken("focus.modes[$index].id is not a mode id")
        val cells = mode.getJSONObject("panes")
        val panes = cells.keys().asSequence().associateWith { paneId -> if (cells.isNull(paneId)) null else cells.getJSONObject(paneId).let { it.getInt("x") to it.getInt("y") } }
        val dots = mode.optJSONObject("pageDots")?.let { LauncherConfig.PageDots(it.getBoolean("shown"), it.getLong("holdMs")) }
        val rule = mode.optJSONObject("when")?.let { FocusRules.parse(it, "focus.modes[$index].when") }
        Mode(id, mode.getString("name"), panes, dots, rule)
      }
    } catch (error: JSONException) {
      throw Broken("focus does not read: ${error.message}")
    }
  }

  /**
   * [base] as it shows in [mode]. A pane that the mode puts on a cell goes there; a pane that it takes off the map, or
   * whose cell it gives to another pane, leaves the map. A pane id that the layout does not have changes nothing. When
   * the result has no pane at 0, 0 or two panes on one cell, the panes stay as in [base] and [problem] says why.
   */
  fun applied(base: LauncherConfig, mode: Mode, problem: (String) -> Unit = {}): LauncherConfig {
    val known = base.allPanes.associateBy { it.id }
    val placed = mode.panes.filterKeys { it in known }
    val taken = placed.values.filterNotNull().toSet()
    val stay = base.panes.filter { it.id !in placed && (it.x to it.y) !in taken }
    val moved = placed.mapNotNull { (id, cell) -> cell?.let { LauncherConfig.PaneEntry(it.first, it.second, known.getValue(id)) } }
    // The layout order of the panes stays: it decides which portal shows a pane (README R68).
    val order = base.allPanes.map { it.id }
    val entries = (stay + moved).sortedBy { order.indexOf(it.id) }
    val onMap = entries.map { it.id }.toSet()
    val dots = mode.pageDots ?: base.pageDots
    if (entries.none { it.x == 0 && it.y == 0 }) {
      problem("Focus mode ${mode.id} leaves no pane at 0, 0, so the panes stay as in the layout")
      return base.copy(pageDots = dots)
    }
    if (entries.map { it.x to it.y }.toSet().size != entries.size) {
      problem("Focus mode ${mode.id} puts two panes on one cell, so the panes stay as in the layout")
      return base.copy(pageDots = dots)
    }
    return base.copy(panes = entries, offMap = base.allPanes.filter { it.id !in onMap }, pageDots = dots)
  }

  /** [base] in the mode [modeId]; [base] for null, an unknown id or modes that do not read. */
  fun display(base: LauncherConfig, modeId: String?, problem: (String) -> Unit = {}): LauncherConfig {
    if (modeId == null || !base.complete) return base
    val modes =
      try {
        modes(base)
      } catch (error: Broken) {
        problem(error.message ?: "focus does not read")
        return base
      }
    return modes.firstOrNull { it.id == modeId }?.let { applied(base, it, problem) } ?: base
  }
}
