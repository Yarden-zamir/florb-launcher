package com.yardenzamir.florb.apps

import java.security.MessageDigest

/** A profile of the person: Florb's own, or one that shares its launcher. */
data class Profile(
  val serial: Long,
  val kind: Kind,
  val quiet: Boolean,
  val unlocked: Boolean,
  /** The person chose in Android that a locked private space leaves no trace in the launcher. */
  val hiddenWhenLocked: Boolean = false,
) {
  /** UNKNOWN: Android does not say what it is, so its apps count as private. */
  enum class Kind {
    OWN,
    WORK,
    CLONE,
    PRIVATE,
    OTHER,
    UNKNOWN;

    val private: Boolean
      get() = this == PRIVATE || this == UNKNOWN
  }

  /** Its apps can run, and Android answers questions about them. */
  val ready: Boolean
    get() = !quiet && unlocked

  /** The apps of a locked private space show nowhere. */
  val concealed: Boolean
    get() = kind.private && !ready

  /** The pages may offer to pause or lock it, and back. */
  val offered: Boolean
    get() = kind != Kind.OWN && kind != Kind.UNKNOWN && (ready || !hiddenWhenLocked)
}

/**
 * The kind of each profile by serial number, and the only answer to what is private: the app list, the notifications and
 * the check of page writes all ask here. A profile that Android does not name, or refuses to, is [Profile.Kind.UNKNOWN],
 * which is private, until Android names it. A named profile never becomes another kind.
 */
class ProfileKinds {
  private val kinds = HashMap<Long, Profile.Kind>()

  /** [ask] gives the kind that Android tells now, or null. */
  @Synchronized fun of(serial: Long, ask: () -> Profile.Kind?): Profile.Kind {
    kinds[serial]?.takeIf { it != Profile.Kind.UNKNOWN }?.let { return it }
    val kind =
      try {
        ask()
      } catch (_: RuntimeException) {
        null
      } ?: Profile.Kind.UNKNOWN
    kinds[serial] = kind
    return kind
  }

  /** Every private profile that this process saw, also while it is locked. */
  @Synchronized fun privateSerials(): Set<Long> = kinds.filterValues { it.private }.keys.toSet()
}

/** One launcher screen as Android lists it. */
data class Screen(
  val profile: Long,
  val packageName: String,
  val className: String,
  val label: String,
  /** Changes whenever the app's own icon can change: another version of the app, or another state of it. */
  val stamp: String,
  val suspended: Boolean = false,
  val installed: Long = 0,
  val updated: Long = 0,
  /** `ApplicationInfo.category`. */
  val category: Int = -1,
)

/** One entry of the app list. */
data class App(
  val key: AppKey,
  val label: String,
  /** The name of its icon file. A file never changes: another icon has another name. */
  val iconFile: String,
  /** It does not run now: suspended, or its profile is paused. The icon is grey. */
  val paused: Boolean,
  /** An app of the private space: it shows only in the app list and search, and is stored nowhere ([AppCatalog.storable]). */
  val private: Boolean,
  val installed: Long,
  val updated: Long,
  val category: Int,
)

/** The rules of the app list. No Android types, so JVM tests cover them. */
object AppCatalog {
  /** Android lists an app without a launcher screen with this screen, which opens its App info. Florb leaves it out. */
  const val NO_SCREEN = "android.app.AppDetailsActivity"

  /**
   * The app list. [screens] are in Android's order: the first screen of an app is its main one, and takes the plain key.
   * [style] is what every icon depends on (the icon shape of the phone, the drawing rule). A paused profile that lists
   * nothing keeps its apps of [previous].
   */
  fun build(ownPackage: String, profiles: List<Profile>, screens: List<Screen>, previous: List<App>, style: String): List<App> {
    val byProfile = screens.filter { it.packageName != ownPackage && it.className != NO_SCREEN }.groupBy { it.profile }
    return profiles.filterNot { it.concealed }.flatMap { profile ->
      val listed = byProfile[profile.serial].orEmpty()
      if (listed.isEmpty() && !profile.ready) previous.filter { it.key.profile == profile.serial }
      else keys(profile.serial, listed.map { it.packageName to it.className }).zip(listed) { key, screen -> key?.let { entry(it, screen, profile, style) } }.filterNotNull()
    }
  }

  /** The apps that Florb may write to a file or to the layout, or give to JavaScript. */
  fun storable(apps: List<App>): List<App> = apps.filterNot { it.private }

  /**
   * The file to show for [app] out of [files]: its own, else one of another version of the same app and screen, or null.
   * A key never holds a "-", so the name up to the last one is the key.
   */
  fun iconFor(app: App, files: Set<String>): String? =
    app.iconFile.takeIf { it in files } ?: files.firstOrNull { it.endsWith(".png") && it.substringBeforeLast('-') == app.key.toString() }

  /** The key of each screen (package and class) of one profile, or null for a screen that is in the list twice. */
  fun keys(profile: Long, screens: List<Pair<String, String>>): List<AppKey?> {
    val main = HashMap<String, String>()
    val seen = HashSet<Pair<String, String>>()
    return screens.map { screen ->
      val (packageName, className) = screen
      when {
        !seen.add(screen) -> null
        main.getOrPut(packageName) { className } == className -> AppKey(packageName, profile)
        else -> AppKey(packageName, profile, AppKey.screenOf(className))
      }
    }
  }

  private fun entry(key: AppKey, screen: Screen, profile: Profile, style: String): App {
    val paused = screen.suspended || !profile.ready
    return App(
      key = key,
      label = screen.label.ifBlank { screen.packageName },
      iconFile = "$key-${hash("$style|${screen.stamp}|${screen.className}|$paused")}.png",
      paused = paused,
      private = profile.kind.private,
      installed = screen.installed,
      updated = screen.updated,
      category = screen.category,
    )
  }

  fun hash(text: String): String =
    MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).take(8).joinToString("") { "%02x".format(it) }
}

/** The icons of the unlocked private space, in memory. One that was still being drawn when the space locked does not come in. */
class PrivateIcons {
  private var wanted: Set<String> = emptySet()
  private val icons = HashMap<String, ByteArray>()

  @Synchronized fun keep(names: Set<String>) {
    wanted = names
    icons.keys.retainAll(names)
  }

  @Synchronized fun put(name: String, png: ByteArray): Boolean = (name in wanted).also { if (it) icons[name] = png }

  @Synchronized fun get(name: String): ByteArray? = icons[name]
}

/**
 * Icon files that no app uses any more. A page can still show the list before the last one, so a file goes only
 * [graceMs] after it was first found unused.
 */
class StaleFiles(private val graceMs: Long) {
  private val unusedSince = HashMap<String, Long>()

  /** The files of [existing] to delete now. */
  fun sweep(existing: Set<String>, used: Set<String>, now: Long): Set<String> {
    unusedSince.keys.retainAll(existing - used)
    val old = (existing - used).filter { now - unusedSince.getOrPut(it) { now } >= graceMs }.toSet()
    unusedSince.keys.removeAll(old)
    return old
  }
}
