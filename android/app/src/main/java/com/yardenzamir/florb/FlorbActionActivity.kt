package com.yardenzamir.florb

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.LauncherApps
import android.net.Uri
import android.os.Bundle
import android.os.Process
import android.provider.Settings
import android.util.Log
import android.widget.Toast
import java.util.concurrent.Executors

/**
 * The entry point of Florb actions for other apps (README R60): a `florb://` address, an activity alias of
 * [FlorbActions.Alias], or a shortcut. It shows nothing and finishes at once. A refused address shows a toast with the
 * reason, so a wrong link never fails in silence.
 */
class FlorbActionActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    // Another app starts this activity in the Home process: a failed action must not end Home (README R79).
    Guard.run("Florb action") { start() }
    finish()
    // No animation: the action itself is what the person sees.
    @Suppress("DEPRECATION") overridePendingTransition(0, 0)
  }

  private fun start() {
    val alias = FlorbActions.Alias.of(intent.component?.className)
    val action =
      try {
        alias?.action ?: FlorbActions.parse(intent.dataString ?: throw FlorbActions.Refused("The intent has no florb:// address"))
      } catch (error: FlorbActions.Refused) {
        Log.w(TAG, "Refused an action: ${error.message}")
        Toast.makeText(this, getString(R.string.action_refused, error.message), Toast.LENGTH_LONG).show()
        return
      }
    run(this, action)
  }

  companion object {
    private const val TAG = "FlorbActions"
    private val background = Executors.newSingleThreadExecutor()

    /**
     * Runs [action]. Actions that need no launcher screen run here; the others bring the launcher to the front, which
     * runs them ([MainActivity.EXTRA_ACTION]).
     */
    fun run(context: Context, action: FlorbAction) {
      fun start(intent: Intent) {
        try {
          context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: ActivityNotFoundException) {
          Toast.makeText(context, context.getString(R.string.action_nothing_opens), Toast.LENGTH_LONG).show()
        }
      }
      when (action) {
        FlorbAction.Notifications -> expandNotifications(context)
        FlorbAction.Lock ->
          if (!LockService.lock()) {
            Toast.makeText(context, context.getString(R.string.action_lock_off), Toast.LENGTH_LONG).show()
            start(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
          }
        FlorbAction.Settings -> start(Intent(context, SettingsActivity::class.java))
        FlorbAction.Editor -> start(Intent(Intent.ACTION_VIEW, Uri.parse(FlorbActions.EDITOR)).addCategory(Intent.CATEGORY_BROWSABLE))
        FlorbAction.ActionList -> start(SheetActivity.intent(context, SheetActivity.Mode.ACTIONS))
        is FlorbAction.AddSite -> start(SheetActivity.intent(context, SheetActivity.Mode.ADD_SITE, action.url))
        is FlorbAction.App -> openApp(context, action.packageName)
        FlorbAction.LastApp -> openLastApp(context)
        is FlorbAction.Focus,
        FlorbAction.FocusOff,
        FlorbAction.NextFocus -> focus(context, action)
        FlorbAction.Home,
        FlorbAction.NextPane,
        FlorbAction.PreviousPane,
        FlorbAction.Drawer,
        FlorbAction.Search,
        FlorbAction.Recents,
        FlorbAction.GridMenu,
        is FlorbAction.Pane,
        is FlorbAction.MiniPane,
        is FlorbAction.Folder ->
          start(
            Intent(context, MainActivity::class.java)
              .putExtra(MainActivity.EXTRA_ACTION, action.uri)
              .addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_NO_ANIMATION)
          )
      }
    }

    /**
     * Turns a focus mode on or off by hand (README R81). It needs no launcher screen: the launcher follows when it shows.
     * A toast says which mode is on, because the action shows nothing else.
     */
    private fun focus(context: Context, action: FlorbAction) {
      val modes =
        try {
          FocusModes.modes(LauncherConfig.load(context))
        } catch (_: FocusModes.Broken) {
          Toast.makeText(context, context.getString(R.string.action_refused, "the focus modes of the layout do not read"), Toast.LENGTH_LONG).show()
          return
        }
      val (mode, minutes) =
        when (action) {
          is FlorbAction.Focus -> {
            if (modes.none { it.id == action.mode }) {
              Toast.makeText(context, context.getString(R.string.action_refused, "the layout has no focus mode ${action.mode}"), Toast.LENGTH_LONG).show()
              return
            }
            action.mode to action.minutes
          }
          FlorbAction.NextFocus -> {
            val index = modes.indexOfFirst { it.id == Focus.mode(context) }
            modes.getOrNull(index + 1)?.id to null
          }
          else -> null to null
        }
      Focus.choose(context, mode, minutes)
      val name = modes.firstOrNull { it.id == mode }?.name
      Toast.makeText(context, if (name == null) context.getString(R.string.focus_off) else context.getString(R.string.focus_on, name), Toast.LENGTH_SHORT).show()
    }

    private fun launcherApps(context: Context) = context.getSystemService(Context.LAUNCHER_APPS_SERVICE) as LauncherApps

    /** Opens the main screen of an installed app. Nothing else of the app: no shortcut, no other screen. */
    private fun openApp(context: Context, packageName: String): Boolean {
      val activity = launcherApps(context).getActivityList(packageName, Process.myUserHandle()).firstOrNull()
      if (activity == null) {
        Toast.makeText(context, context.getString(R.string.action_no_app, packageName), Toast.LENGTH_LONG).show()
        return false
      }
      launcherApps(context).startMainActivity(activity.componentName, Process.myUserHandle(), null, null)
      return true
    }

    /**
     * The app before the one in front: from the launcher, the newest app; from an app, the one before it. Usage
     * access (README R31) gives the list; without it, the setting opens.
     */
    private fun openLastApp(context: Context) {
      val app = context.applicationContext
      if (!RecentApps.hasAccess(app)) {
        Toast.makeText(app, app.getString(R.string.action_usage_off), Toast.LENGTH_LONG).show()
        app.startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        return
      }
      val launcherInFront = MainActivity.current?.isStartedNow() == true
      val installed = LauncherAppList.packages.ifEmpty { null }
      background.execute(
        Guard.runnable("last app") {
          val all = installed ?: launcherApps(app).getActivityList(null, Process.myUserHandle()).map { it.componentName.packageName }.toSet()
          val recent = RecentApps.read(app, all).getJSONArray("apps")
          val index = if (launcherInFront) 0 else 1
          val target = if (recent.length() > index) recent.getString(index) else null
          android.os.Handler(android.os.Looper.getMainLooper()).post(
            Guard.runnable("last app") {
              if (target == null) Toast.makeText(app, app.getString(R.string.action_no_last_app), Toast.LENGTH_SHORT).show() else openApp(app, target)
            }
          )
        }
      )
    }
  }
}
