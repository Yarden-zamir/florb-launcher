package com.yardenzamir.florb

import android.accessibilityservice.AccessibilityService
import android.view.accessibility.AccessibilityEvent

/**
 * Locks the screen on a double tap of an empty Home area. Android offers this to apps only through an
 * accessibility service, which the person turns on in Settings. It reads no window content and gets no events.
 */
class LockService : AccessibilityService() {
  override fun onServiceConnected() {
    instance = this
  }

  override fun onUnbind(intent: android.content.Intent?): Boolean {
    instance = null
    return super.onUnbind(intent)
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit

  override fun onInterrupt() = Unit

  companion object {
    private var instance: LockService? = null

    /** Returns false when the person did not turn the service on. */
    fun lock(): Boolean = instance?.performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN) ?: false
  }
}
