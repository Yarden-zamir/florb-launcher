package com.yardenzamir.florb

import org.json.JSONArray
import org.json.JSONObject

/**
 * Which widget of this phone shows on which card of a widget grid (README R44, R59). Free of Android views, so JVM
 * tests cover it. The layout names providers per box; the widget ids belong to this phone, so the phone keeps them
 * with the box id ([Local]).
 */
object AppWidgetSlots {
  /** A widget that this phone holds: Android's widget id, its provider (`package/class`) and the box that shows it. */
  data class Local(val appWidgetId: Int, val provider: String, val boxId: String) {
    init {
      require(AppWidgetGrid.isProviderName(provider)) { "A stored widget has a bad provider name" }
      require(boxId.length in AppWidgetGrid.ID_LENGTH) { "A stored widget has a bad box id" }
    }
  }

  /** One card of a box: one widget of a stack. */
  sealed interface Card {
    val provider: String

    /** A real widget on this phone. */
    data class Bound(val widget: Local) : Card {
      override val provider: String
        get() = widget.provider
    }

    /** A provider of the layout with no widget on this phone (a new phone, a reinstall): "Tap to add … again". */
    data class Missing(override val provider: String) : Card
  }

  data class Placed(val box: WidgetBox, val cards: List<Card>)

  /**
   * [placed]: every box with its cards. [orphans]: widgets of this phone that no card names, for example of a box that
   * the layout editor removed.
   */
  data class Match(val placed: List<Placed>, val orphans: List<Local>) {
    /** The widgets that this phone keeps for [placed], with the box that shows each, so [match] gives the same again. */
    val local: List<Local>
      get() = placed.flatMap { place -> place.cards.filterIsInstance<Card.Bound>().map { it.widget.copy(boxId = place.box.id) } }
  }

  /**
   * Each card takes the first unused widget of this phone of its box and provider. Then a card that is still empty
   * takes an unused widget of its provider from any box, so a box that the layout editor made again keeps its widget.
   */
  fun match(grid: AppWidgetGrid, local: List<Local>): Match {
    val unused = local.toMutableList()
    fun take(predicate: (Local) -> Boolean): Local? = unused.indexOfFirst(predicate).takeIf { it >= 0 }?.let { unused.removeAt(it) }
    val first = grid.boxes.map { box -> box to box.widgets.map { provider -> take { it.boxId == box.id && it.provider == provider } } }
    val placed =
      first.map { (box, widgets) ->
        Placed(box, box.widgets.mapIndexed { index, provider -> (widgets[index] ?: take { it.provider == provider })?.let { Card.Bound(it) } ?: Card.Missing(provider) })
      }
    return Match(placed, unused)
  }

  fun toJson(widgets: List<Local>): String =
    JSONArray(widgets.map { JSONObject().put("id", it.appWidgetId).put("provider", it.provider).put("box", it.boxId) }).toString()

  /** Throws [IllegalArgumentException] for text that [toJson] did not write. */
  fun fromJson(json: String): List<Local> =
    try {
      val list = JSONArray(json)
      (0 until list.length()).map { index ->
        val item = list.getJSONObject(index)
        Local(item.getInt("id"), item.getString("provider"), item.getString("box"))
      }
    } catch (error: org.json.JSONException) {
      throw IllegalArgumentException("The stored Android widgets cannot be read: ${error.message}", error)
    }
}
