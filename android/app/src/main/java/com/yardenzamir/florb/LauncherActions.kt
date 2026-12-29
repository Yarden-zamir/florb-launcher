package com.yardenzamir.florb

import android.content.Intent
import com.yardenzamir.florb.BridgeMessages.Refused
import org.json.JSONObject

/** The Florb actions that need the launcher on screen (README R60). The others run in [FlorbActionActivity.run]. */
class LauncherActions(private val launcher: MainActivity) {
  /** An action of [FlorbActionActivity] that runs once the launcher is in front. */
  private var pending: FlorbAction? = null

  /** Reads [MainActivity.EXTRA_ACTION]. The launcher is exported (Home), so the address gets the same checks as from outside. */
  fun take(intent: Intent?) {
    val text = intent?.getStringExtra(MainActivity.EXTRA_ACTION) ?: return
    intent.removeExtra(MainActivity.EXTRA_ACTION)
    pending =
      try {
        FlorbActions.parse(text)
      } catch (error: FlorbActions.Refused) {
        launcher.toast(R.string.action_refused, error.message)
        null
      }
  }

  fun takePending(): FlorbAction? = pending.also { pending = null }

  fun run(action: FlorbAction) {
    val config = launcher.config
    val current = launcher.currentPane()
    when (action) {
      FlorbAction.Home -> launcher.showPage(0, 0)
      FlorbAction.NextPane -> step(1)
      FlorbAction.PreviousPane -> step(-1)
      is FlorbAction.Pane -> show(config.entry(action.paneId), launcher.getString(R.string.action_no_pane_on_map, action.paneId))
      FlorbAction.Drawer -> show(config.panes.firstOrNull { it.pane.kind == "drawer" }, launcher.getString(R.string.action_no_drawer))
      is FlorbAction.MiniPane ->
        when (action.paneId) {
          current?.id -> Unit
          !in config.allPanes.map { it.id } -> launcher.toast(R.string.action_no_pane, action.paneId)
          else ->
            try {
              launcher.openMiniPane(0, null, action.paneId, action.size.width, action.size.height, null)
            } catch (error: Refused) {
              launcher.toast(error.message ?: "")
            }
        }
      FlorbAction.Search -> onPage(JSONObject().put("kind", "search"), pageInFront(setOf("grid", "drawer", "search")))
      FlorbAction.Recents -> onPage(JSONObject().put("kind", "recents"), pageInFront(setOf("grid")))
      FlorbAction.GridMenu -> onPage(JSONObject().put("kind", "gridMenu"), pageInFront(setOf("grid")))
      is FlorbAction.Folder -> {
        val entry = config.entry(action.paneId)?.takeIf { it.pane.kind == "grid" }
        if (entry == null) launcher.toast(R.string.action_no_grid, action.paneId)
        else onPage(JSONObject().put("kind", "folder").put("itemId", action.itemId), entry)
      }
      // Not launcher actions: FlorbActionActivity runs them.
      FlorbAction.Notifications, FlorbAction.Lock, FlorbAction.Settings, FlorbAction.Editor, FlorbAction.ActionList, FlorbAction.LastApp, is FlorbAction.App, is FlorbAction.AddSite,
      is FlorbAction.Focus, FlorbAction.FocusOff, FlorbAction.NextFocus ->
        FlorbActionActivity.run(launcher, action)
    }
  }

  /** The next or the previous pane of the map in reading order. */
  private fun step(by: Int) {
    val order = FlorbActions.readingOrder(launcher.config.panes.map { it.x to it.y })
    if (order.isEmpty()) return
    val at = launcher.currentPane()?.let { order.indexOf(it.x to it.y) } ?: 0
    val (x, y) = order[Math.floorMod(at + by, order.size)]
    launcher.showPage(x, y)
  }

  private fun show(entry: LauncherConfig.PaneEntry?, missing: String) {
    if (entry == null) launcher.toast(missing) else launcher.showPage(entry.x, entry.y)
  }

  /** The bundled page in front when it is of one of [kinds], else Home. Null when Home is not a bundled page. */
  private fun pageInFront(kinds: Set<String>): LauncherConfig.PaneEntry? =
    launcher.currentPane()?.takeIf { it.pane.kind in kinds } ?: launcher.config.paneAt(0, 0)?.takeIf { it.pane.kind in kinds }

  /** Shows [entry] and has its page run [action] (`Action` of web/launcher/src/actions.ts), also a page that still loads. */
  private fun onPage(action: JSONObject, entry: LauncherConfig.PaneEntry?) {
    val bridge = entry?.let { launcher.bridge(it.id) }
    if (entry == null || bridge == null) {
      launcher.toast(R.string.action_no_launcher_page)
      return
    }
    launcher.showPage(entry.x, entry.y)
    bridge.sendWhenReady(BridgeMessages.event("action").put("action", action))
  }
}
