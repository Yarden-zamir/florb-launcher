package com.yardenzamir.florb

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/** "Add to Florb Launcher" in the share sheet: opens the settings with the shared web address. */
class ShareActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val text = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
    val url = text.split(" ", "\n", "\t").firstOrNull { SitePage.httpsHost(it.trim()) != null }?.trim()
    startActivity(
      Intent(this, SettingsActivity::class.java)
        .putExtra(SettingsActivity.EXTRA_ADD_SITE_URL, url ?: "")
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    )
    finish()
  }
}
