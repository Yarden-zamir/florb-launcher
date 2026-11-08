package com.yardenzamir.florb

import java.net.URI
import java.net.URISyntaxException
import java.net.URLDecoder
import java.net.URLEncoder

/**
 * An action that another app asks Florb to run (README R60): a `florb://action/<kind>?…` address, an activity alias
 * ([Alias]) or a shortcut. Only [FlorbActions.parse] makes one, so every field is checked.
 *
 * The entry point is exported, so an action names only Florb's own things: a map cell, a pane id, a folder id, a size
 * from a fixed list. It never carries an address to open, except [AddSite], which only opens the add sheet with a
 * preview that the person confirms. The launcher checks that the pane or folder exists when it runs the action.
 */
sealed interface FlorbAction {
  /** The `florb://` address of this action. [FlorbActions.parse] gives the same action back. */
  val uri: String

  data object Home : FlorbAction { override val uri = action("home") }
  data object NextPane : FlorbAction { override val uri = action("next") }
  data object PreviousPane : FlorbAction { override val uri = action("previous") }
  data object Drawer : FlorbAction { override val uri = action("drawer") }
  data object Search : FlorbAction { override val uri = action("search") }
  data object Recents : FlorbAction { override val uri = action("recents") }
  data object GridMenu : FlorbAction { override val uri = action("gridMenu") }
  data object Notifications : FlorbAction { override val uri = action("notifications") }
  data object Lock : FlorbAction { override val uri = action("lock") }
  data object Settings : FlorbAction { override val uri = action("settings") }
  /** Opens the layout editor of the sync server in the browser. The address is Florb's own ([FlorbActions.EDITOR]). */
  data object Editor : FlorbAction { override val uri = action("editor") }
  /** Opens the app that the person used last before the app in front (README R31 needs Usage access). */
  data object LastApp : FlorbAction { override val uri = action("lastApp") }
  /** The Florb actions list (Settings > Florb actions). */
  data object ActionList : FlorbAction { override val uri = action("list") }
  /** No focus mode, by hand (README R81). */
  data object FocusOff : FlorbAction { override val uri = action("focusOff") }
  /** The next focus mode of the layout, after the last one no mode. */
  data object NextFocus : FlorbAction { override val uri = action("nextFocus") }

  /** The focus mode [mode] by hand, for [minutes] or until the rules pick another mode (README R81). */
  data class Focus(val mode: String, val minutes: Int?) : FlorbAction {
    override val uri = if (minutes == null) action("focus", "mode" to mode) else action("focus", "mode" to mode, "minutes" to minutes.toString())
  }

  data class Pane(val x: Int, val y: Int) : FlorbAction {
    override val uri = action("pane", "x" to x.toString(), "y" to y.toString())
  }

  data class MiniPane(val paneId: String, val size: MiniSize) : FlorbAction {
    override val uri = action("miniPane", "pane" to paneId, "size" to size.json)
  }

  /** The folder [itemId] on the grid pane [paneId]. */
  data class Folder(val paneId: String, val itemId: String) : FlorbAction {
    override val uri = action("folder", "pane" to paneId, "item" to itemId)
  }

  /** Opens an installed app. */
  data class App(val packageName: String) : FlorbAction {
    override val uri = action("app", "package" to packageName)
  }

  /** Opens the add sheet (README R61). [url] is null when the person types the address in the sheet. */
  data class AddSite(val url: String?) : FlorbAction {
    override val uri = if (url == null) "florb://add" else "florb://add?url=${encode(url)}"
  }
}

/** The sizes of a mini pane, in dp. The same values as `MINI_PANE_SIZES` in web/launcher/src/actions.ts. */
enum class MiniSize(val json: String, val width: Int, val height: Int) {
  SMALL("small", 280, 220),
  MEDIUM("medium", 340, 400),
  TALL("tall", 360, 600),
  LARGE("large", 1200, 1200);

  companion object {
    fun of(json: String): MiniSize? = entries.firstOrNull { it.json == json }
  }
}

private fun encode(value: String): String = URLEncoder.encode(value, Charsets.UTF_8).replace("+", "%20")

private fun action(kind: String, vararg query: Pair<String, String>): String =
  "florb://action/$kind" + if (query.isEmpty()) "" else query.joinToString("&", "?") { (key, value) -> "$key=${encode(value)}" }

/** The checks of a `florb://` address. No Android types, so JVM tests cover it (FlorbActionsTest.kt). */
object FlorbActions {
  /** Characters of a whole address. */
  const val URI_LIMIT = 2200
  /** The layout editor on the default sync server (`DEFAULT_SERVER` in src/remote/runtime.ts). */
  const val EDITOR = "https://florb-sync.yarden-zamir.com/editor/"

  class Refused(message: String) : Exception(message)

  /** The map cells in reading order for Next and Previous pane: the top row first (y grows up), left to right. */
  fun readingOrder(cells: List<Pair<Int, Int>>): List<Pair<Int, Int>> = cells.sortedWith(compareBy({ -it.second }, { it.first }))

  /** Throws [Refused] with the first problem. */
  fun parse(text: String): FlorbAction {
    if (text.length > URI_LIMIT) throw Refused("The address is longer than $URI_LIMIT characters")
    val uri =
      try {
        URI(text)
      } catch (_: URISyntaxException) {
        throw Refused("The address is not valid")
      }
    if (uri.scheme != "florb") throw Refused("The address does not start with florb://")
    if (uri.rawUserInfo != null || uri.port != -1 || uri.rawFragment != null) throw Refused("The address has parts that Florb does not use")
    val query = query(uri.rawQuery)
    fun only(vararg names: String) {
      val extra = query.keys - names.toSet()
      if (extra.isNotEmpty()) throw Refused("Unknown parameter ${extra.first().take(40)}")
    }
    fun required(name: String): String = query[name] ?: throw Refused("$name is missing")
    fun text(name: String, limit: Int): String {
      val value = required(name)
      if (value.isEmpty() || value.length > limit || value.any { it < ' ' }) throw Refused("$name is not text of 1 to $limit characters")
      return value
    }
    fun coordinate(name: String): Int {
      val value = required(name).toIntOrNull()
      if (value == null || value < -BridgeMessages.MAP_LIMIT || value > BridgeMessages.MAP_LIMIT) {
        throw Refused("$name is not a whole number between -${BridgeMessages.MAP_LIMIT} and ${BridgeMessages.MAP_LIMIT}")
      }
      return value
    }
    return when (uri.host) {
      "add" -> {
        only("url")
        if (uri.rawPath.orEmpty().isNotEmpty()) throw Refused("florb://add has no path")
        val url = query["url"]
        if (url != null && !BridgeMessages.isHttpsAddress(url)) throw Refused("url is not an https address")
        FlorbAction.AddSite(url)
      }
      "action" -> {
        val kind = uri.rawPath.orEmpty().removePrefix("/")
        val simple = SIMPLE[kind]
        if (simple != null) {
          only()
          return simple
        }
        when (kind) {
          "pane" -> {
            only("x", "y")
            FlorbAction.Pane(coordinate("x"), coordinate("y"))
          }
          "miniPane" -> {
            only("pane", "size")
            val size = MiniSize.of(required("size")) ?: throw Refused("size is not one of ${MiniSize.entries.joinToString { it.json }}")
            FlorbAction.MiniPane(text("pane", BridgeMessages.PANE_ID_LIMIT), size)
          }
          "folder" -> {
            only("pane", "item")
            FlorbAction.Folder(text("pane", BridgeMessages.PANE_ID_LIMIT), text("item", BridgeMessages.ITEM_KEY_LIMIT))
          }
          "focus" -> {
            only("mode", "minutes")
            val mode = required("mode")
            if (!FocusModes.isModeId(mode)) throw Refused("mode is not 1 to ${FocusModes.ID_LIMIT} characters of a to z, 0 to 9 and -")
            val minutes = query["minutes"]?.let { text -> text.toIntOrNull()?.takeIf { it in com.yardenzamir.florb.Focus.MINUTES } ?: throw Refused("minutes is not a whole number from 1 to 1440") }
            FlorbAction.Focus(mode, minutes)
          }
          "app" -> {
            only("package")
            val name = required("package")
            if (!BridgeMessages.isPackageName(name)) throw Refused("package is not a package name")
            FlorbAction.App(name)
          }
          else -> throw Refused("Unknown action ${kind.take(40)}")
        }
      }
      else -> throw Refused("Unknown address florb://${uri.host.orEmpty().take(40)}")
    }
  }

  private val SIMPLE: Map<String, FlorbAction> =
    listOf(
        FlorbAction.Home,
        FlorbAction.NextPane,
        FlorbAction.PreviousPane,
        FlorbAction.Drawer,
        FlorbAction.Search,
        FlorbAction.Recents,
        FlorbAction.GridMenu,
        FlorbAction.Notifications,
        FlorbAction.Lock,
        FlorbAction.Settings,
        FlorbAction.Editor,
        FlorbAction.LastApp,
        FlorbAction.ActionList,
        FlorbAction.FocusOff,
        FlorbAction.NextFocus,
      )
      .associateBy { it.uri.removePrefix("florb://action/") }

  /** The parameters of a query, decoded. A name twice, or a part without `=`, is refused. */
  private fun query(raw: String?): Map<String, String> {
    if (raw.isNullOrEmpty()) return emptyMap()
    val result = LinkedHashMap<String, String>()
    for (part in raw.split('&')) {
      val equals = part.indexOf('=')
      if (equals <= 0) throw Refused("The query part ${part.take(40)} has no name=value")
      val name = part.substring(0, equals)
      val value =
        try {
          URLDecoder.decode(part.substring(equals + 1).replace("+", "%2B"), Charsets.UTF_8)
        } catch (_: IllegalArgumentException) {
          throw Refused("$name is not encoded right")
        }
      if (result.put(name, value) != null) throw Refused("$name is there twice")
    }
    return result
  }

  /**
   * The activity aliases of the manifest, by class name: apps that list only activities (FNG, Nova's Activities) pick
   * these. AndroidManifest.xml has one `<activity-alias>` per entry (FlorbActionsTest.kt checks both lists).
   */
  enum class Alias(val className: String, val action: FlorbAction) {
    SEARCH("com.yardenzamir.florb.action.Search", FlorbAction.Search),
    HOME("com.yardenzamir.florb.action.Home", FlorbAction.Home),
    NEXT("com.yardenzamir.florb.action.NextPane", FlorbAction.NextPane),
    PREVIOUS("com.yardenzamir.florb.action.PreviousPane", FlorbAction.PreviousPane),
    DRAWER("com.yardenzamir.florb.action.AppList", FlorbAction.Drawer),
    RECENTS("com.yardenzamir.florb.action.RecentApps", FlorbAction.Recents),
    NOTIFICATIONS("com.yardenzamir.florb.action.Notifications", FlorbAction.Notifications),
    LOCK("com.yardenzamir.florb.action.LockScreen", FlorbAction.Lock),
    LAST_APP("com.yardenzamir.florb.action.LastApp", FlorbAction.LastApp),
    ADD_SITE("com.yardenzamir.florb.action.AddSite", FlorbAction.AddSite(null)),
    SETTINGS("com.yardenzamir.florb.action.Settings", FlorbAction.Settings),
    EDITOR("com.yardenzamir.florb.action.Editor", FlorbAction.Editor),
    NEXT_FOCUS("com.yardenzamir.florb.action.NextFocusMode", FlorbAction.NextFocus);

    companion object {
      fun of(className: String?): Alias? = entries.firstOrNull { it.className == className }
    }
  }
}
