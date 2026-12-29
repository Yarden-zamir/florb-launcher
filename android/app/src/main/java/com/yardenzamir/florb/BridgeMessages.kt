package com.yardenzamir.florb

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener

/** The messages of the bridge and their checks. No Android types, so JVM tests cover it (LauncherBridgeTest.kt). */
object BridgeMessages {
  const val PROTOCOL = 1
  /** The most boxes of `covers` in one `portals` report: the tiles of a grid or a canvas over its portals. */
  const val COVERS_LIMIT = 400
  /** Characters of one message. A write of the largest allowed data fits. */
  const val MESSAGE_LIMIT = 256 * 1024
  const val KEY_LIMIT = 100
  const val KEYS_LIMIT = 200
  /** Characters of all data of one origin as JSON. The same as `DATA_LIMITS.write` in protocol.ts. */
  const val DATA_WRITE_LIMIT = 200_000
  const val ORIGINS_LIMIT = 20
  const val SHORTCUT_ID_LIMIT = 500
  /** Characters of a notification key (`StatusBarNotification.key`: user, package, id, tag, uid). */
  const val NOTIFICATION_KEY_LIMIT = 1000
  /** Map positions that a page can name. The same as `MAP_LIMIT` in web/launcher/src/actions.ts. */
  const val MAP_LIMIT = 1000
  /** The size of a mini pane in dp, on each axis. The same as `MINI_PANE_SIZE` in protocol.ts. */
  val MINI_PANE_SIZE = 120..1200
  /** Search limits. The same values as `SEARCH_MESSAGE_LIMITS` in protocol.ts. */
  const val QUERY_LIMIT = 500
  const val PROVIDER_NAME_LIMIT = 40
  const val PROVIDER_ITEMS = 8
  const val ITEM_ID_LIMIT = 200
  const val ITEM_TITLE_LIMIT = 100
  const val ITEM_SUBTITLE_LIMIT = 200
  const val CONTACT_KEY_LIMIT = 1000
  /** A detail of a contact: its label (a type label or an app's MIME type) and its place among the same kind and label. */
  const val DETAIL_LABEL_LIMIT = 200
  const val DETAIL_INDEX_LIMIT = 99
  /** Characters of a pane id (`PaneSpec.id` in src/config.ts). */
  const val PANE_ID_LIMIT = 100
  /** Characters of a grid item id that a page names (`openLinkTile`). */
  const val ITEM_KEY_LIMIT = 200
  /** Characters of an https address. The same as `ADDRESS_LIMIT` in protocol.ts. */
  const val ADDRESS_LIMIT = 2000
  /** Portals of one grid, and the largest corner in CSS pixels. The same as `PORTAL_LIMITS` in protocol.ts. */
  const val PORTALS_LIMIT = 40
  const val PORTAL_RADIUS_LIMIT = 200.0
  /** Characters of the JSON of a pane that a page adds (`addPane`). A widget pane holds at most 50 000 of HTML. */
  const val PANE_JSON_LIMIT = 60_000
  private const val PACKAGE_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_."

  val HAPTICS = setOf("pick", "drop", "tick")

  class Refused(val id: Int?, message: String) : Exception(message)

  data class Bounds(val x: Double, val y: Double, val width: Double, val height: Double)

  /** `PortalBox` of protocol.ts: a portal tile of the sender's grid in CSS pixels (README R68). */
  data class PortalBox(val itemId: String, val paneId: String, val x: Double, val y: Double, val width: Double, val height: Double, val radius: Double, val live: Boolean)

  /** `ProviderItem` of protocol.ts. [icon] and [url] are https addresses ([isHttpsAddress]). */
  data class ProviderItem(val id: String, val title: String, val subtitle: String?, val icon: String? = null, val url: String? = null) {
    fun toJson(): JSONObject =
      JSONObject().put("id", id).put("title", title).also { json ->
        if (subtitle != null) json.put("subtitle", subtitle)
        if (icon != null) json.put("icon", icon)
        if (url != null) json.put("url", url)
      }
  }

  sealed interface Request {
    val id: Int

    /** Only the bundled pages may send these ([Pane.bundled]): their answers hold contacts, events, shortcut names or another pane's picture. */
    sealed interface Bundled : Request

    /** Only the sheet page sends these: [SheetActivity] answers them, the launcher refuses them. */
    sealed interface Sheet : Bundled

    /**
     * A read of the phone's data that can take long. The bridge answers it off the UI thread, so [LauncherHost.handle] must
     * read no state of the UI thread for it.
     */
    sealed interface PhoneRead : Request

    /** A tap that first looks something up on the phone, then opens it: off the UI thread too, and never behind a search. */
    sealed interface PhoneOpen : PhoneRead

    data class Hello(override val id: Int) : Request
    data class Launch(override val id: Int, val packageName: String, val bounds: Bounds?) : Request
    data class Shortcuts(override val id: Int, val packageName: String) : Request
    data class StartShortcut(override val id: Int, val packageName: String, val shortcutId: String) : PhoneOpen
    data class AppInfo(override val id: Int, val packageName: String) : Request
    data class Uninstall(override val id: Int, val packageName: String) : Request
    data class ChangeIcon(override val id: Int, val packageName: String) : Request
    data class SetAppHidden(override val id: Int, val packageName: String, val hidden: Boolean) : Request
    data class OpenSettings(override val id: Int) : Request
    data class OpenHomeSettings(override val id: Int) : Request
    data class SearchHandlers(override val id: Int) : Bundled
    data class PickWallpaper(override val id: Int) : Request
    data class OpenAccessibilitySettings(override val id: Int) : Request
    data class OpenUsageAccess(override val id: Int) : Request
    data class Notifications(override val id: Int, val packageName: String) : Request
    data class OpenNotification(override val id: Int, val key: String) : Request
    data class DismissNotification(override val id: Int, val key: String) : Request
    data class OpenNotificationAccess(override val id: Int) : Request
    data class HoldPager(override val id: Int, val hold: Boolean) : Request
    data class BackLayer(override val id: Int, val open: Boolean) : Request
    data class Haptic(override val id: Int, val kind: String) : Request
    data class ExpandNotifications(override val id: Int) : Request
    data class LockScreen(override val id: Int) : Request
    /** A focus mode by hand (README R81): a mode id ([FocusModes.isModeId]) or null, for [minutes] or until the rules change. */
    data class SetFocus(override val id: Int, val mode: String?, val minutes: Int?) : Request
    data class AllowHiddenApps(override val id: Int) : Request
    data class FocusAuto(override val id: Int) : Request
    data class OpenLastApp(override val id: Int) : Request
    data class ShowPane(override val id: Int, val x: Int, val y: Int) : Request
    /** Pauses the profile [profile] (its serial number) or turns it on again (README R90). */
    data class PauseProfile(override val id: Int, val profile: Long, val paused: Boolean) : Bundled, PhoneRead
    /** README R87: the drag of an app from a launcher page goes on over Home ([Carry]). */
    data class CarryToHome(override val id: Int, val packageName: String) : Bundled
    /** README R87: a press starts on an app of the page; the grid of its portal leaves the long press to it. */
    data class ClaimPress(override val id: Int) : Bundled
    /** A pane in a floating card of at most [widthDp] × [heightDp], next to [anchor] (CSS pixels of the sender) when it is there (README R57). */
    data class OpenMiniPane(override val id: Int, val paneId: String, val widthDp: Int, val heightDp: Int, val anchor: Bounds?) : Request
    /** [value] is a JSON value (JSONObject, JSONArray, String, Number, Boolean); null removes the key. */
    data class SetData(override val id: Int, val key: String, val value: Any?) : Request
    data class ShowKeyboard(override val id: Int) : Request
    data class WebSearch(override val id: Int, val query: String) : Request
    /** The next ones serve search. */
    data class AllShortcuts(override val id: Int) : Bundled, PhoneRead
    data class SearchContacts(override val id: Int, val query: String) : Bundled, PhoneRead
    /** The contact card, or with [target] a detail of the contact and what to do with it (README R53). */
    data class OpenContact(override val id: Int, val key: String, val target: ContactDetails.Target? = null) : Bundled, PhoneOpen
    data class SearchEvents(override val id: Int, val query: String) : Bundled, PhoneRead
    data class OpenEvent(override val id: Int, val eventId: Long, val begin: Long, val end: Long) : Bundled, PhoneOpen
    /** The At a Glance tile (README R74): the next events, the calendar app, and the weather at [city] or at the phone's coarse location. */
    data class UpcomingEvents(override val id: Int) : Bundled, PhoneRead
    data class OpenCalendar(override val id: Int) : Bundled
    data class Weather(override val id: Int, val city: String?, val fahrenheit: Boolean) : Bundled, PhoneRead
    /** A typed phone number, email address, https address or place ([SearchRules.valid]). */
    data class QuickAction(override val id: Int, val action: SearchRules.QuickAction, val value: String) : Bundled
    data class OpenSystemSettings(override val id: Int, val page: SearchRules.SettingsPage) : Bundled
    data class RequestPermission(override val id: Int, val permission: Permission) : Bundled
    data class AskProviders(override val id: Int, val query: String) : Bundled
    data class OpenProviderItem(override val id: Int, val paneId: String, val itemId: String) : Bundled
    /** Opens the address of a link tile of the sender's grid (README R47). The address comes from the layout, never from the message. */
    data class OpenLinkTile(override val id: Int, val itemId: String) : Bundled
    /** The portals of the sender's grid (README R68), report [seq]. The handler checks the panes and the page size. */
    /** [covers]: boxes (CSS pixels) of tiles that draw over the portals; a touch there goes to the page only (README R77). */
    data class Portals(override val id: Int, val seq: Int, val items: List<PortalBox>, val covers: List<Bounds> = emptyList()) : Bundled
    data class PortalSnapshot(override val id: Int, val itemId: String) : Bundled
    /** A new off-map pane: a `PaneSpec` of src/config.ts with `at: null`, never a launcher pane. The handler checks the rest. */
    data class AddPane(override val id: Int, val pane: JSONObject) : Bundled
    /** Any launcher pane may send the next two. [icon] is an https address ([isHttpsAddress]). */
    data class SearchProvider(override val id: Int, val name: String, val icon: String? = null) : Request
    data class SearchResults(override val id: Int, val queryId: Int, val items: List<ProviderItem>) : Request
    /** The add sheet asks for an Add site row of search ([SheetActivity], README R61). Any bundled page may send it. */
    data class OpenAddSite(override val id: Int, val url: String) : Bundled

    data class PreviewSite(override val id: Int, val url: String) : Sheet
    /** Where the live preview shows, in CSS pixels of the sheet page; a size of 0 hides it. */
    data class PreviewFrame(override val id: Int, val bounds: Bounds) : Sheet
    data class AddSite(override val id: Int, val site: SiteAdd) : Sheet
    data class CopyText(override val id: Int, val text: String) : Sheet
    /** A line for the diagnostic log (README R69). The page puts no private data in it. */
    data class Diagnostic(override val id: Int, val text: String) : Bundled
    /** A `florb://` address ([FlorbActions.parse] checks it when it runs). */
    data class RunFlorbAction(override val id: Int, val uri: String) : Sheet
    data class ShortcutDone(override val id: Int, val uri: String, val label: String) : Sheet
    data class CloseSheet(override val id: Int) : Sheet
  }

  /**
   * What `addSite` adds, in one change of the layout. [pane] is the JSON of a new website pane, or null for a link tile
   * alone. [writes] are new values of keys of the bundled pages' data: only `gestures` and `pane:<grid id>`.
   */
  data class SiteAdd(val pane: JSONObject?, val writes: Map<String, Any>, val open: SiteOpen, val label: String)

  /** What shows after `addSite`: the new pane on the map, the new pane as a mini pane, or Home with the new tile. */
  sealed interface SiteOpen {
    data object Pane : SiteOpen
    data class Mini(val size: MiniSize) : SiteOpen
    data object Home : SiteOpen
  }

  /** Android permissions that search asks for, each after a tap on its Allow button. */
  enum class Permission(val json: String) {
    CONTACTS("contacts"),
    CALENDAR("calendar"),
    /** Coarse location, for the weather of the At a Glance tile (README R74). */
    LOCATION("location"),
    /** Precise location, for the Wi-Fi name of focus rules (README R82). */
    WIFI("wifi"),
    /** Android's Nearby devices access, for the names of Bluetooth devices in focus rules. */
    BLUETOOTH("bluetooth");

    companion object {
      fun of(json: String): Permission? = entries.firstOrNull { it.json == json }
    }
  }

  fun isPackageName(value: String): Boolean =
    value.length in 3..255 && value.contains('.') && value.all { it in PACKAGE_CHARS }

  /** The rule of `isHttpsAddress` in protocol.ts: https, a host, no user name, no spaces or control characters. */
  fun isHttpsAddress(value: String): Boolean {
    val scheme = "https://"
    if (value.length > ADDRESS_LIMIT || !value.startsWith(scheme)) return false
    val host = value.removePrefix(scheme).takeWhile { it != '/' && it != '?' && it != '#' }
    return host.isNotEmpty() && '@' !in host && value.all { it > ' ' && it != '\u007f' }
  }

  /** The tiles of the grid pane or the canvas (README R75) [paneId], each with its `id` and `tile`. */
  fun gridItems(launcherData: JSONObject?, paneId: String): List<JSONObject> =
    (launcherData?.optJSONObject("pane:$paneId") ?: launcherData?.optJSONObject("canvas:$paneId"))?.optJSONArray("items").readable()

  /**
   * The address of the link tile [itemId] (`LinkTile` of web/launcher/src/model.ts) as the pane [paneId] shows it in the
   * focus mode [modeId]: on the grid, in a folder of it, or in the dock. A mode can swap a tile of one cell and have its
   * own dock (`withMode` of web/launcher/src/focus.ts). Null when there is no such tile or its address is not https.
   */
  fun linkTileAddress(launcherData: JSONObject?, modeId: String?, paneId: String, itemId: String): String? {
    if (launcherData == null) return null
    val mode = modeId?.let { id -> launcherData.optJSONObject(FocusModes.KEY)?.optJSONArray("modes").readable().firstOrNull { it.optString("id") == id } }
    val items = gridItems(launcherData, paneId)
    val dock = (mode?.optJSONArray("dock") ?: launcherData.optJSONArray("dock")).readable()
    val folderTiles = items.flatMap { it.optJSONObject("tile")?.optJSONArray("tiles").readable() }
    val entry = (items + dock + folderTiles).firstOrNull { it.optString("id") == itemId } ?: return null
    val swap = mode?.optJSONObject("grids")?.optJSONObject(paneId)?.optJSONObject("swap")?.optJSONObject(itemId)
    val tile = swap?.takeIf { entry in items && entry.optInt("w") == 1 && entry.optInt("h") == 1 } ?: entry.optJSONObject("tile") ?: return null
    return tile.optString("url").takeIf { tile.optString("kind") == "link" && isHttpsAddress(it) }
  }

  /** The objects of a list of stored data. Nothing checked that data here, so other values do not count. */
  private fun JSONArray?.readable(): List<JSONObject> = (0 until (this?.length() ?: 0)).mapNotNull { this?.optJSONObject(it) }

  /** Reads the fields of [json], and refuses the message at the first one that does not fit. [at]: the place of [json] in the message, for the reason. */
  private class Fields(val json: JSONObject, private val at: String, private val id: Int) {
    fun refuse(reason: String): Nothing = throw Refused(id, reason)

    fun has(name: String): Boolean = json.has(name)

    fun text(name: String, limit: Int): String {
      val value = json.opt(name)
      if (value !is String || value.isEmpty() || value.length > limit) refuse("$at$name is not text of 1 to $limit characters")
      return value
    }

    fun optText(name: String, limit: Int): String? = if (has(name)) text(name, limit) else null

    fun bool(name: String): Boolean = json.opt(name) as? Boolean ?: refuse("$at$name is not true or false")

    fun int(name: String, range: IntRange): Int {
      val value = json.opt(name)
      if (value !is Int || value !in range) refuse("$at$name is not a whole number from ${range.first} to ${range.last}")
      return value
    }

    fun long(name: String, low: Long): Long {
      val value = json.opt(name)
      val number = (value as? Int)?.toLong() ?: value as? Long ?: refuse("$at$name is not a whole number")
      if (number < low) refuse("$at$name is less than $low")
      return number
    }

    fun number(name: String, low: Double, high: Double): Double {
      val value = (json.opt(name) as? Number)?.toDouble() ?: refuse("$at$name is not a number")
      if (!value.isFinite() || value < low || value > high) refuse("$at$name is not between $low and $high")
      return value
    }

    fun packageName(): String = text("packageName", 255).also { if (!isPackageName(it)) refuse("packageName is not a package name") }

    fun address(name: String): String =
      (json.opt(name) as? String)?.takeIf(::isHttpsAddress) ?: refuse("$at$name is not an https address of at most $ADDRESS_LIMIT characters")

    fun optAddress(name: String): String? = if (has(name)) address(name) else null

    fun child(name: String): Fields = Fields(json.opt(name) as? JSONObject ?: refuse("$at$name is not an object"), "$at$name.", id)

    /** A list of at most [limit] objects, each read by [read]. */
    fun <T> list(name: String, limit: Int, read: (Fields) -> T): List<T> {
      val value = json.opt(name)
      if (value !is JSONArray || value.length() > limit) refuse("$at$name is not a list of at most $limit")
      return (0 until value.length()).map { index ->
        read(Fields(value.opt(index) as? JSONObject ?: refuse("$at$name[$index] is not an object"), "$at$name[$index].", id))
      }
    }

    fun bounds(): Bounds = Bounds(number("x", -PIXELS, PIXELS), number("y", -PIXELS, PIXELS), number("width", 0.0, PIXELS), number("height", 0.0, PIXELS))

    fun optBounds(name: String): Bounds? = if (has(name)) child(name).bounds() else null
  }

  private const val PIXELS = 100_000.0
  private val CELLS = -MAP_LIMIT..MAP_LIMIT

  /** Throws [Refused] with the first problem. */
  fun parse(text: String): Request {
    if (text.length > MESSAGE_LIMIT) throw Refused(null, "The message is larger than $MESSAGE_LIMIT characters")
    val message =
      try {
        JSONTokener(text).nextValue() as? JSONObject ?: throw Refused(null, "The message is not a JSON object")
      } catch (_: JSONException) {
        throw Refused(null, "The message is not valid JSON")
      }
    val id = message.opt("id")
    if (id !is Int || id < 1) throw Refused(null, "The message has no id")
    return parse(id, Fields(message, "", id))
  }

  private fun parse(id: Int, message: Fields): Request =
    with(message) {
      when (val type = json.opt("type")) {
        "hello" -> Request.Hello(id)
        "launch" -> Request.Launch(id, packageName(), optBounds("bounds"))
        "shortcuts" -> Request.Shortcuts(id, packageName())
        "startShortcut" -> Request.StartShortcut(id, packageName(), text("shortcutId", SHORTCUT_ID_LIMIT))
        "appInfo" -> Request.AppInfo(id, packageName())
        "uninstall" -> Request.Uninstall(id, packageName())
        "changeIcon" -> Request.ChangeIcon(id, packageName())
        "setAppHidden" -> Request.SetAppHidden(id, packageName(), bool("hidden"))
        "openSettings" -> Request.OpenSettings(id)
        "openHomeSettings" -> Request.OpenHomeSettings(id)
        "searchHandlers" -> Request.SearchHandlers(id)
        "pickWallpaper" -> Request.PickWallpaper(id)
        "openAccessibilitySettings" -> Request.OpenAccessibilitySettings(id)
        "openUsageAccess" -> Request.OpenUsageAccess(id)
        "notifications" -> Request.Notifications(id, packageName())
        "openNotification" -> Request.OpenNotification(id, text("key", NOTIFICATION_KEY_LIMIT))
        "dismissNotification" -> Request.DismissNotification(id, text("key", NOTIFICATION_KEY_LIMIT))
        "openNotificationAccess" -> Request.OpenNotificationAccess(id)
        "holdPager" -> Request.HoldPager(id, bool("hold"))
        "backLayer" -> Request.BackLayer(id, bool("open"))
        "haptic" -> Request.Haptic(id, text("kind", 10).also { if (it !in HAPTICS) refuse("kind is not a known haptic") })
        "expandNotifications" -> Request.ExpandNotifications(id)
        "lockScreen" -> Request.LockScreen(id)
        "setFocus" -> {
          val mode = json.opt("mode")
          if (mode != JSONObject.NULL && (mode !is String || !FocusModes.isModeId(mode))) refuse("mode is not a mode id or null")
          Request.SetFocus(id, mode as? String, if (has("minutes")) int("minutes", Focus.MINUTES) else null)
        }
        "allowHiddenApps" -> Request.AllowHiddenApps(id)
        "focusAuto" -> Request.FocusAuto(id)
        "openLastApp" -> Request.OpenLastApp(id)
        "showPane" -> Request.ShowPane(id, int("x", CELLS), int("y", CELLS))
        "pauseProfile" -> Request.PauseProfile(id, long("profile", 1), bool("paused"))
        "carryToHome" -> Request.CarryToHome(id, packageName())
        "claimPress" -> Request.ClaimPress(id)
        "openMiniPane" -> Request.OpenMiniPane(id, text("paneId", PANE_ID_LIMIT), int("width", MINI_PANE_SIZE), int("height", MINI_PANE_SIZE), optBounds("anchor"))
        "showKeyboard" -> Request.ShowKeyboard(id)
        "webSearch" -> Request.WebSearch(id, text("query", QUERY_LIMIT))
        "allShortcuts" -> Request.AllShortcuts(id)
        "searchContacts" -> Request.SearchContacts(id, text("query", QUERY_LIMIT))
        "openContact" -> Request.OpenContact(id, text("key", CONTACT_KEY_LIMIT), if (has("detail")) contactTarget(this) else null)
        "searchEvents" -> Request.SearchEvents(id, text("query", QUERY_LIMIT))
        "upcomingEvents" -> Request.UpcomingEvents(id)
        "openCalendar" -> Request.OpenCalendar(id)
        "weather" -> Request.Weather(id, optText("city", Glance.CITY_LIMIT), bool("fahrenheit"))
        "openEvent" -> Request.OpenEvent(id, long("eventId", 0), long("begin", Long.MIN_VALUE), long("end", Long.MIN_VALUE))
        "quickAction" -> {
          val action = SearchRules.QuickAction.of(text("action", 20)) ?: refuse("action is not a known quick action")
          val value = text("value", QUERY_LIMIT)
          if (!SearchRules.valid(action, value)) refuse("value does not fit the action ${action.json}")
          Request.QuickAction(id, action, value)
        }
        "openSystemSettings" -> Request.OpenSystemSettings(id, SearchRules.SettingsPage.of(text("page", 40)) ?: refuse("page is not a known settings page"))
        "requestPermission" -> Request.RequestPermission(id, Permission.of(text("permission", 20)) ?: refuse("permission is not contacts, calendar, location, wifi or bluetooth"))
        "askProviders" -> Request.AskProviders(id, text("query", QUERY_LIMIT))
        "openProviderItem" -> Request.OpenProviderItem(id, text("paneId", PANE_ID_LIMIT), text("itemId", ITEM_ID_LIMIT))
        "openLinkTile" -> Request.OpenLinkTile(id, text("itemId", ITEM_KEY_LIMIT))
        "portals" -> {
          val boxes = list("items", PORTALS_LIMIT, ::portalBox)
          if (boxes.distinctBy { it.itemId }.size != boxes.size) refuse("items has an item id twice")
          Request.Portals(id, int("seq", 1..Int.MAX_VALUE), boxes, if (has("covers")) list("covers", COVERS_LIMIT) { it.bounds() } else emptyList())
        }
        "portalSnapshot" -> Request.PortalSnapshot(id, text("itemId", ITEM_KEY_LIMIT))
        "addPane" -> {
          val pane = child("pane")
          if (pane.json.toString().length > PANE_JSON_LIMIT) refuse("pane is larger than $PANE_JSON_LIMIT characters")
          pane.text("id", PANE_ID_LIMIT)
          if (!pane.has("at") || !pane.json.isNull("at")) refuse("pane.at is not null: a page adds off-map panes only")
          if (pane.has("launcher") && pane.bool("launcher")) refuse("A page cannot add a launcher pane")
          Request.AddPane(id, pane.json)
        }
        "searchProvider" -> Request.SearchProvider(id, text("name", PROVIDER_NAME_LIMIT), optAddress("icon"))
        "searchResults" -> {
          // The rules of `parseProviderItems` in protocol.ts.
          val items =
            list("items", PROVIDER_ITEMS) {
              ProviderItem(it.text("id", ITEM_ID_LIMIT), it.text("title", ITEM_TITLE_LIMIT), it.optText("subtitle", ITEM_SUBTITLE_LIMIT), it.optAddress("icon"), it.optAddress("url"))
            }
          if (items.distinctBy { it.id }.size != items.size) refuse("items has an id twice")
          Request.SearchResults(id, int("queryId", 1..Int.MAX_VALUE), items)
        }
        "openAddSite" -> Request.OpenAddSite(id, address("url"))
        "previewSite" -> Request.PreviewSite(id, address("url"))
        "previewFrame" -> Request.PreviewFrame(id, child("bounds").bounds())
        "addSite" -> Request.AddSite(id, siteAdd(this))
        "copyText" -> Request.CopyText(id, text("text", ADDRESS_LIMIT + 100))
        "diagnostic" -> Request.Diagnostic(id, text("text", Diagnostics.TEXT_LIMIT))
        "runFlorbAction" -> Request.RunFlorbAction(id, text("uri", FlorbActions.URI_LIMIT))
        "shortcutDone" -> Request.ShortcutDone(id, text("uri", FlorbActions.URI_LIMIT), text("label", LABEL_LIMIT))
        "closeSheet" -> Request.CloseSheet(id)
        "setData" -> {
          if (!has("value")) refuse("setData needs a value (null removes the key)")
          Request.SetData(id, text("key", KEY_LIMIT), json.get("value").takeIf { it != JSONObject.NULL })
        }
        else -> refuse("Unknown request type ${type.toString().take(40)}")
      }
    }

  /** Characters of a pane label or a tile name. */
  const val LABEL_LIMIT = 40
  /** Host names in `appHosts` or `signInHosts` of a new pane. */
  const val HOSTS_LIMIT = 20

  /** A host name, or `*.domain`: lower-case letters, digits, dots and dashes. */
  fun isHostPattern(value: String): Boolean {
    val host = value.removePrefix("*.")
    return host.length in 1..253 && host.contains('.') && !host.startsWith('.') && !host.endsWith('.') &&
      host.all { it in 'a'..'z' || it in '0'..'9' || it == '.' || it == '-' }
  }

  /**
   * The fields of `addSite`. The launcher checks the id, the cell and the keys against the layout.
   */
  private fun siteAdd(message: Fields): SiteAdd =
    with(message) {
      val label = text("label", LABEL_LIMIT)
      if (label.isBlank() || label.any { it < ' ' }) refuse("label is blank or has a control character")
      val pane = if (json.isNull("pane")) null else child("pane").also { sitePane(it, label) }.json
      val writes = child("writes").json
      if (writes.length() > 3) refuse("writes has more than 3 keys")
      val values =
        writes.keys().asSequence().associateWith { key ->
          if (key != "gestures" && !(key.startsWith("pane:") && key.length in 6..KEY_LIMIT)) refuse("writes may change only gestures and pane:<id>")
          writes.get(key) as? JSONObject ?: refuse("writes.$key is not an object")
        }
      if (pane == null && values.isEmpty()) refuse("addSite adds nothing")
      val how = child("open")
      val open =
        when (how.text("kind", 20)) {
          "pane" -> SiteOpen.Pane
          "home" -> SiteOpen.Home
          "mini" -> SiteOpen.Mini(MiniSize.of(how.text("size", 20)) ?: refuse("open.size is not a mini pane size"))
          else -> refuse("open.kind is not pane, mini or home")
        }
      if (open != SiteOpen.Home && pane == null) refuse("Only a new pane opens as a pane or a mini pane")
      SiteAdd(pane, values, open, label)
    }

  /** A plain website pane: no bridge, no code, no hidden parts, and its start page on its app hosts. */
  private fun sitePane(pane: Fields, label: String) {
    with(pane) {
      json.keys().asSequence().firstOrNull { it !in SITE_PANE_KEYS }?.let { refuse("pane has an unknown field ${it.take(40)}") }
      val id = text("id", PANE_ID_LIMIT)
      if (id.any { it <= ' ' }) refuse("pane.id has a space")
      if (json.opt("label") != label) refuse("pane.label is not the label")
      val url = address("url")
      if (Pane.httpsOrigin(url) in setOf(null, Pane.LAUNCHER_ORIGIN) || Pane.httpsHost(url)?.endsWith(".${Widget.DOMAIN}") == true) refuse("pane.url is not the address of a website")
      val hosts =
        listOf("appHosts", "signInHosts").map { name ->
          val list = json.opt(name) as? JSONArray ?: refuse("pane.$name is not a list")
          if (list.length() > HOSTS_LIMIT) refuse("pane.$name has more than $HOSTS_LIMIT hosts")
          (0 until list.length()).map { index -> (list.opt(index) as? String)?.takeIf(::isHostPattern) ?: refuse("pane.$name[$index] is not a host name or *.domain") }
        }
      if (bool("desktopMode") || bool("launcher")) refuse("pane.desktopMode and pane.launcher must be false")
      if ((json.opt("hiddenElements") as? JSONArray)?.length() != 0) refuse("pane.hiddenElements must be empty")
      if (json.opt("at") != JSONObject.NULL) {
        val at = child("at")
        if (at.json.length() != 2) refuse("pane.at is not a map cell or null")
        at.int("x", CELLS)
        at.int("y", CELLS)
      }
      try {
        Pane(id, label, url, hosts[0].toSet(), emptySet())
      } catch (error: IllegalArgumentException) {
        refuse("pane: ${error.message}")
      }
    }
  }

  private val SITE_PANE_KEYS = setOf("id", "at", "label", "url", "appHosts", "signInHosts", "desktopMode", "hiddenElements", "launcher")

  /** `detail` and `action` of `openContact`: a known kind, a label, an index, and an action that the kind allows. */
  private fun contactTarget(message: Fields): ContactDetails.Target {
    val detail = message.child("detail")
    val kind = ContactDetails.Kind.of(detail.text("kind", 20)) ?: detail.refuse("detail.kind is not a known kind")
    val label = detail.json.opt("label")
    if (label !is String || label.length > DETAIL_LABEL_LIMIT) detail.refuse("detail.label is not text of at most $DETAIL_LABEL_LIMIT characters")
    val action = ContactDetails.Action.of(message.text("action", 20)) ?: message.refuse("action is not a known action")
    if (!ContactDetails.allowed(kind, action)) message.refuse("A ${kind.json} detail has no action ${action.json}")
    return ContactDetails.Target(ContactDetails.Ref(kind, label, detail.int("index", 0..DETAIL_INDEX_LIMIT)), action)
  }

  private fun portalBox(item: Fields): PortalBox {
    val box = item.bounds()
    return PortalBox(item.text("itemId", ITEM_KEY_LIMIT), item.text("paneId", PANE_ID_LIMIT), box.x, box.y, box.width, box.height, item.number("radius", 0.0, PORTAL_RADIUS_LIMIT), item.bool("live"))
  }

  /**
   * The data of an origin after a write. Throws [Refused] when the result breaks a limit, so a page never stores
   * more than `DATA_LIMITS.write` of protocol.ts.
   */
  fun applyWrite(current: JSONObject?, request: Request.SetData, origins: Int): JSONObject {
    if (current == null && origins >= ORIGINS_LIMIT) throw Refused(request.id, "More than $ORIGINS_LIMIT sites store data")
    val next = if (current == null) JSONObject() else JSONObject(current.toString())
    if (request.value == null) next.remove(request.key) else next.put(request.key, request.value)
    if (next.length() > KEYS_LIMIT) throw Refused(request.id, "More than $KEYS_LIMIT keys")
    if (next.toString().length > DATA_WRITE_LIMIT) throw Refused(request.id, "The stored data would be larger than $DATA_WRITE_LIMIT characters")
    return next
  }

  /** Keys whose value differs between two data objects of an origin, with the new value or [JSONObject.NULL]. */
  fun changedKeys(before: JSONObject?, after: JSONObject?): Map<String, Any> {
    val keys = (before?.keys()?.asSequence().orEmpty() + after?.keys()?.asSequence().orEmpty()).toSet()
    return keys
      .filter { text(before?.opt(it)) != text(after?.opt(it)) }
      .associateWith { after?.opt(it) ?: JSONObject.NULL }
  }

  /** The JSON text of a value, for comparing. */
  private fun text(value: Any?): String = if (value == null) "" else JSONArray().put(value).toString()

  fun success(id: Int, value: Any): JSONObject = JSONObject().put("type", "reply").put("id", id).put("ok", true).put("value", value)

  fun failure(id: Int, error: String): JSONObject = JSONObject().put("type", "reply").put("id", id).put("ok", false).put("error", error)

  /**
   * The reply to [request]: the value of [handle], or a failure. A [Refused] request fails with its reason. Any other
   * RuntimeException fails too, after [onError] logs it. One bad request never kills the process: Android starts the
   * Home app again at once, its pages send the same request again, and the screen flashes black in a loop (Florb 3.1
   * to 3.4, `Invalid lookup id`). Any other Exception too: Kotlin has no checked exceptions, so a [JSONException] or an
   * IOException reaches here like a RuntimeException. An Error (out of memory, stack overflow) still crashes.
   */
  fun answer(request: Request, handle: () -> Any, onError: (Exception) -> Unit): JSONObject =
    try {
      success(request.id, handle())
    } catch (error: Refused) {
      failure(request.id, error.message ?: "Refused")
    } catch (error: Exception) {
      onError(error)
      failure(request.id, "Florb could not answer ${request::class.simpleName}: ${error.javaClass.simpleName}: ${error.message}")
    }

  fun event(type: String): JSONObject = JSONObject().put("type", type)
}
