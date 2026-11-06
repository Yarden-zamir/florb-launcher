package com.yardenzamir.florb

import android.content.Context
import java.net.URI
import androidx.webkit.WebViewAssetLoader
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

/**
 * What launcher panes load from the launcher itself, on [Pane.LAUNCHER_ORIGIN] (WebViewAssetLoader):
 * - `/launcher/…`: the bundled web app, from a signed bundle ([LauncherBundles.serving], README R39), else from the
 *   APK assets `launcher/` (web/launcher, built by Gradle);
 * - `/icons/app/…`: the apps' own icons, rendered by react-native-launcher-kit to `cacheDir/icons`;
 * - `/icons/pack/…`: icon pack icons, rendered by [IconPacks] to `filesDir/icon-cache`.
 * Nothing else of the app's files: no other path of `filesDir` or `cacheDir` has a handler.
 */
object LauncherAssets {
  const val APP_ICONS = "/icons/app/"
  const val PACK_ICONS = "/icons/pack/"

  fun appIconDir(context: Context) = File(context.cacheDir, "icons")

  @Volatile private var bundleHandler: Pair<File, WebViewAssetLoader.InternalStoragePathHandler>? = null

  private fun bundleHandler(context: Context, dir: File): WebViewAssetLoader.InternalStoragePathHandler =
    bundleHandler?.takeIf { it.first == dir }?.second
      ?: WebViewAssetLoader.InternalStoragePathHandler(context, dir).also { bundleHandler = dir to it }

  fun packIconDir(context: Context) = File(context.filesDir, "icon-cache")

  fun loader(context: Context): WebViewAssetLoader {
    val assets = WebViewAssetLoader.AssetsPathHandler(context)
    return WebViewAssetLoader.Builder()
      .setDomain(Pane.LAUNCHER_HOST)
      .addPathHandler("/launcher/") { path ->
        // Never a mix: with a bundle, a file that it lacks is missing, not taken from the APK.
        val bundle = LauncherBundles.serving
        if (bundle == null) assets.handle("launcher/$path") else bundleHandler(context, bundle).handle(path)
      }
      .addPathHandler(APP_ICONS, WebViewAssetLoader.InternalStoragePathHandler(context, appIconDir(context).apply { mkdirs() }))
      .addPathHandler(PACK_ICONS, WebViewAssetLoader.InternalStoragePathHandler(context, packIconDir(context).apply { mkdirs() }))
      .build()
  }

  /**
   * The address of an icon file for a launcher pane, or '' when the file is not in one of the two icon folders.
   * [file] is a `file://` address as JavaScript has it (src/launcherApps.ts); a query (`?load=3`) stays, so a new
   * render of the same file loads again.
   */
  fun iconAddress(file: String, appIcons: String, packIcons: String): String {
    val uri =
      try {
        URI(file)
      } catch (_: java.net.URISyntaxException) {
        return ""
      }
    if (uri.scheme != "file" || uri.path == null) return ""
    val path = uri.path
    if (path.split('/').any { it == ".." }) return ""
    val (prefix, rest) =
      when {
        path.startsWith("$appIcons/") -> APP_ICONS to path.removePrefix("$appIcons/")
        path.startsWith("$packIcons/") -> PACK_ICONS to path.removePrefix("$packIcons/")
        else -> return ""
      }
    // Only the cache tag of src/store.ts (`load=3`) stays as the query.
    val query = uri.rawQuery?.takeIf { tag -> tag.all { it.isLetterOrDigit() || it == '=' || it == '&' } }
    val address = URI(null, null, "$prefix$rest", null).rawPath
    return "${Pane.LAUNCHER_ORIGIN}$address${if (query == null) "" else "?$query"}"
  }
}

/**
 * The installed apps as the launcher panes get them (`AppEntry` of protocol.ts). JavaScript sends the list through
 * [FlorbModule.setLauncherApps] whenever the apps, their names or their icons change.
 */
object LauncherAppList {
  private const val PREFS = "florb"
  private const val KEY = "launcherApps"

  /** `[{packageName, label, icon, ownIcon, hidden}]` with icon addresses on the launcher origin. */
  var apps = JSONArray()
    private set
  var packages: Set<String> = emptySet()
    private set

  /**
   * The list of the last run, so the launcher panes have the apps in their first paint after a cold start. JavaScript
   * sends the new list a moment later.
   */
  fun restore(context: Context) {
    if (apps.length() > 0) return
    val json = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null) ?: return
    val list = JSONArray(json)
    apps = list
    packages = (0 until list.length()).map { list.getJSONObject(it).getString("packageName") }.toSet()
  }

  /** Checks and stores the list from JavaScript. Throws [IllegalArgumentException] for a list of another shape. */
  fun update(context: Context, json: String) {
    val list = JSONArray(json)
    // The same paths as the file addresses: launcher-kit and IconPacks write them from cacheDir and filesDir as they are.
    val appIcons = LauncherAssets.appIconDir(context).absolutePath
    val packIcons = LauncherAssets.packIconDir(context).absolutePath
    val next = JSONArray()
    val names = LinkedHashSet<String>()
    for (index in 0 until list.length()) {
      val app = list.getJSONObject(index)
      val packageName = app.getString("packageName")
      require(BridgeMessages.isPackageName(packageName)) { "apps[$index].packageName is not a package name" }
      names.add(packageName)
      next.put(
        JSONObject()
          .put("packageName", packageName)
          .put("label", app.getString("label"))
          .put("icon", LauncherAssets.iconAddress(app.getString("icon"), appIcons, packIcons))
          .put("ownIcon", LauncherAssets.iconAddress(app.getString("ownIcon"), appIcons, packIcons))
          .put("hidden", app.getBoolean("hidden"))
          .also { entry ->
            app.optJSONObject("live")?.let { live -> liveAddresses(live) { LauncherAssets.iconAddress(it, appIcons, packIcons) } }?.let { entry.put("live", it) }
          }
      )
    }
    apps = next
    packages = names
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, next.toString()).apply()
  }

  /**
   * A `LiveIcon` (protocol.ts) with its image files as addresses on the launcher origin. Null when an image is outside
   * the icon folders: the static icon shows. Throws [IllegalArgumentException] for an unknown kind.
   */
  fun liveAddresses(live: JSONObject, address: (String) -> String): JSONObject? {
    fun image(file: String): String? = address(file).takeIf { it.isNotEmpty() }
    fun hand(value: Any?): Any? =
      if (value == null || value == JSONObject.NULL) JSONObject.NULL
      else (value as JSONObject).let { hand -> image(hand.getString("image"))?.let { JSONObject().put("image", it).put("from", hand.getDouble("from")).put("to", hand.getDouble("to")) } }
    return when (val kind = live.getString("kind")) {
      "svg" -> JSONObject().put("kind", kind).put("template", live.getString("template"))
      "calendar" -> {
        val days = live.getJSONArray("days")
        require(days.length() == 31) { "A calendar icon needs 31 days" }
        JSONObject().put("kind", kind).put("days", JSONArray((0 until 31).map { image(days.getString(it)) ?: return null }))
      }
      "clock" ->
        JSONObject()
          .put("kind", kind)
          .put("face", image(live.getString("face")) ?: return null)
          .put("hour", hand(live.opt("hour")) ?: return null)
          .put("minute", hand(live.opt("minute")) ?: return null)
          .put("defaultHour", live.getInt("defaultHour"))
          .put("defaultMinute", live.getInt("defaultMinute"))
      else -> throw IllegalArgumentException("Unknown live icon kind $kind")
    }
  }
}
