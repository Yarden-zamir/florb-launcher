package com.yardenzamir.florb

import android.os.Bundle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

/**
 * The launcher settings ("FlorbSettings" in `index.js`). [EXTRA_ICON_FOR] shows only the icon picker for that app (a
 * launcher pane asked for it).
 */
class SettingsActivity : ReactActivity() {
  override fun getMainComponentName(): String = "FlorbSettings"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
    object : DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled) {
      override fun getLaunchOptions(): Bundle =
        Bundle().apply {
          intent.getStringExtra(EXTRA_ICON_FOR)?.let { putString("iconFor", it) }
        }
    }

  companion object {
    const val EXTRA_ICON_FOR = "iconFor"
  }
}
