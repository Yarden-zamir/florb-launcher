package com.yardenzamir.florb.apps

import android.content.Context
import android.content.pm.LauncherActivityInfo
import android.content.res.Resources
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Paint
import android.os.Build
import android.util.DisplayMetrics
import android.util.Log
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException

/**
 * The apps' own icons as PNG files in `filesDir/app-icons`. A file is written once, whole, and never changes: another
 * version of an app, a paused app or another icon shape of the phone gives another file name ([AppCatalog]).
 */
class AppIcons(private val context: Context) {
  private val dir = directory(context)
  private val stale = StaleFiles(GRACE_MS)
  private val apkTimes = HashMap<String, Long>()
  private val labels = HashMap<String, String>()

  fun file(name: String) = File(dir, name)

  /** Changes with the app's version. Android puts each version in a new folder, but not the apps of the system image. */
  fun stamp(activity: LauncherActivityInfo): String {
    val apk = activity.applicationInfo.sourceDir ?: "archived"
    return "$apk|${apkTimes.getOrPut(apk) { File(apk).lastModified() }}|${Build.FINGERPRINT}"
  }

  /** What every icon depends on: the drawing rule and the icon shape that the person picked. */
  fun style(): String {
    val mask = Resources.getSystem().getIdentifier("config_icon_mask", "string", "android")
    return "$DRAWING|${if (mask == 0) "" else Resources.getSystem().getString(mask)}"
  }

  /** The app's name in the language of the phone. Android opens the app's resources for it, so each one is read once. */
  fun label(activity: LauncherActivityInfo, stamp: String): String {
    val language = context.resources.configuration.locales.toLanguageTags()
    return labels.getOrPut("$language|$stamp|${activity.componentName.className}") { activity.label?.toString().orEmpty() }
  }

  /** The icons of the unlocked private space by file name. Only in memory: a file would tell of the app while it is locked. */
  @Volatile private var privateIcons: Map<String, ByteArray> = emptyMap()

  fun privateIcon(name: String): ByteArray? = privateIcons[name]

  /** Draws the icons of [apps] that are not there yet. An icon that does not draw is missing: the page shows a letter. */
  fun draw(apps: List<Pair<App, LauncherActivityInfo>>) {
    val (secret, others) = apps.partition { (app, _) -> app.private }
    val drawn = HashMap<String, ByteArray>()
    for ((app, activity) in secret) (privateIcons[app.iconFile] ?: png(app, activity))?.let { drawn[app.iconFile] = it }
    privateIcons = drawn
    for ((app, activity) in others) if (!file(app.iconFile).isFile) png(app, activity)?.let { write(file(app.iconFile), it) }
  }

  private fun png(app: App, activity: LauncherActivityInfo): ByteArray? =
    try {
      ByteArrayOutputStream().also { check(render(app, activity).compress(Bitmap.CompressFormat.PNG, 100, it)) }.toByteArray()
    } catch (error: Exception) {
      Log.w(TAG, "Cannot draw the icon of ${if (app.private) "a private app" else app.key}", error)
      null
    }

  private fun render(app: App, activity: LauncherActivityInfo): Bitmap {
    // The badge is Android's own sign of the profile; for Florb's own profile, the icon stays as it is.
    val density = DisplayMetrics.DENSITY_XXXHIGH
    val icon = if (app.key.profile == AppKey.OWN) activity.getIcon(density) else activity.getBadgedIcon(density)
    val bitmap = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888)
    icon.setBounds(0, 0, SIZE, SIZE)
    icon.draw(Canvas(bitmap))
    if (!app.paused) return bitmap
    val grey = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888)
    val filter = ColorMatrixColorFilter(ColorMatrix().apply { setSaturation(0f) })
    Canvas(grey).drawBitmap(bitmap, 0f, 0f, Paint().apply { colorFilter = filter; alpha = PAUSED_ALPHA })
    return grey
  }

  /** A file that cannot be written (a full disk) costs only that icon. */
  private fun write(file: File, bytes: ByteArray) {
    val temp = File(dir, "${file.name}.tmp")
    try {
      dir.mkdirs()
      temp.writeBytes(bytes)
      if (!temp.renameTo(file)) throw IOException("Cannot name it")
    } catch (error: IOException) {
      temp.delete()
      Log.w(TAG, "Cannot write ${file.name}", error)
    }
  }

  /** Deletes the files that [apps] did not use for a while. */
  fun sweep(apps: List<App>, now: Long) {
    apkTimes.clear()
    stale.sweep(dir.list()?.toSet().orEmpty(), AppCatalog.storable(apps).map { it.iconFile }.toSet(), now).forEach { file(it).delete() }
  }

  companion object {
    private const val TAG = "FlorbIcons"
    /** Pixels of a file: an app icon at the highest screen density. */
    private const val SIZE = 192
    /** Change it with the drawing rule, so every icon is drawn again. */
    private const val DRAWING = 1
    private const val PAUSED_ALPHA = 150
    private const val GRACE_MS = 10 * 60_000L

    fun directory(context: Context) = File(context.filesDir, "app-icons")
  }
}
