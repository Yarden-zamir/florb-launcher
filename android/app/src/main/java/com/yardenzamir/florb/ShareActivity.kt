package com.yardenzamir.florb

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/** "Add to Florb Launcher" in the share sheet: the add sheet (README R61) over the app that shared, with the first https address of the text. */
class ShareActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val text = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty().take(FlorbActions.URI_LIMIT * 4)
    val url = text.split(" ", "\n", "\t").map { it.trim() }.firstOrNull(BridgeMessages::isHttpsAddress)
    startActivity(SheetActivity.intent(this, SheetActivity.Mode.ADD_SITE, url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    finish()
    @Suppress("DEPRECATION") overridePendingTransition(0, 0)
  }
}
