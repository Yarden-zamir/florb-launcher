package com.yardenzamir.florb.apps

import android.app.ActivityOptions
import android.content.Context
import android.content.Intent
import android.content.pm.LauncherApps
import android.content.pm.ShortcutInfo
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import android.window.SplashScreen

/** What a launcher does with an app, by its [AppKey] text, in any profile. */
object AppActions {
  /** The phone does not have the app, or the screen of it, now. */
  class NotHere(key: String) : IllegalStateException("$key is not on this phone now")

  /**
   * Opens the app; its window grows out of [source], the place of its icon in screen pixels. [from]: any view of the
   * window that shows the icon. Without them, Android's own animation runs. A paused work app shows Android's question
   * to turn work apps on, and an archived app starts its download. Throws a [RuntimeException] when it does not open.
   */
  fun launch(context: Context, key: String, source: Rect? = null, from: View? = null) {
    val target = AppPlatform.get(context).target(AppKey.parse(key)) ?: throw NotHere(key)
    apps(context).startMainActivity(target.activity.componentName, target.user, source, animation(source, from))
  }

  /** Android's App info of the app. */
  fun info(context: Context, key: String) {
    val target = AppPlatform.get(context).target(AppKey.parse(key)) ?: throw NotHere(key)
    apps(context).startAppDetailsActivity(target.activity.componentName, target.user, null, null)
  }

  /** Android's question to uninstall the app from its profile. */
  fun uninstall(context: Context, key: String) {
    val app = AppKey.parse(key)
    val user = AppPlatform.get(context).userOf(app) ?: throw NotHere(key)
    context.startActivity(Intent(Intent.ACTION_DELETE, Uri.fromParts("package", app.packageName, null)).putExtra(Intent.EXTRA_USER, user).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }

  /** The shortcuts of the app, in its order; with [id], only that one. Empty unless Florb is the default Home app. */
  fun shortcuts(context: Context, key: String, id: String? = null): List<ShortcutInfo> {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N_MR1) return emptyList()
    val app = AppKey.parse(key)
    return try {
      val user = AppPlatform.get(context).userOf(app)
      if (user == null || !apps(context).hasShortcutHostPermission()) return emptyList()
      val query =
        LauncherApps.ShortcutQuery()
          .setPackage(app.packageName)
          .setQueryFlags(
            LauncherApps.ShortcutQuery.FLAG_MATCH_DYNAMIC or
              LauncherApps.ShortcutQuery.FLAG_MATCH_MANIFEST or
              LauncherApps.ShortcutQuery.FLAG_MATCH_PINNED
          )
      if (id != null) query.setShortcutIds(listOf(id))
      apps(context).getShortcuts(query, user).orEmpty().sortedBy { it.rank }
    } catch (_: SecurityException) {
      // Only the default Home app may read shortcuts.
      emptyList()
    } catch (_: IllegalStateException) {
      // The profile is locked.
      emptyList()
    }
  }

  /** Starts a shortcut. Throws a [RuntimeException] when it does not start. */
  fun startShortcut(context: Context, key: String, id: String, source: Rect? = null, from: View? = null) {
    val app = AppKey.parse(key)
    val user = AppPlatform.get(context).userOf(app) ?: throw NotHere(key)
    apps(context).startShortcut(app.packageName, id, source, animation(source, from), user)
  }

  private fun apps(context: Context) = context.getSystemService(LauncherApps::class.java)

  private fun animation(source: Rect?, from: View?): Bundle? {
    if (source == null || from == null) return null
    val origin = IntArray(2).also(from::getLocationOnScreen)
    val options = ActivityOptions.makeClipRevealAnimation(from, source.left - origin[0], source.top - origin[1], source.width(), source.height())
    // The app's splash screen starts with its icon, so the icon seems to grow.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) options.splashScreenStyle = SplashScreen.SPLASH_SCREEN_STYLE_ICON
    return options.toBundle()
  }
}
