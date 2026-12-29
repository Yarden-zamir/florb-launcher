package com.yardenzamir.florb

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
  /** `profiles` and `privateApps` of `LauncherState` in protocol.ts. */
  @Volatile var state: JSONObject = json(emptyList(), emptyList())
    private set

  @Volatile private var keys: Set<String> = emptySet()

  /** Answers true when the pages need the new state. */
  fun update(profiles: List<Profile>, apps: List<App>): Boolean {
    val next = json(profiles, apps)
    if (next.toString() == state.toString()) return false
    keys = apps.filter { it.private }.map { it.key.toString() }.toSet()
    state = next
    return true
  }

  /** True for an app of the unlocked private space. */
  fun has(key: String): Boolean = key in keys

  fun addTo(target: JSONObject): JSONObject = target.put("profiles", state.get("profiles")).put("privateApps", state.get("privateApps"))

  fun json(profiles: List<Profile>, apps: List<App>): JSONObject =
    JSONObject()
      .put("profiles", JSONArray(profiles.filter { it.offered }.map { JSONObject().put("id", it.serial).put("kind", it.kind.name.lowercase()).put("paused", !it.ready) }))
      .put(
        "privateApps",
        JSONArray(
          apps.filter { it.private }.map { app ->
            val icon = "${Pane.LAUNCHER_ORIGIN}/${PrivateImages.PREFIX}/app/${app.iconFile}"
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
