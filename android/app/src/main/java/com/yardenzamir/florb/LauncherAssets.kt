package com.yardenzamir.florb

import android.Manifest
import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.LauncherApps
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.Uri
import android.provider.ContactsContract
import android.webkit.WebResourceResponse
import java.net.URI
import androidx.webkit.WebViewAssetLoader
import com.yardenzamir.florb.apps.AppActions
import com.yardenzamir.florb.apps.AppIcons
import com.yardenzamir.florb.apps.AppPlatform
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

/**
 * What launcher panes load from the launcher itself, on [Pane.LAUNCHER_ORIGIN] (WebViewAssetLoader):
 * - `/launcher/…`: the bundled web app, from a signed bundle ([LauncherBundles.serving], README R39), else from the
 *   APK assets `launcher/` (web/launcher, built by Gradle);
 * - `/icons/app/…`: the apps' own icons, drawn by apps/AppIcons.kt to `filesDir/app-icons`;
 * - `/icons/pack/…`: icon pack icons, rendered by [IconPacks] to `filesDir/icon-cache`.
 * Nothing else of the app's files: no other path of `filesDir` or `cacheDir` has a handler.
 */
object LauncherAssets {
  const val APP_ICONS = "/icons/app/"
  const val PACK_ICONS = "/icons/pack/"

  fun appIconDir(context: Context) = AppIcons.directory(context)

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
   * [file] is a `file://` address as JavaScript has it (src/launcherApps.ts). A file never changes, so neither does the
   * image at its address.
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
    return Pane.LAUNCHER_ORIGIN + URI(null, null, "$prefix$rest", null).rawPath
  }
}

/**
 * The installed apps as the launcher panes get them (`AppEntry` of protocol.ts). JavaScript sends the list through
 * [FlorbModule.setLauncherApps] whenever the apps, their names or their icons change.
 */
object LauncherAppList {
  private const val PREFS = "florb"
  private const val KEY = "launcherApps"

  /**
   * `[{packageName, label, icon, ownIcon, hidden, live?, category?, installed?, updated?}]` with icon addresses on the
   * launcher origin. The category and the install times come from [AppPlatform] here (README R70).
   */
  @Volatile var apps = JSONArray()
    private set
  /** Read off the UI thread too (search, [BridgeMessages.readsOffMainThread]). */
  @Volatile var packages: Set<String> = emptySet()
    private set

  /**
   * The list of the last run, so the launcher panes have the apps in their first paint after a cold start. JavaScript
   * sends the new list a moment later. Starts the [AppPlatform], so the new list is on its way before JavaScript asks.
   */
  fun restore(context: Context) {
    if (apps.length() == 0) {
      context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null)?.let { show(JSONArray(it)) }
    }
    ProfileApps.restore(context)
    AppPlatform.get(context, packages)
  }

  private fun show(list: JSONArray) {
    apps = list
    packages = (0 until list.length()).map { list.getJSONObject(it).getString("packageName") }.toSet()
  }

  /** `ApplicationInfo.CATEGORY_*` by value: the same names as `APP_CATEGORIES` in protocol.ts. */
  private val CATEGORIES = mapOf(
    ApplicationInfo.CATEGORY_GAME to "game",
    ApplicationInfo.CATEGORY_AUDIO to "audio",
    ApplicationInfo.CATEGORY_VIDEO to "video",
    ApplicationInfo.CATEGORY_IMAGE to "image",
    ApplicationInfo.CATEGORY_SOCIAL to "social",
    ApplicationInfo.CATEGORY_NEWS to "news",
    ApplicationInfo.CATEGORY_MAPS to "maps",
    ApplicationInfo.CATEGORY_PRODUCTIVITY to "productivity",
    // A constant of Android 12 that the compiler copies in, so older phones never read it.
    ApplicationInfo.CATEGORY_ACCESSIBILITY to "accessibility",
  )

  /** The name of an `ApplicationInfo.category`, or null for none and for a value that Florb does not know. */
  fun categoryName(category: Int): String? = CATEGORIES[category]

  /**
   * Checks and stores the list from JavaScript. Throws [IllegalArgumentException] for a list of another shape. JavaScript
   * has no apps of the private space ([ProfileApps]).
   */
  fun update(context: Context, json: String) {
    val list = JSONArray(json)
    val platform = AppPlatform.get(context)
    // The same paths as the file addresses: AppIcons and IconPacks write them from filesDir as it is.
    val appIcons = LauncherAssets.appIconDir(context).absolutePath
    val packIcons = LauncherAssets.packIconDir(context).absolutePath
    val next = JSONArray()
    for (index in 0 until list.length()) {
      val app = list.getJSONObject(index)
      val packageName = app.getString("packageName")
      require(BridgeMessages.isPackageName(packageName)) { "apps[$index].packageName is not a package name" }
      next.put(
        JSONObject()
          .put("packageName", packageName)
          .put("label", app.getString("label"))
          .put("icon", LauncherAssets.iconAddress(app.getString("icon"), appIcons, packIcons))
          .put("ownIcon", LauncherAssets.iconAddress(app.getString("ownIcon"), appIcons, packIcons))
          .put("hidden", app.getBoolean("hidden"))
          .also { entry ->
            app.optJSONObject("live")?.let { live -> liveAddresses(live) { LauncherAssets.iconAddress(it, appIcons, packIcons) } }?.let { entry.put("live", it) }
            platform.app(packageName)?.let { info ->
              entry.put("installed", info.installed).put("updated", info.updated)
              categoryName(info.category)?.let { entry.put("category", it) }
            }
          }
      )
    }
    show(next)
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

/**
 * Images that only the bundled launcher pages get (README R46), on [Pane.LAUNCHER_ORIGIN]:
 * - `/private/shortcut/<package name>/<shortcut id>`: the shortcut's own icon as PNG (`LauncherApps.getShortcutIconDrawable`);
 * - `/private/app/<file name>`: the icon of an app of the unlocked private space (README R90), from memory;
 * - `/private/contact/<lookup key>`: the contact's photo thumbnail (`PHOTO_THUMBNAIL_URI`), only with the Contacts permission.
 * The phone reads each image when the page asks and keeps nothing. The page gets the image bytes only, never a content
 * address that it could open. [PaneView] answers these addresses only in a bundled pane; every other pane gets 404.
 */
object PrivateImages {
  const val PREFIX = "private"
  /** Pixels of a rendered shortcut icon. */
  private const val SHORTCUT_PX = 192
  /** Bytes of a contact photo thumbnail that the phone reads at most. */
  private const val PHOTO_LIMIT = 1024 * 1024

  sealed interface Image {
    data class ShortcutIcon(val packageName: String, val shortcutId: String) : Image
    data class ContactPhoto(val lookupKey: String) : Image
    data class PrivateApp(val iconFile: String) : Image
  }

  /** True for any address under `/private/` of the launcher origin. */
  fun isPrivate(host: String?, segments: List<String>): Boolean = host == Pane.LAUNCHER_HOST && segments.firstOrNull() == PREFIX

  /** The image of a decoded path, or null for any other path. No Android types, so JVM tests cover it. */
  fun parse(host: String?, segments: List<String>): Image? {
    if (!isPrivate(host, segments)) return null
    return when (segments.getOrNull(1)) {
      "shortcut" ->
        if (segments.size == 4 && BridgeMessages.isPackageName(segments[2]) && segments[3].length in 1..BridgeMessages.SHORTCUT_ID_LIMIT) {
          Image.ShortcutIcon(segments[2], segments[3])
        } else null
      "app" -> if (segments.size == 3) Image.PrivateApp(segments[2]) else null
      "contact" -> if (segments.size == 3 && segments[2].length in 1..BridgeMessages.CONTACT_KEY_LIMIT) Image.ContactPhoto(segments[2]) else null
      else -> null
    }
  }

  fun notFound(): WebResourceResponse = WebResourceResponse("text/plain", "utf-8", 404, "Not Found", NO_STORE, ByteArrayInputStream(ByteArray(0)))

  /** Runs on a WebView network thread. */
  fun respond(context: Context, image: Image): WebResourceResponse {
    val (type, bytes) =
      when (image) {
        is Image.ShortcutIcon -> "image/png" to shortcutIcon(context, image)
        is Image.ContactPhoto -> "image/jpeg" to contactPhoto(context, image)
        is Image.PrivateApp -> "image/png" to AppPlatform.get(context).privateIcon(image.iconFile)
      }
    return if (bytes == null) notFound() else WebResourceResponse(type, null, 200, "OK", NO_STORE, ByteArrayInputStream(bytes))
  }

  private val NO_STORE = mapOf("Cache-Control" to "no-store")

  private fun shortcutIcon(context: Context, image: Image.ShortcutIcon): ByteArray? {
    val apps = context.getSystemService(LauncherApps::class.java)
    try {
      if (image.packageName !in LauncherAppList.packages && !ProfileApps.has(image.packageName)) return null
      val shortcut = AppActions.shortcuts(context, image.packageName, image.shortcutId).firstOrNull() ?: return null
      val drawable = apps.getShortcutBadgedIconDrawable(shortcut, context.resources.displayMetrics.densityDpi) ?: return null
      val bitmap = Bitmap.createBitmap(SHORTCUT_PX, SHORTCUT_PX, Bitmap.Config.ARGB_8888)
      drawable.setBounds(0, 0, SHORTCUT_PX, SHORTCUT_PX)
      drawable.draw(Canvas(bitmap))
      return ByteArrayOutputStream().use { out ->
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
        bitmap.recycle()
        out.toByteArray()
      }
    } catch (_: SecurityException) {
      // Only the default Home app may read shortcuts.
      return null
    } catch (_: IllegalStateException) {
      // The user is locked.
      return null
    }
  }

  private fun contactPhoto(context: Context, image: Image.ContactPhoto): ByteArray? {
    if (context.checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) return null
    val resolver = context.contentResolver
    val lookup = Uri.withAppendedPath(ContactsContract.Contacts.CONTENT_LOOKUP_URI, Uri.encode(image.lookupKey))
    val photo =
      resolver.query(lookup, arrayOf(ContactsContract.Contacts.PHOTO_THUMBNAIL_URI), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) cursor.getString(0) else null
      } ?: return null
    return try {
      resolver.openInputStream(Uri.parse(photo))?.use { stream ->
        // No readNBytes: it needs Android 13.
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(16 * 1024)
        while (out.size() <= PHOTO_LIMIT) {
          val count = stream.read(buffer)
          if (count < 0) break
          out.write(buffer, 0, count)
        }
        if (out.size() > PHOTO_LIMIT) null else out.toByteArray()
      }
    } catch (_: java.io.FileNotFoundException) {
      null
    }
  }
}
