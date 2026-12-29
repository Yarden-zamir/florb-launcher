package com.yardenzamir.florb

import android.app.Activity
import android.content.pm.LauncherApps
import android.content.pm.LauncherApps.PinItemRequest
import android.os.Build
import android.os.Bundle
import android.widget.Toast
import androidx.annotation.RequiresApi
import com.yardenzamir.florb.apps.AppPlatform
import com.yardenzamir.florb.apps.ShortcutPin
import java.util.UUID
import org.json.JSONException

/**
 * An app asked to add something to the Home screen. Android asks only the default Home app.
 * - A widget (`requestPinAppWidget`) goes to the first Android widget pane when it fits (README R44); a toast says where
 *   it went or why not.
 * - A shortcut (`requestPinShortcut`, "Add to Home screen" of a browser, README R89) becomes a shortcut tile on Home,
 *   else on the first app grid of the map with room. The launcher shows it there, with Undo.
 * No screen of its own.
 */
class PinItemActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Guard.run("pinned item") {
      val request = getSystemService(LauncherApps::class.java).getPinItemRequest(intent)
      if (request != null && request.isValid) {
        when (request.requestType) {
          PinItemRequest.REQUEST_TYPE_APPWIDGET -> say(MainActivity.current?.acceptPinnedWidget(request) ?: getString(R.string.app_widgets_pin_not_running))
          PinItemRequest.REQUEST_TYPE_SHORTCUT -> addShortcut(request)
        }
      }
    }
    finish()
  }

  private fun say(text: String) = Toast.makeText(applicationContext, text, Toast.LENGTH_LONG).show()

  /** Accepts the shortcut only when it has a place, and stores the tile only when Android pinned the shortcut. */
  @RequiresApi(Build.VERSION_CODES.O)
  private fun addShortcut(request: PinItemRequest) {
    val shortcut = request.shortcutInfo ?: return
    // Android's own launcher keeps private apps off the Home screen too (README R90).
    if (AppPlatform.get(this).isPrivate(shortcut.userHandle)) return say(getString(R.string.pin_private))
    val label = (shortcut.shortLabel ?: shortcut.longLabel)?.toString().orEmpty().ifBlank { shortcut.id }
    val key = AppPlatform.get(this).keyOf(shortcut.`package`, shortcut.userHandle)
    val home = LauncherConfig.load(this).panes.filter { it.pane.kind == "grid" }.sortedBy { it.x != 0 || it.y != 0 }.map { it.id }
    var placed: ShortcutPin.Placed? = null
    try {
      LayoutStore.change(this, getString(R.string.sheet_added, label)) { root ->
        val all = root.getJSONObject("appData")
        val data = all.optJSONObject(Pane.LAUNCHER_ORIGIN)
        val place = ShortcutPin.place(data, home, "shortcut-${UUID.randomUUID()}", key, shortcut.id, label) ?: throw IllegalArgumentException(getString(R.string.pin_no_room))
        val next = BridgeMessages.applyWrite(data, BridgeMessages.Request.SetData(0, "pane:${place.paneId}", place.value), all.length())
        require(request.accept()) { getString(R.string.pin_expired) }
        all.put(Pane.LAUNCHER_ORIGIN, next)
        placed = place
      }
    } catch (error: IllegalArgumentException) {
      return say(getString(R.string.pin_failed, label, error.message))
    } catch (error: BridgeMessages.Refused) {
      return say(getString(R.string.pin_failed, label, error.message))
    } catch (error: JSONException) {
      return say(getString(R.string.pin_failed, label, getString(R.string.pin_unreadable)))
    }
    placed?.let { FlorbActionActivity.run(applicationContext, FlorbAction.Pane(it.paneId)) }
  }
}
