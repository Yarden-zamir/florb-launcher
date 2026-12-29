package com.yardenzamir.florb.apps

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.content.pm.LauncherActivityInfo
import android.content.pm.LauncherApps
import android.content.pm.LauncherUserInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.PatternMatcher
import android.os.Process
import android.os.SystemClock
import android.os.UserHandle
import android.os.UserManager
import android.util.Log
import androidx.annotation.RequiresApi
import androidx.core.content.ContextCompat
import com.yardenzamir.florb.Guard
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/**
 * The apps of the phone, for every profile of the person. [LauncherApps] and its callback are the only source: this
 * object reads the list and tells its listeners, then draws the icons that changed and tells them again. The list never
 * waits for an icon: until the new one is there, the app shows its last one. Reading and drawing have a thread each.
 *
 * This package has no React Native: FlorbModule.kt is the adapter for JavaScript.
 */
class AppPlatform private constructor(private val context: Context) {
  private val launcherApps = context.getSystemService(LauncherApps::class.java)
  private val users = context.getSystemService(UserManager::class.java)
  private val packages = context.packageManager
  private val worker = Handler(HandlerThread("florb-apps").apply { start() }.looper)
  private val painter = Handler(HandlerThread("florb-icons", Process.THREAD_PRIORITY_BACKGROUND).apply { start() }.looper)
  private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
  private val icons = AppIcons(context)
  private val names = AppNames(prefs.getString(NAMES, null)) { prefs.edit().putString(NAMES, it).apply() }
  private val uninstalls = Uninstalls(Phone())

  /** Why there is no list, or null. */
  private var problem: Exception? = null
  private var waiting: List<(Result<List<App>>) -> Unit> = emptyList()

  /** The list as it is now, or null before the first load. Any thread. */
  @Volatile var apps: List<App>? = null
    private set

  @Volatile private var byKey: Map<String, App> = emptyMap()

  /** The profiles that the list was read from. */
  @Volatile var profiles: List<Profile> = emptyList()
    private set

  private val listeners = ArrayList<() -> Unit>()

  /**
   * Calls [listener] on the worker thread after the list or a profile changed, after an uninstall, and once now when the
   * first list is there already.
   */
  fun listen(listener: () -> Unit) {
    worker.post {
      listeners.add(listener)
      if (apps != null) Guard.run("app list", listener)
    }
  }

  /** The app with this key, or null when it is not in the list. */
  fun app(key: String): App? = byKey[key]

  /** The file of the app's icon, else of an earlier icon of it, or null while there is none ([AppIcons.fileOf]). */
  fun iconFile(app: App): File? = icons.fileOf(app)

  /** The PNG of an app of the unlocked private space, by [App.iconFile]. */
  fun privateIcon(name: String): ByteArray? = icons.privateIcon(name)

  // --- Loading ----------------------------------------------------------------------------------------------------

  private fun start(before: Collection<String>) {
    uninstalls.had((prefs.getStringSet(KNOWN, null) ?: before).map(AppKey::parse))
    launcherApps.registerCallback(callback, worker)
    ContextCompat.registerReceiver(context, changes, IntentFilter().apply { CHANGES.forEach(::addAction) }, null, worker, ContextCompat.RECEIVER_NOT_EXPORTED)
    ContextCompat.registerReceiver(context, changes, iconShapeChanged(), null, worker, ContextCompat.RECEIVER_NOT_EXPORTED)
    worker.post(load)
  }

  /** Answers the list, after the first load when it is not there yet. Calls [answer] on the worker thread. */
  fun read(answer: (Result<List<App>>) -> Unit) {
    worker.post {
      val list = apps
      val error = problem
      when {
        list != null -> answer(Result.success(list))
        error != null -> {
          // The next question tries again.
          answer(Result.failure(error))
          refresh()
        }
        else -> waiting = waiting + answer
      }
    }
  }

  /** Reads the list again soon. One read serves all changes that come together, such as an update of many apps. */
  private fun refresh() {
    worker.removeCallbacks(load)
    worker.postDelayed(load, TOGETHER_MS)
  }

  private var home = false

  /**
   * The launcher came to the front. Android shows the private space only to the Home app and tells nobody when the person
   * picks another one, so the list is read again after such a change.
   */
  fun shown() {
    worker.post {
      val held = HomeRole.held(context)
      if (held != home && apps != null) refresh()
      home = held
    }
  }

  /** An uninstall reaches the listener also when the list stays the same: the app had no launcher screen. */
  private var tellAlways = false

  private val load = Runnable {
    try {
      val (seen, next, toDraw) = readApps()
      val changed = next != apps || seen != profiles
      problem = null
      apps = next
      profiles = seen
      byKey = next.associateBy { it.key.toString() }
      icons.show(next)
      if (uninstalls.had(AppCatalog.storable(next).map { it.key })) {
        prefs.edit().putStringSet(KNOWN, uninstalls.known().map { it.toString() }.toSet()).apply()
      }
      waiting.forEach { answer -> Guard.run("app list") { answer(Result.success(next)) } }
      waiting = emptyList()
      if (changed || tellAlways) tell()
      tellAlways = false
      painter.removeCallbacksAndMessages(null)
      painter.post(Guard.runnable("app icons") { draw(next, toDraw) })
    } catch (error: Exception) {
      // The last list stays: a failed read never looks like uninstalled apps.
      problem = error
      waiting.forEach { answer -> Guard.run("app list") { answer(Result.failure(error)) } }
      waiting = emptyList()
      Guard.run("app list") { throw error }
    }
  }

  private fun tell() = listeners.forEach { Guard.run("app list", it) }

  /** Draws the icons of [list] that are not there yet, until a newer list comes. Tells the listeners now and then. */
  private fun draw(list: List<App>, activities: List<Pair<App, LauncherActivityInfo>>) {
    val start = SystemClock.elapsedRealtime()
    var told = start
    var drawn = 0
    var untold = false
    for ((app, activity) in activities) {
      if (apps !== list) break
      if (!icons.draw(app, activity)) continue
      drawn += 1
      untold = true
      val now = SystemClock.elapsedRealtime()
      if (now - told >= TELL_MS) {
        worker.post(::tell)
        told = now
        untold = false
      }
    }
    if (untold) worker.post(::tell)
    if (apps === list) icons.sweep(list, SystemClock.elapsedRealtime())
    if (drawn > 0) Log.i(TAG, "Drew $drawn icons in ${SystemClock.elapsedRealtime() - start} ms")
  }

  private class Read(val profiles: List<Profile>, val apps: List<App>, val activities: List<Pair<App, LauncherActivityInfo>>) {
    operator fun component1() = profiles

    operator fun component2() = apps

    operator fun component3() = activities
  }

  private fun readApps(): Read {
    val start = SystemClock.elapsedRealtime()
    val handles = handles()
    val listed = handles.map { (serial, user) -> list(profile(serial, user), user) }
    val profiles = listed.map { it.first }
    val own = packages.getInstalledPackages(0).associateBy { it.packageName }
    val language = context.resources.configuration.locales.toLanguageTags()
    val queried = SystemClock.elapsedRealtime()
    val screens = HashMap<Pair<Long, String>, List<LauncherActivityInfo>>()
    val facts =
      listed.flatMap { (profile, activities) ->
        activities.map { activity ->
          val info = activity.applicationInfo
          val packageName = activity.componentName.packageName
          val className = activity.componentName.className
          val stamp = icons.stamp(activity)
          val times = own[packageName].takeIf { profile.kind == Profile.Kind.OWN }
          val installed = times?.firstInstallTime ?: activity.firstInstallTime
          screens.merge(profile.serial to packageName, listOf(activity)) { a, b -> a + b }
          Screen(
            profile = profile.serial,
            packageName = packageName,
            className = className,
            label = names.get(names.key(language, stamp, className), keep = !profile.kind.private) { activity.label?.toString().orEmpty() },
            stamp = stamp,
            suspended = info.flags and ApplicationInfo.FLAG_SUSPENDED != 0,
            installed = installed,
            updated = times?.lastUpdateTime ?: installed,
            category = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) info.category else ApplicationInfo.CATEGORY_UNDEFINED,
          )
        }
      }
    names.done()
    val list = AppCatalog.build(context.packageName, profiles, facts, apps.orEmpty(), icons.style())
    // Florb itself is in every good answer.
    check(facts.any { it.profile == AppKey.OWN && it.packageName == context.packageName }) { "Android gave a broken app list" }
    val named = SystemClock.elapsedRealtime()
    Log.i(TAG, "Read ${list.size} apps in ${named - start} ms: ${queried - start} ms for Android's lists, ${named - queried} ms for names")
    return Read(profiles, list, list.mapNotNull { app -> screens[app.key.profile to app.key.packageName]?.firstOrNull { matches(it, app.key) }?.let { app to it } })
  }

  /**
   * The screens of one profile. When Android refuses the question for another profile, that profile counts as locked, so
   * it keeps its last apps ([AppCatalog.build]) and Florb's own apps still show.
   */
  private fun list(profile: Profile, user: UserHandle): Pair<Profile, List<LauncherActivityInfo>> =
    try {
      profile to if (profile.concealed) emptyList() else launcherApps.getActivityList(null, user)
    } catch (error: RuntimeException) {
      if (profile.kind == Profile.Kind.OWN) throw error
      Log.w(TAG, "Android refused the apps of profile ${profile.serial}", error)
      profile.copy(unlocked = false) to emptyList()
    }

  /** The main screen of an app is the first one in Android's order ([AppCatalog.keys]). */
  private fun matches(activity: LauncherActivityInfo, key: AppKey): Boolean =
    activity.componentName.className != AppCatalog.NO_SCREEN && (key.screen == null || AppKey.screenOf(activity.componentName.className) == key.screen)

  // --- Profiles ---------------------------------------------------------------------------------------------------

  /** The profiles by the serial number of [AppKey]: Florb's own is [AppKey.OWN] on every phone. */
  private fun handles(): Map<Long, UserHandle> {
    val all = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) launcherApps.profiles else users.userProfiles
    return all.sortedBy { it != OWN_USER }.associateBy(::serial)
  }

  private fun serial(user: UserHandle): Long = if (user == OWN_USER) AppKey.OWN else users.getSerialNumberForUser(user)

  private fun user(serial: Long): UserHandle? = if (serial == AppKey.OWN) OWN_USER else handles()[serial]

  private fun profile(serial: Long, user: UserHandle): Profile =
    if (serial == AppKey.OWN) Profile(serial, Profile.Kind.OWN, quiet = false, unlocked = true)
    else
      try {
        Profile(serial, kind(user), users.isQuietModeEnabled(user), users.isUserUnlocked(user), hiddenWhenLocked(user))
      } catch (error: SecurityException) {
        Log.w(TAG, "Android refused the state of profile $serial", error)
        Profile(serial, Profile.Kind.UNKNOWN, quiet = false, unlocked = false)
      }

  private fun kind(user: UserHandle): Profile.Kind {
    // Before Android 15 there is no private space, and no call that tells the others apart.
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) return Profile.Kind.OTHER
    // A user never becomes another kind.
    return kinds.getOrPut(serial(user)) { askKind(user) ?: return Profile.Kind.UNKNOWN }
  }

  private val kinds = ConcurrentHashMap<Long, Profile.Kind>()

  @RequiresApi(Build.VERSION_CODES.VANILLA_ICE_CREAM)
  private fun askKind(user: UserHandle): Profile.Kind? =
    when (launcherApps.getLauncherUserInfo(user)?.userType) {
      UserManager.USER_TYPE_PROFILE_MANAGED -> Profile.Kind.WORK
      UserManager.USER_TYPE_PROFILE_CLONE -> Profile.Kind.CLONE
      UserManager.USER_TYPE_PROFILE_PRIVATE -> Profile.Kind.PRIVATE
      null -> null
      else -> Profile.Kind.OTHER
    }

  /** The switch "Hide private space when locked". Android tells it from version 16 on. */
  private fun hiddenWhenLocked(user: UserHandle): Boolean =
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA && launcherApps.getLauncherUserInfo(user)?.userConfig?.getBoolean(LauncherUserInfo.PRIVATE_SPACE_ENTRYPOINT_HIDDEN) == true

  /** The private space that this process saw, also while it is locked. */
  val privateProfiles: Set<Long>
    get() = kinds.filterValues { it.private }.keys

  /** True for a user whose apps and notifications Florb must not keep or show outside the app list and search. */
  fun isPrivate(user: UserHandle): Boolean = user != OWN_USER && kind(user).private

  /**
   * Pauses the profile [serial] (work apps stop, the private space locks), or turns it on again. Android allows it only
   * for the Home app in front. Answers false when Android first asks the person for the screen lock; the change itself
   * reaches the listeners. Throws a [RuntimeException] when Android refuses.
   */
  fun pause(serial: Long, paused: Boolean): Boolean {
    val profile = profiles.firstOrNull { it.serial == serial && it.offered } ?: throw IllegalArgumentException("There is no such profile")
    check(Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) { "It needs Android 9" }
    return users.requestQuietModeEnabled(paused, checkNotNull(user(profile.serial)))
  }

  /** The key of the app [packageName] of [user], for a notification or a shortcut of that profile. */
  fun keyOf(packageName: String, user: UserHandle): String = AppKey(packageName, serial(user)).toString()

  /** Where a key leads now. */
  class Target(val activity: LauncherActivityInfo, val user: UserHandle)

  /** The launcher screen of [key], or null when the phone does not have it now. */
  fun target(key: AppKey): Target? {
    val user = user(key.profile) ?: return null
    val activity = launcherApps.getActivityList(key.packageName, user).firstOrNull { matches(it, key) } ?: return null
    return Target(activity, user)
  }

  /** The profile of [key], or null when the phone does not have it now. */
  fun userOf(key: AppKey): UserHandle? = user(key.profile)

  /** The launcher screens of Florb's own profile with their keys, for icon packs. */
  fun ownScreens(): List<Pair<String, LauncherActivityInfo>> {
    val list = launcherApps.getActivityList(null, OWN_USER).filter { it.componentName.className != AppCatalog.NO_SCREEN }
    return AppCatalog.keys(AppKey.OWN, list.map { it.componentName.packageName to it.componentName.className }).zip(list).mapNotNull { (key, activity) -> key?.let { it.toString() to activity } }
  }

  // --- Changes ----------------------------------------------------------------------------------------------------

  private val callback =
    object : LauncherApps.Callback() {
      private fun key(packageName: String, user: UserHandle) = AppKey(packageName, serial(user))

      private fun changed(names: Array<out String>, user: UserHandle, note: (AppKey) -> Unit = {}) =
        Guard.run("app change") {
          names.forEach { note(key(it, user)) }
          refresh()
        }

      override fun onPackageRemoved(packageName: String, user: UserHandle) =
        changed(arrayOf(packageName), user) {
          uninstalls.removed(it)
          tellAlways = true
        }

      override fun onPackageAdded(packageName: String, user: UserHandle) = changed(arrayOf(packageName), user, uninstalls::present)

      override fun onPackageChanged(packageName: String, user: UserHandle) = changed(arrayOf(packageName), user, uninstalls::present)

      override fun onPackagesAvailable(packageNames: Array<out String>, user: UserHandle, replacing: Boolean) = changed(packageNames, user, uninstalls::present)

      override fun onPackagesUnavailable(packageNames: Array<out String>, user: UserHandle, replacing: Boolean) = changed(packageNames, user, uninstalls::unavailable)

      override fun onPackagesSuspended(packageNames: Array<out String>, user: UserHandle) = changed(packageNames, user)

      override fun onPackagesUnsuspended(packageNames: Array<out String>, user: UserHandle) = changed(packageNames, user)

      override fun onUserConfigChanged(info: LauncherUserInfo) = refresh()
    }

  private val changes =
    object : BroadcastReceiver() {
      override fun onReceive(context: Context, intent: Intent) = refresh()
    }

  // --- Uninstalled apps -------------------------------------------------------------------------------------------

  /** The keys of [keys] whose app the person uninstalled ([Uninstalls]). Calls [answer] on the worker thread. */
  fun uninstalled(keys: List<String>, answer: (Result<List<String>>) -> Unit) {
    fun finish(gone: Set<AppKey>) = answer(Result.success(keys.filter { AppKey.parse(it) in gone }))
    worker.post {
      try {
        val absent = uninstalls.absent(keys.map(AppKey::parse))
        val (sure, unsure) = absent.partition(uninstalls::confirmed)
        if (unsure.isEmpty()) return@post finish(sure.toSet())
        worker.postDelayed(
          {
            try {
              finish(uninstalls.absent(absent))
            } catch (error: Exception) {
              answer(Result.failure(error))
            }
          },
          Uninstalls.CONFIRM_MS,
        )
      } catch (error: Exception) {
        answer(Result.failure(error))
      }
    }
  }

  private inner class Phone : Uninstalls.Phone {
    override val self = AppKey(context.packageName)

    override fun ready(profile: Long): Boolean {
      val user = user(profile) ?: return false
      return profile(profile, user).ready
    }

    override fun presence(app: AppKey): Uninstalls.Presence {
      val user = user(app.profile) ?: return Uninstalls.Presence.UNKNOWN
      // Android lists an archived app too.
      if (launcherApps.getActivityList(app.packageName, user).isNotEmpty() || installing(app.packageName)) return Uninstalls.Presence.PRESENT
      val info =
        try {
          if (app.profile == AppKey.OWN) ownInfo(app.packageName)
          else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) launcherApps.getApplicationInfo(app.packageName, FLAGS, user)
          else return Uninstalls.Presence.UNKNOWN
        } catch (_: PackageManager.NameNotFoundException) {
          return Uninstalls.Presence.ABSENT
        }
      // FLAGS also finds an app on storage that is out, and the data that an uninstall kept.
      val archived = Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM && info.isArchived
      val has = archived || info.flags and (ApplicationInfo.FLAG_INSTALLED or ApplicationInfo.FLAG_EXTERNAL_STORAGE) != 0
      return if (has) Uninstalls.Presence.PRESENT else Uninstalls.Presence.ABSENT
    }

    private fun ownInfo(name: String): ApplicationInfo =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
        packages.getApplicationInfo(name, PackageManager.ApplicationInfoFlags.of(FLAGS.toLong() or PackageManager.MATCH_ARCHIVED_PACKAGES))
      } else {
        packages.getApplicationInfo(name, FLAGS)
      }

    private fun installing(name: String): Boolean = packages.packageInstaller.allSessions.any { it.appPackageName == name && it.isActive }
  }

  companion object {
    private const val TAG = "FlorbApps"
    private const val PREFS = "florb-apps"
    private const val KNOWN = "known"
    private const val NAMES = "names"
    private const val TOGETHER_MS = 150L
    /** Between two messages about new icons: each one sends the whole list to the pages. */
    private const val TELL_MS = 1000L
    private const val FLAGS =
      PackageManager.MATCH_DISABLED_COMPONENTS or PackageManager.MATCH_DISABLED_UNTIL_USED_COMPONENTS or PackageManager.MATCH_UNINSTALLED_PACKAGES
    private val OWN_USER: UserHandle = android.os.Process.myUserHandle()

    /**
     * The person picked another icon shape: Android changes the look of its own package. The action has no public name;
     * Android's launcher listens to it too.
     */
    private fun iconShapeChanged() =
      IntentFilter("android.intent.action.OVERLAY_CHANGED").apply {
        addDataScheme("package")
        addDataSchemeSpecificPart("android", PatternMatcher.PATTERN_LITERAL)
      }

    /** What [LauncherApps.Callback] does not tell: profiles that come, go, pause or lock, and another language. */
    private val CHANGES =
      listOf(
        Intent.ACTION_LOCALE_CHANGED,
        Intent.ACTION_MANAGED_PROFILE_ADDED,
        Intent.ACTION_MANAGED_PROFILE_REMOVED,
        Intent.ACTION_MANAGED_PROFILE_AVAILABLE,
        Intent.ACTION_MANAGED_PROFILE_UNAVAILABLE,
        Intent.ACTION_MANAGED_PROFILE_UNLOCKED,
        // Constants of Android 12 and 15 that the compiler copies in.
        Intent.ACTION_PROFILE_ACCESSIBLE,
        Intent.ACTION_PROFILE_INACCESSIBLE,
        Intent.ACTION_PROFILE_ADDED,
        Intent.ACTION_PROFILE_REMOVED,
        Intent.ACTION_PROFILE_AVAILABLE,
        Intent.ACTION_PROFILE_UNAVAILABLE,
      )

    @Volatile private var instance: AppPlatform? = null

    /**
     * The one platform of the process; the first call starts it. [before]: the keys of the app list that Florb stored
     * before, so an uninstall is also seen by the first version that keeps [KNOWN].
     */
    fun get(context: Context, before: Collection<String> = emptyList()): AppPlatform =
      instance ?: synchronized(this) { instance ?: AppPlatform(context.applicationContext).also { it.start(before); instance = it } }
  }
}
