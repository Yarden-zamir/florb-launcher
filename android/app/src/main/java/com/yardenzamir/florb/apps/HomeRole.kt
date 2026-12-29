package com.yardenzamir.florb.apps

import android.app.role.RoleManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings

/** Whether Florb is the phone's Home app, and how the person changes it. */
object HomeRole {
  fun held(context: Context): Boolean {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) return context.getSystemService(RoleManager::class.java).isRoleHeld(RoleManager.ROLE_HOME)
    val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
    return context.packageManager.resolveActivity(home, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName == context.packageName
  }

  /** Android's dialog that asks for the role (start it for a result), or null where only the settings can change it. */
  fun request(context: Context): Intent? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return null
    val roles = context.getSystemService(RoleManager::class.java)
    return if (roles.isRoleAvailable(RoleManager.ROLE_HOME)) roles.createRequestRoleIntent(RoleManager.ROLE_HOME) else null
  }

  /** Android's list of Home apps, else the nearest settings page that the phone has. */
  fun openSettings(context: Context) {
    for (page in listOf(Settings.ACTION_HOME_SETTINGS, Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS, Settings.ACTION_SETTINGS)) {
      try {
        return context.startActivity(Intent(page).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      } catch (_: ActivityNotFoundException) {
        // The next page.
      }
    }
  }
}
