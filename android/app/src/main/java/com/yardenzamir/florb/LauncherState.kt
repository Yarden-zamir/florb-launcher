package com.yardenzamir.florb

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import com.yardenzamir.florb.BridgeMessages.Permission
import org.json.JSONArray
import org.json.JSONObject

/**
 * `LauncherState` of protocol.ts: the one place that builds it, for the launcher's panes and for the
 * sheet. The launcher adds the private space ([ProfileApps.addTo]): only it tells its pages when that locks.
 */
object LauncherState {
  /** What only the screen that shows the page knows. */
  class Screen(val insets: JSONObject, val visible: Boolean, val theme: JSONObject, val recents: JSONObject, val glance: JSONObject)

  fun of(context: Context, config: LauncherConfig, pane: Pane, screen: Screen): JSONObject =
    JSONObject()
      .put("protocol", BridgeMessages.PROTOCOL)
      .put("paneId", pane.id)
      .put("panes", panes(config, pane))
      .put("offMap", offMap(config, pane))
      .put("apps", LauncherAppList.apps)
      .put("data", config.appData[pane.origin] ?: JSONObject())
      .put("insets", screen.insets)
      .put("visible", screen.visible)
      .put("theme", screen.theme)
      .put("recents", screen.recents)
      .put("notifications", Notifications.state(context))
      .put("access", access(context))
      .put("glance", screen.glance)
      .put("focus", focus(context))

  fun panes(config: LauncherConfig, pane: Pane) = JSONArray(config.panes.map { paneRef(pane, it.pane).put("x", it.x).put("y", it.y) })

  fun offMap(config: LauncherConfig, pane: Pane) = JSONArray(config.offMap.map { paneRef(pane, it) })

  /** `PaneRef`: [other] as [pane] sees it. */
  private fun paneRef(pane: Pane, other: MapPane): JSONObject =
    JSONObject()
      .put("id", other.id)
      .put("label", other.label)
      .put("sameOrigin", (other as? Pane)?.let { it.launcher && it.origin == pane.origin } == true)
      .put("kind", other.kind)

  /** `SearchAccess`: the permissions of search and At a Glance. Focus rules have their own (`FocusState.missing`). */
  fun access(context: Context): JSONObject =
    JSONObject().also { json -> listOf(Permission.CONTACTS, Permission.CALENDAR, Permission.LOCATION).forEach { json.put(it.json, context.granted(it)) } }

  /** `FocusState`: the mode, and the access that the rules need (README R82). */
  fun focus(context: Context): JSONObject = Focus.state(context).pageJson(System.currentTimeMillis(), FocusContext.missing(context))
}

/** The Android permissions of a [Permission]; the first one decides whether it is granted. */
val Permission.android: Array<String>
  get() =
    when (this) {
      Permission.CONTACTS -> arrayOf(Manifest.permission.READ_CONTACTS)
      Permission.CALENDAR -> arrayOf(Manifest.permission.READ_CALENDAR)
      Permission.LOCATION -> arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION)
      // Android 12 and later grant fine location only with coarse location in the same request.
      Permission.WIFI -> arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
      Permission.BLUETOOTH -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) arrayOf(Manifest.permission.BLUETOOTH_CONNECT) else emptyArray()
    }

fun Context.granted(permission: Permission): Boolean = permission.android.firstOrNull()?.let { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED } ?: true
