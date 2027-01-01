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
import java.util.concurrent.ConcurrentHashMap

/**
 * The apps' own icons as PNG files in `filesDir/app-icons`. A file is written once, whole, and never changes: another
 * version of an app, a paused app or another icon shape of the phone gives another file name ([AppCatalog]).
 */
class AppIcons(context: Context) {
  private val dir = directory(context)
  private val stale = StaleFiles(GRACE_MS)

  private fun file(name: String) = File(dir, name)

  /** The names of the files in [dir], kept in step by the painter thread. */
  private val files: MutableSet<String> = ConcurrentHashMap.newKeySet<String>().apply { addAll(dir.list().orEmpty()) }

  /** The icon of [app] now, else an earlier one of the same app, so an update never shows a letter for a moment. */
  fun fileOf(app: App): File? = AppCatalog.iconFor(app, files)?.let(::file)

  /** Changes with the app's version. Android puts each version in a new folder, but not the apps of the system image. */
  fun stamp(activity: LauncherActivityInfo): String {
    val apk = activity.applicationInfo.sourceDir ?: "archived"
    return "$apk|${File(apk).lastModified()}|${Build.FINGERPRINT}"
  }

  /** What every icon depends on: the drawing rule and the icon shape that the person picked. */
  fun style(): String {
    val mask = Resources.getSystem().getIdentifier("config_icon_mask", "string", "android")
    return "$DRAWING|${if (mask == 0) "" else Resources.getSystem().getString(mask)}"
  }

  /** The icons of the unlocked private space by file name. Only in memory: a file would tell of the app while it is locked. */
  private val privateIcons = PrivateIcons()

  fun privateIcon(name: String): ByteArray? = privateIcons.get(name)

  /** [apps] is the list now. The icons of private apps that are not in it go at once. */
  fun show(apps: List<App>) = privateIcons.keep(apps.filter { it.private }.map { it.iconFile }.toSet())

  /** Draws the icon of [app] when it is not there yet, and answers whether it did. Without one, the page shows a letter. */
  fun draw(app: App, activity: LauncherActivityInfo): Boolean {
    if (app.private) return privateIcons.get(app.iconFile) == null && png(app, activity)?.let { privateIcons.put(app.iconFile, it) } == true
    if (app.iconFile in files) return false
    val drawn = png(app, activity)?.let { write(file(app.iconFile), it) } == true
    if (drawn) files.add(app.iconFile)
    return drawn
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
  private fun write(file: File, bytes: ByteArray): Boolean {
    val temp = File(dir, "${file.name}.tmp")
    try {
      dir.mkdirs()
      temp.writeBytes(bytes)
      if (!temp.renameTo(file)) throw IOException("Cannot name it")
      return true
    } catch (error: IOException) {
      temp.delete()
      Log.w(TAG, "Cannot write ${file.name}", error)
      return false
    }
  }

  /** Deletes the files that [apps] did not use for a while. */
  fun sweep(apps: List<App>, now: Long) {
    val old = stale.sweep(files.toSet(), AppCatalog.storable(apps).map { it.iconFile }.toSet(), now)
    files.removeAll(old)
    old.forEach { file(it).delete() }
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
