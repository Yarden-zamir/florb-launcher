package com.yardenzamir.florb

import android.content.Context
import com.yardenzamir.florb.apps.App
import com.yardenzamir.florb.apps.AppCatalog
import com.yardenzamir.florb.apps.AppKey
import com.yardenzamir.florb.apps.Profile
import org.json.JSONArray
import org.json.JSONObject

/**
 * The person's other profiles and the apps of the private space (README R90), for the bundled pages only. They come
 * straight from the app platform and live in memory: JavaScript, the stored app list and website panes never get the
 * private apps, so the sync, the shared app list and icon packs cannot hold them.
 */
object ProfileApps {
  private const val PREFS = "florb"
  private const val KEY = "profiles"

  /** `profiles` and `privateApps` of `LauncherState` in protocol.ts. */
  @Volatile var state: JSONObject = json(emptyList(), emptyList()) { false }
    private set

  @Volatile private var keys: Set<String> = emptySet()

  /**
   * The profiles of the last run, so the first paint after a cold start has the right headers over the apps of
   * [LauncherAppList.restore]. The private space is never among them.
   */
  fun restore(context: Context) {
    if (state.getJSONArray("profiles").length() > 0) return
    val stored = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null) ?: return
    state = JSONObject().put("profiles", JSONArray(stored)).put("privateApps", JSONArray())
  }

  fun update(context: Context, profiles: List<Profile>, apps: List<App>, drawn: (App) -> Boolean): Boolean {
    if (!update(profiles, apps, drawn)) return false
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, storable(profiles).toString()).apply()
    return true
  }

  /** What [restore] may read. */
  fun storable(profiles: List<Profile>): JSONArray = json(profiles.filterNot { it.kind.private }, emptyList()) { false }.getJSONArray("profiles")

  /** Answers true when the pages need the new state. */
  fun update(profiles: List<Profile>, apps: List<App>, drawn: (App) -> Boolean): Boolean {
    val next = json(profiles, apps, drawn)
    if (next.toString() == state.toString()) return false
    keys = apps.filter { it.private }.map { it.key.toString() }.toSet()
    state = next
    return true
  }

  /** True for an app of the unlocked private space. */
  fun has(key: String): Boolean = key in keys

  fun addTo(target: JSONObject): JSONObject = target.put("profiles", state.get("profiles")).put("privateApps", state.get("privateApps"))

  /** [drawn]: the icon of the app is there. Until then the page shows a letter, and the next state brings the address. */
  fun json(profiles: List<Profile>, apps: List<App>, drawn: (App) -> Boolean): JSONObject =
    JSONObject()
      .put("profiles", JSONArray(profiles.filter { it.offered }.map { JSONObject().put("id", it.serial).put("kind", it.kind.name.lowercase()).put("paused", !it.ready) }))
      .put(
        "privateApps",
        JSONArray(
          apps.filter { it.private }.map { app ->
            val icon = if (drawn(app)) "${Pane.LAUNCHER_ORIGIN}/${PrivateImages.PREFIX}/app/${app.iconFile}" else ""
            JSONObject().put("packageName", app.key.toString()).put("label", app.label).put("icon", icon).put("ownIcon", icon).put("hidden", false).put("private", true)
          }
        ),
      )

  /** The app list for JavaScript (`installedApps` of specs/NativeFlorb.ts), without the private space. */
  fun forJavaScript(apps: List<App>, iconAddress: (App) -> String): JSONArray =
    JSONArray(
      AppCatalog.storable(apps).map {
        JSONObject().put("packageName", it.key.toString()).put("label", it.label).put("icon", iconAddress(it)).put("updated", it.updated)
      }
    )

  /**
   * The keys of private apps in [after] that are not in [before] (JSON values or null). [profiles]: the serial numbers of
   * the private space, also while it is locked. The layout may hold such a key already: another phone can have a work
   * profile with the same number.
   */
  fun added(before: Any?, after: Any?, profiles: Set<Long>): Set<String> = if (profiles.isEmpty()) emptySet() else keysIn(after, profiles) - keysIn(before, profiles)

  private fun keysIn(value: Any?, profiles: Set<Long>): Set<String> =
    when (value) {
      is JSONObject -> value.keys().asSequence().toList().flatMapTo(HashSet()) { keysIn(it, profiles) + keysIn(value.opt(it), profiles) }
      is JSONArray -> (0 until value.length()).flatMapTo(HashSet()) { keysIn(value.opt(it), profiles) }
      // Two names at least in a package name, so a text such as "see p.12" is no key.
      is String -> if (BridgeMessages.isPackageName(value) && AppKey.parse(value).let { it.profile in profiles && '.' in it.packageName }) setOf(value) else emptySet()
      else -> emptySet()
    }
}
