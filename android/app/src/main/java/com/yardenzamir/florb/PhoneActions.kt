package com.yardenzamir.florb

import android.Manifest
import android.app.Activity
import android.app.role.RoleManager
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.LauncherApps
import android.content.pm.PackageManager
import android.content.pm.ShortcutInfo
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Process
import android.provider.ContactsContract
import android.provider.Settings
import android.util.Log
import com.yardenzamir.florb.BridgeMessages.Permission
import com.yardenzamir.florb.BridgeMessages.Refused
import com.yardenzamir.florb.BridgeMessages.Request
import org.json.JSONArray
import org.json.JSONObject

/** Florb's own settings. They work without any launcher page. */
fun openFlorbSettings(context: Context) = context.startActivity(Intent(context, SettingsActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

/** Android's choice of the Home app: the way to another launcher. */
fun openHomeSettings(context: Context) = context.startActivity(Intent(Settings.ACTION_HOME_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

/** What the launcher pages open and read on the phone: apps, shortcuts, search actions, Android's settings and permissions. */
class PhoneActions(private val activity: Activity, private val searchPolicy: () -> SearchPolicy.Settings) {
  private val packages = activity.packageManager
  private val apps = activity.getSystemService(Context.LAUNCHER_APPS_SERVICE) as LauncherApps
  private val me = Process.myUserHandle()
  val contacts by lazy { ContactSearch(activity) }

  fun start(intent: Intent) {
    try {
      activity.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (error: ActivityNotFoundException) {
      throw Refused(null, "Nothing on this phone opens that: ${error.message}")
    }
  }

  fun startSettings(action: String, packageName: String? = null) = start(Intent(action, packageName?.let { Uri.parse("package:$it") }))

  // --- Apps and shortcuts -----------------------------------------------------------------------------------------

  /** Opens the app's main activity. [bounds]: its icon on the screen, which the app grows out of. */
  fun launch(request: Request.Launch, bounds: Rect?) {
    val screen = mainScreen(request.packageName) ?: throw Refused(request.id, "${request.packageName} has no screen to open")
    try {
      apps.startMainActivity(screen, me, bounds, null)
    } catch (error: RuntimeException) {
      throw Refused(request.id, "${request.packageName} did not open: ${error.message}")
    }
  }

  private fun mainScreen(packageName: String): ComponentName? = apps.getActivityList(packageName, me).firstOrNull()?.componentName

  /** The shortcuts of [packageName], or of every app. None unless Florb is the default Home app, or while the user is locked. */
  private fun shortcutsOf(packageName: String?): List<ShortcutInfo> {
    val query = LauncherApps.ShortcutQuery().setPackage(packageName).setQueryFlags(ALL_SHORTCUTS)
    return ifShortcutHost { apps.getShortcuts(query, me) }.orEmpty()
  }

  /** [read], or null when Android does not let Florb use the shortcuts of other apps now. */
  private fun <T> ifShortcutHost(read: () -> T?): T? =
    try {
      if (apps.hasShortcutHostPermission()) read() else null
    } catch (_: SecurityException) {
      null
    } catch (_: IllegalStateException) {
      // The user is locked.
      null
    }

  private fun json(shortcut: ShortcutInfo) = JSONObject().put("id", shortcut.id).put("label", (shortcut.shortLabel ?: shortcut.longLabel ?: shortcut.id).toString())

  /** `[{id, label}]` for the long-press menu. */
  fun shortcuts(packageName: String) = JSONArray(shortcutsOf(packageName).sortedBy { it.rank }.map(::json))

  /** The shortcuts of every installed app, `[{packageName, id, label, person?, contactKey?}]`, at most [SHORTCUTS_SHOWN]. */
  fun allShortcuts(): JSONArray {
    val installed = LauncherAppList.packages
    val contactsAllowed = granted(Permission.CONTACTS)
    return JSONArray(
      shortcutsOf(null).filter { it.`package` in installed && it.isEnabled }.sortedWith(compareBy({ it.`package` }, { it.rank })).take(SHORTCUTS_SHOWN).map { shortcut ->
        json(shortcut).put("packageName", shortcut.`package`).also { json ->
          if (shortcut.categories?.contains(CONVERSATION_CATEGORY) == true) json.put("person", true)
          // Only a contact that the address book has: Add to Home then gives a contact tile (README R63).
          if (contactsAllowed) ShortcutStart.contactKey(shortcut.id, contacts::exists, false)?.let { json.put("contactKey", it) }
        }
      }
    )
  }

  /**
   * Starts a shortcut, or what it stands for (README R63, [ShortcutStart]). The reply says what opened and whether
   * Florb is not the default Home app, so the page can say why the shortcut itself did not start.
   */
  fun startShortcut(request: Request.StartShortcut): JSONObject {
    val app = request.packageName
    val host = ifShortcutHost { true } == true
    // Google Contacts and other contacts apps show a contact card.
    val card = Intent(Intent.ACTION_VIEW).setDataAndType(ContactSearch.lookupUri("x"), ContactsContract.Contacts.CONTENT_ITEM_TYPE).setPackage(app)
    val opensContacts = packages.resolveActivity(card, 0) != null
    val contact = ShortcutStart.contactKey(request.shortcutId, if (granted(Permission.CONTACTS)) contacts::exists else null, opensContacts)
    for (way in ShortcutStart.ways(ShortcutStart.Facts(app, host, contact, opensContacts))) {
      try {
        when (way) {
          ShortcutStart.Way.Shortcut -> apps.startShortcut(app, request.shortcutId, null, null, me)
          is ShortcutStart.Way.Contact -> activity.startActivity(contacts.card(way.lookupKey).setPackage(way.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
          ShortcutStart.Way.App -> apps.startMainActivity(mainScreen(app) ?: continue, me, null, null)
        }
        return JSONObject().put("opened", ShortcutStart.name(way)).put("notHome", !host && !isDefaultHome())
      } catch (error: RuntimeException) {
        // ActivityNotFoundException, SecurityException, IllegalStateException: the next way.
        Log.w(TAG, "Shortcut ${request.shortcutId} of $app: ${ShortcutStart.name(way)} did not open", error)
      }
    }
    throw Refused(request.id, "Android did not open the shortcut or its app.")
  }

  private fun isDefaultHome(): Boolean =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) activity.getSystemService(RoleManager::class.java).isRoleHeld(RoleManager.ROLE_HOME)
    else packages.resolveActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName == activity.packageName

  // --- Search actions ---------------------------------------------------------------------------------------------

  /**
   * Starts a search intent of [kind] in the app that the search settings pick (README R64): the person's default, else
   * Android's default, never a hidden or blocked app. An intent for one app ([Intent.getPackage]) only checks that app.
   */
  fun startFor(kind: SearchPolicy.Kind, intent: Intent) {
    val handlers = searchPolicy().handlers
    val explicit = intent.`package`
    if (explicit != null) {
      if (!handlers.allows(kind, explicit)) throw Refused(null, "${appName(explicit)} is blocked for ${kind.json} in Search settings.")
      start(intent)
      return
    }
    val matches = packages.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)
    val candidates = matches.map { it.activityInfo.packageName }
    val resolved = packages.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName
    when (val choice = SearchPolicy.choose(kind, candidates, resolved?.takeIf { it in candidates }, handlers)) {
      is SearchPolicy.Choice.App -> start(intent.setPackage(choice.packageName))
      SearchPolicy.Choice.AndroidDefault -> start(intent)
      is SearchPolicy.Choice.Chooser -> {
        val excluded = matches.filter { it.activityInfo.packageName !in choice.allowed }.map { ComponentName(it.activityInfo.packageName, it.activityInfo.name) }
        start(Intent.createChooser(intent, null).putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, excluded.toTypedArray()))
      }
      SearchPolicy.Choice.Nobody -> throw Refused(null, "Search settings block every app that can do this.")
    }
  }

  fun quickAction(request: Request.QuickAction) {
    val handlers = searchPolicy().handlers
    val kind = SearchPolicy.kindOf(request.action)
    // A default or a block for directions goes through the maps intent that every maps app takes.
    val generic = request.action == SearchRules.QuickAction.NAVIGATE && (handlers.defaults[kind] != null || !handlers.allows(kind, SearchIntents.MAPS_PACKAGE))
    startFor(kind, if (generic) SearchIntents.maps(request.value) else SearchIntents.quick(request.action, request.value, LauncherAppList.packages))
  }

  /** The installed apps that can do each kind of search action, for Search settings (`SearchHandlerApps` of protocol.ts). */
  fun searchHandlers(): JSONObject {
    val samples =
      mapOf(
        SearchPolicy.Kind.CALL to SearchIntents.dial("0"),
        SearchPolicy.Kind.MESSAGE to SearchIntents.message("0"),
        SearchPolicy.Kind.EMAIL to SearchIntents.email("a@example.com"),
        SearchPolicy.Kind.NAVIGATE to SearchIntents.maps("x"),
        SearchPolicy.Kind.LINK to SearchIntents.browse("https://example.com"),
        SearchPolicy.Kind.WEB to SearchIntents.browse("https://example.com"),
      )
    val installed = LauncherAppList.packages
    return JSONObject().also { json ->
      for ((kind, intent) in samples) {
        json.put(kind.json, JSONArray(packages.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY).map { it.activityInfo.packageName }.distinct().filter { it in installed }))
      }
    }
  }

  private fun appName(packageName: String): String =
    try {
      packages.getApplicationLabel(packages.getApplicationInfo(packageName, 0)).toString()
    } catch (_: PackageManager.NameNotFoundException) {
      packageName
    }

  // --- Android's permissions and access screens -------------------------------------------------------------------

  /** The Android permissions of [permission]; the first one decides whether it is granted. */
  private fun androidPermissions(permission: Permission): Array<String> =
    when (permission) {
      Permission.CONTACTS -> arrayOf(Manifest.permission.READ_CONTACTS)
      Permission.CALENDAR -> arrayOf(Manifest.permission.READ_CALENDAR)
      Permission.LOCATION -> arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION)
      // Android 12 and later grant fine location only with coarse location in the same request.
      Permission.WIFI -> arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
      Permission.BLUETOOTH -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) arrayOf(Manifest.permission.BLUETOOTH_CONNECT) else emptyArray()
    }

  fun granted(permission: Permission): Boolean =
    androidPermissions(permission).firstOrNull()?.let { activity.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED } ?: true

  /** `SearchAccess` of protocol.ts: the permissions of search and At a Glance. Focus rules have their own (`FocusState.missing`). */
  fun access(): JSONObject = JSONObject().also { json -> listOf(Permission.CONTACTS, Permission.CALENDAR, Permission.LOCATION).forEach { json.put(it.json, granted(it)) } }

  /**
   * Android's permission dialog. After a second refusal Android shows no dialog any more: then Florb's app settings
   * open, where the person can allow it.
   */
  fun requestPermission(permission: Permission) {
    val names = androidPermissions(permission)
    val prefs = activity.getSharedPreferences(PERMISSION_PREFS, Context.MODE_PRIVATE)
    val asked = "${permission.json}Asked"
    if (prefs.getBoolean(asked, false) && !activity.shouldShowRequestPermissionRationale(names.first())) {
      startSettings(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, activity.packageName)
      return
    }
    prefs.edit().putBoolean(asked, true).apply()
    activity.requestPermissions(names, PERMISSION_REQUEST)
  }

  /** Florb's own switch in Usage access where Android offers it (Android 10 and later), else the list of apps. */
  fun openUsageAccess() = startOr(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS, Uri.parse("package:${activity.packageName}")), Settings.ACTION_USAGE_ACCESS_SETTINGS)

  /** Florb's own switch in Notification access where Android offers it (Android 11 and later), else the list. */
  fun openNotificationAccess() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return startSettings(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
    val own = Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS).putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, Notifications.component(activity).flattenToString())
    startOr(own, Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
  }

  private fun startOr(intent: Intent, otherAction: String) {
    try {
      activity.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: ActivityNotFoundException) {
      startSettings(otherAction)
    }
  }

  companion object {
    private const val TAG = "Florb"
    const val PERMISSION_REQUEST = 41
    /** The key `<permission>Asked` is true after the first dialog. */
    private const val PERMISSION_PREFS = "florb-permissions"
    private const val SHORTCUTS_SHOWN = 500
    private const val ALL_SHORTCUTS =
      LauncherApps.ShortcutQuery.FLAG_MATCH_DYNAMIC or LauncherApps.ShortcutQuery.FLAG_MATCH_MANIFEST or LauncherApps.ShortcutQuery.FLAG_MATCH_PINNED
    /** `ShortcutInfo.SHORTCUT_CATEGORY_CONVERSATION` (Android 11): a shortcut to a person's chat. */
    private const val CONVERSATION_CATEGORY = "android.shortcut.conversation"
  }
}
