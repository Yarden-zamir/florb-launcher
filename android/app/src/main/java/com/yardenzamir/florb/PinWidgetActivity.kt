package com.yardenzamir.florb

import android.app.Activity
import android.content.pm.LauncherApps
import android.os.Build
import android.os.Bundle
import android.widget.Toast

/**
 * An app asked to add one of its widgets to the Home screen (`AppWidgetManager.requestPinAppWidget`). Android asks only
 * the default Home app. The widget goes to the first Android widget pane when it fits (README R44); a toast says where
 * it went or why not. No screen of its own.
 */
class PinWidgetActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Guard.run("pinned widget") {
      val request = (getSystemService(LAUNCHER_APPS_SERVICE) as LauncherApps).getPinItemRequest(intent)
      if (request != null && request.isValid && request.requestType == LauncherApps.PinItemRequest.REQUEST_TYPE_APPWIDGET) {
        val text = MainActivity.current?.acceptPinnedWidget(request) ?: getString(R.string.app_widgets_pin_not_running)
        Toast.makeText(applicationContext, text, Toast.LENGTH_LONG).show()
      }
    }
    finish()
  }
}
