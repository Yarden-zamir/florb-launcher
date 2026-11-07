package com.yardenzamir.florb

import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

/**
 * A small card at the bottom of the launcher after the add sheet added something (README R61): its name and Undo. It
 * goes away after [LayoutStore.UNDO_MS]. It has the colours of the launcher's menus and moves nothing under it.
 */
class UndoBar(context: Context) : LinearLayout(context) {
  private val text = TextView(context)
  private val button = TextView(context)
  private val hide = Runnable { fadeOut() }

  init {
    orientation = HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
    visibility = GONE
    elevation = dp(6).toFloat()
    setPadding(dp(18), dp(6), dp(6), dp(6))
    text.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
    text.maxLines = 1
    text.ellipsize = android.text.TextUtils.TruncateAt.END
    button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
    button.setTypeface(button.typeface, android.graphics.Typeface.BOLD)
    button.setPadding(dp(14), dp(10), dp(14), dp(10))
    button.text = context.getString(R.string.sheet_undo)
    addView(text, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))
    addView(button, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))
  }

  /** Shows [undo]; a tap on Undo calls [onUndo]. [light]: a light wallpaper, so a light card. */
  fun show(undo: LayoutStore.Undo, light: Boolean, bottomPx: Int, onUndo: (LayoutStore.Undo) -> Unit) {
    val ink = if (light) Color.parseColor("#1f1e1c") else Color.WHITE
    background = GradientDrawable().apply {
      cornerRadius = dp(22).toFloat()
      setColor(if (light) Color.parseColor("#f4f1ea") else Color.parseColor("#2a2927"))
    }
    text.setTextColor(ink)
    button.setTextColor(if (light) Color.parseColor("#3a63d6") else Color.parseColor("#8fb8ff"))
    text.text = undo.label
    button.setOnClickListener {
      fadeOut()
      onUndo(undo)
    }
    (layoutParams as? FrameLayout.LayoutParams)?.let { it.bottomMargin = bottomPx; layoutParams = it }
    removeCallbacks(hide)
    alpha = 0f
    visibility = VISIBLE
    animate().alpha(1f).setDuration(150).start()
    postDelayed(hide, LayoutStore.UNDO_MS)
  }

  private fun fadeOut() {
    removeCallbacks(hide)
    animate().alpha(0f).setDuration(150).withEndAction { visibility = GONE }.start()
  }

  private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
