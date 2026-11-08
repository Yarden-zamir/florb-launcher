package com.yardenzamir.florb

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.widget.LinearLayout
import android.widget.TextView

/** The notice of safe mode (README R80) at the top of Home, with "Try normal start". */
@SuppressLint("ViewConstructor")
class SafeModeNotice(context: Context, onRetry: () -> Unit) : LinearLayout(context) {
  init {
    orientation = VERTICAL
    elevation = dp(6).toFloat()
    setPadding(dp(18), dp(14), dp(18), dp(8))
    background = GradientDrawable().apply {
      cornerRadius = dp(22).toFloat()
      setColor(Color.parseColor("#2a2927"))
    }
    val message =
      TextView(context).apply {
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
        setTextColor(Color.WHITE)
        text = context.getString(R.string.safe_mode_notice)
      }
    val button =
      TextView(context).apply {
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
        setTypeface(typeface, android.graphics.Typeface.BOLD)
        setTextColor(Color.parseColor("#8fb8ff"))
        setPadding(dp(0), dp(10), dp(14), dp(10))
        text = context.getString(R.string.safe_mode_retry)
        setOnClickListener { onRetry() }
      }
    addView(message, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
    addView(button, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply { gravity = Gravity.END })
  }

  private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
