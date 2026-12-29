package com.yardenzamir.florb

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.HapticFeedbackConstants
import com.yardenzamir.florb.BridgeMessages.Permission
import com.yardenzamir.florb.BridgeMessages.Refused
import com.yardenzamir.florb.BridgeMessages.Request
import com.yardenzamir.florb.apps.AppPlatform
import com.yardenzamir.florb.apps.HomeRole
import java.io.IOException
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** Answers the requests of the launcher panes ([LauncherHost.handle]): what each one may do, and who does it. */
class LauncherRequests(private val launcher: MainActivity, private val phone: PhoneActions) {
  /** Search providers ([Request.SearchProvider]): their names and icons by pane id, until the page says hello again. */
  private val providers = mutableMapOf<String, Request.SearchProvider>()
  /** Open searches ([Request.AskProviders]): the pane that asked, by query id. Only the newest [OPEN_SEARCHES] stay. */
  private val searches =
    object : LinkedHashMap<Int, String>() {
      override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Int, String>?): Boolean = size > OPEN_SEARCHES
    }
  private var nextQueryId = 1

  /** The page of [paneId] starts again or goes. */
  fun forget(paneId: String) {
    providers.remove(paneId)
  }

  fun handle(pane: Pane, request: Request): Any {
    fun stored(packageName: String): String {
      if (packageName !in LauncherAppList.packages) throw Refused(request.id, "$packageName is not an installed app")
      return packageName
    }
    // An app of the private space opens and shows its info, but nothing about it is stored (README R90).
    fun installed(packageName: String): String = if (pane.bundled && ProfileApps.has(packageName)) packageName else stored(packageName)
    fun need(permission: Permission, name: String) {
      if (!phone.granted(permission)) throw Refused(request.id, "$name access is off")
    }
    fun notification(key: String) = Notifications.find(key) ?: throw Refused(request.id, "That notification is gone")
    if (BridgeMessages.bundledOnly(request) && !pane.bundled) throw Refused(request.id, "Only the bundled launcher pages may search contacts, shortcuts and providers")
    // Safe mode (README R80) skips the phone reads of At a Glance: the calendar, the location and the network.
    if (SafeMode.active && BridgeMessages.glanceReads(request)) throw Refused(request.id, "Safe mode: Florb skips the At a Glance data")
    when (request) {
      is Request.Hello -> {
        // A page that loads again registers its search again, and reports its portals again from seq 1.
        forget(pane.id)
        launcher.portalsRestarted(pane.id)
        return launcher.stateFor(pane)
      }
      is Request.Launch -> {
        installed(request.packageName)
        phone.launch(request, request.bounds?.let { launcher.onScreenRect(pane.id, it) }, launcher.bridgedView(pane.id))
      }
      is Request.Shortcuts -> return phone.shortcuts(installed(request.packageName))
      is Request.StartShortcut -> {
        installed(request.packageName)
        return phone.startShortcut(request)
      }
      is Request.OpenHomeSettings -> HomeRole.openSettings(launcher)
      is Request.SearchHandlers -> return phone.searchHandlers()
      is Request.AppInfo -> {
        installed(request.packageName)
        phone.info(request)
      }
      is Request.Uninstall -> {
        installed(request.packageName)
        phone.uninstall(request)
      }
      is Request.ChangeIcon -> phone.start(Intent(launcher, SettingsActivity::class.java).putExtra(SettingsActivity.EXTRA_ICON_FOR, stored(request.packageName)))
      is Request.SetAppHidden -> {
        stored(request.packageName)
        setAppHidden(request)
      }
      is Request.OpenSettings -> openFlorbSettings(launcher)
      is Request.PickWallpaper -> phone.start(Intent.createChooser(Intent(Intent.ACTION_SET_WALLPAPER), null))
      is Request.OpenAccessibilitySettings -> phone.startSettings(Settings.ACTION_ACCESSIBILITY_SETTINGS)
      is Request.OpenUsageAccess -> phone.openUsageAccess()
      is Request.Notifications -> return Notifications.forApp(request.packageName)
      is Request.OpenNotification -> if (!Notifications.open(notification(request.key))) throw Refused(request.id, "That notification has nothing to open")
      is Request.DismissNotification -> {
        val entry = notification(request.key)
        if (!entry.clearable) throw Refused(request.id, "That notification cannot be dismissed")
        if (!Notifications.dismiss(entry)) throw Refused(request.id, "Notification access is off")
      }
      is Request.OpenNotificationAccess -> phone.openNotificationAccess()
      is Request.HoldPager -> launcher.lock(pane.id) { it.hold(pane.id, request.hold) }
      is Request.BackLayer -> launcher.lock(pane.id) { it.layer(pane.id, request.open) }
      is Request.Haptic ->
        launcher.window.decorView.performHapticFeedback(
          when (request.kind) {
            "pick" -> HapticFeedbackConstants.LONG_PRESS
            "drop" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
            else -> HapticFeedbackConstants.CLOCK_TICK
          }
        )
      is Request.ExpandNotifications -> expandNotifications(launcher)
      is Request.LockScreen -> return LockService.lock()
      is Request.SetFocus -> {
        val modes = runCatching { FocusModes.modes(launcher.storedConfig) }.getOrElse { throw Refused(request.id, "The focus modes of the layout do not read") }
        if (request.mode != null && modes.none { it.id == request.mode }) throw Refused(request.id, "The layout has no focus mode ${request.mode}")
        Focus.choose(launcher, request.mode, request.minutes)
      }
      is Request.AllowHiddenApps -> Focus.allowHiddenApps(launcher)
      is Request.FocusAuto -> Focus.auto(launcher)
      is Request.OpenLastApp -> FlorbActionActivity.run(launcher, FlorbAction.LastApp)
      is Request.ShowPane -> {
        if (launcher.config.paneAt(request.x, request.y) == null) throw Refused(request.id, "No pane at ${request.x}, ${request.y}")
        launcher.showPage(request.x, request.y)
      }
      is Request.PauseProfile -> return phone.pause(request)
      is Request.CarryToHome -> return launcher.carries.start(pane, stored(request.packageName))
      is Request.ClaimPress -> launcher.portalHost(pane.id)?.let { launcher.send(it, BridgeMessages.event("portalClaim").put("paneId", pane.id)) }
      is Request.OpenMiniPane -> launcher.openMiniPane(request.id, pane, request.paneId, request.widthDp, request.heightDp, request.anchor)
      is Request.SetData -> writeData(pane, request)
      is Request.ShowKeyboard -> launcher.showKeyboard(pane.id)
      is Request.WebSearch ->
        phone.startFor(SearchPolicy.Kind.WEB, SearchIntents.browse(SearchPolicy.webAddress(launcher.searchPolicy().webTemplate, request.query, Uri::encode)))
      is Request.AllShortcuts -> return phone.allShortcuts()
      is Request.SearchContacts -> {
        need(Permission.CONTACTS, "Contacts")
        return phone.contacts.search(request.query, CONTACTS_SHOWN)
      }
      is Request.OpenContact -> {
        need(Permission.CONTACTS, "Contacts")
        openContact(request)
      }
      is Request.SearchEvents -> {
        need(Permission.CALENDAR, "Calendar")
        return CalendarSearch.search(launcher, request.query, System.currentTimeMillis())
      }
      is Request.OpenEvent -> {
        need(Permission.CALENDAR, "Calendar")
        phone.start(CalendarSearch.intentFor(launcher, request.eventId, request.begin, request.end) ?: throw Refused(request.id, "That event is gone"))
      }
      is Request.QuickAction -> phone.quickAction(request)
      is Request.OpenSystemSettings -> phone.start(SearchIntents.settings(request.page))
      is Request.RequestPermission ->
        if (!phone.granted(request.permission)) {
          launcher.screenOfPane(pane.id)
          phone.requestPermission(request.permission)
        }
      is Request.UpcomingEvents -> {
        need(Permission.CALENDAR, "Calendar")
        return Glance.upcomingEvents(launcher, System.currentTimeMillis())
      }
      is Request.OpenCalendar -> phone.start(Glance.calendarIntent(System.currentTimeMillis()))
      is Request.Weather -> return weather(request)
      is Request.AskProviders -> return askProviders(pane, request)
      is Request.SearchProvider -> providers[pane.id] = request
      is Request.SearchResults -> sendResults(pane, request)
      is Request.OpenProviderItem -> openProviderItem(request)
      is Request.Portals -> launcher.portalReport(pane.id, request)?.let { throw Refused(request.id, it) }
      is Request.PortalSnapshot -> launcher.portalSnapshot(pane.id, request.itemId)
      is Request.AddPane -> {
        addPane(request)
        return true
      }
      is Request.OpenLinkTile -> {
        val address =
          BridgeMessages.linkTileAddress(launcher.config.appData[Pane.LAUNCHER_ORIGIN], pane.id, request.itemId)
            ?: throw Refused(request.id, "This grid has no link tile ${request.itemId}")
        phone.start(Intent(Intent.ACTION_VIEW, Uri.parse(address)).addCategory(Intent.CATEGORY_BROWSABLE))
      }
      is Request.OpenAddSite -> phone.start(SheetActivity.intent(launcher, SheetActivity.Mode.ADD_SITE, request.url))
      is Request.Diagnostic -> Diagnostics.record(Diagnostics.Tag.PAGE, "pane ${pane.id}: ${request.text}")
      is Request.Sheet -> throw Refused(request.id, "Only the Florb sheet sends this request")
    }
    return JSONObject.NULL
  }

  private fun openContact(request: Request.OpenContact) {
    val target = request.target ?: return phone.start(phone.contacts.card(request.key))
    val intent = phone.contacts.intentFor(request.key, target.ref, target.action, LauncherAppList.packages) ?: throw Refused(request.id, "That contact detail is gone")
    val kind = SearchPolicy.kindOf(target.ref.kind, target.action)
    if (kind == null) phone.start(intent) else phone.startFor(kind, intent)
  }

  private fun weather(request: Request.Weather): JSONObject =
    try {
      Glance.weather(launcher, request.city, request.fahrenheit, phone.granted(Permission.LOCATION), System.currentTimeMillis())
    } catch (problem: IllegalStateException) {
      throw Refused(request.id, problem.message ?: "No weather")
    } catch (_: IOException) {
      throw Refused(request.id, "No connection to Open-Meteo")
    } catch (_: JSONException) {
      throw Refused(request.id, "Open-Meteo sent an answer that Florb cannot read")
    }

  // --- Search providers (README R34) --------------------------------------------------------------------------------

  /** Sends the query to every search provider; their answers go to [pane] as `providerResults` events. */
  private fun askProviders(pane: Pane, request: Request.AskProviders): JSONObject {
    val queryId = nextQueryId++
    searches[queryId] = pane.id
    for (paneId in providers.keys) launcher.send(paneId, BridgeMessages.event("searchQuery").put("queryId", queryId).put("query", request.query))
    return JSONObject().put("queryId", queryId)
  }

  private fun sendResults(pane: Pane, request: Request.SearchResults) {
    val provider = providers[pane.id] ?: throw Refused(request.id, "This pane is not a search provider: send searchProvider first")
    val asker = searches[request.queryId] ?: throw Refused(request.id, "That search is over")
    launcher.send(
      asker,
      BridgeMessages.event("providerResults")
        .put("queryId", request.queryId)
        .put("paneId", pane.id)
        .put("name", provider.name)
        // No `icon` when the provider has none: put leaves out a null.
        .put("icon", provider.icon)
        .put("items", JSONArray(request.items.map { it.toJson() })),
    )
  }

  private fun openProviderItem(request: Request.OpenProviderItem) {
    if (request.paneId !in providers) throw Refused(request.id, "That pane is not a search provider")
    if (launcher.config.pane(request.paneId) == null) throw Refused(request.id, "That pane is gone")
    val entry = launcher.config.entry(request.paneId)
    // An off-map provider shows as a mini pane, as large as the screen allows.
    if (entry != null) launcher.showPage(entry.x, entry.y)
    else launcher.openMiniPane(request.id, null, request.paneId, BridgeMessages.MINI_PANE_SIZE.last, BridgeMessages.MINI_PANE_SIZE.last, null)
    launcher.send(request.paneId, BridgeMessages.event("searchOpen").put("itemId", request.itemId))
  }

  // --- Writes of the layout (README R88) ----------------------------------------------------------------------------

  /** Changes the stored layout through [LayoutStore]. Refused when there is none, or the result does not read. */
  private fun changeStored(id: Int, how: LayoutOwner.How = LayoutOwner.How.Layout, accept: (LauncherConfig) -> Unit = {}, change: (JSONObject) -> Unit) {
    when (val outcome = LayoutStore.owner(launcher).edit(how, accept = accept) { root -> change(root).let { true } }) {
      is LayoutOwner.Outcome.Stored -> Unit
      is LayoutOwner.Outcome.Refused -> throw Refused(id, outcome.message)
      else -> throw Refused(id, "The launcher has no layout yet")
    }
  }

  /** Stores one key of the pane's origin. Other panes of the origin get the new value at once. */
  private fun writeData(pane: Pane, request: Request.SetData) {
    changeStored(request.id, LayoutOwner.How.Data(pane.origin, request.key)) { root ->
      val all = root.getJSONObject("appData")
      val before = all.optJSONObject(pane.origin)?.opt(request.key)
      if (ProfileApps.added(before, request.value, AppPlatform.get(launcher).privateProfiles).isNotEmpty()) {
        throw Refused(request.id, "Apps of the private space show only in the app list and search")
      }
      all.put(pane.origin, BridgeMessages.applyWrite(all.optJSONObject(pane.origin), request, all.length()))
    }
    launcher.dataWritten(pane, request.key, request.value ?: JSONObject.NULL)
  }

  /** The app list of JavaScript follows: it sends the apps again with the new `hidden`. */
  private fun setAppHidden(request: Request.SetAppHidden) =
    changeStored(request.id) { root ->
      val settings = root.getJSONObject("settings")
      val list = settings.getJSONArray("hiddenApps")
      val names = (0 until list.length()).map { list.getString(it) }.filter { it != request.packageName }
      settings.put("hiddenApps", JSONArray(if (request.hidden) names + request.packageName else names))
    }

  /**
   * A new off-map pane from the grid (README R68, `addPane`). The phone stores it only when the layout reads with it,
   * the id is new, and it is not a launcher pane: a page never adds a pane that gets the bridge.
   */
  private fun addPane(request: Request.AddPane) {
    val id = request.pane.getString("id")
    if (launcher.storedConfig.pane(id) != null) throw Refused(request.id, "The layout has a pane $id already")
    changeStored(
      request.id,
      accept = { parsed ->
        val added = parsed.offMap.firstOrNull { it.id == id } ?: throw Refused(request.id, "A page adds off-map panes only")
        if (added.launcher) throw Refused(request.id, "A page cannot add a launcher pane")
      },
    ) { root ->
      root.getJSONArray("panes").put(JSONObject(request.pane.toString()))
    }
  }

  companion object {
    private const val OPEN_SEARCHES = 20
    private const val CONTACTS_SHOWN = 8
  }
}
