package com.yardenzamir.florb

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

/**
 * What a [ProblemPane] shows (README R67): what failed, in plain words, and a button to Launcher settings, on a dark
 * card over the wallpaper. Never an empty screen.
 */
@SuppressLint("ViewConstructor")
class PaneProblemView(context: Context) : FrameLayout(context) {
  private val density = resources.displayMetrics.density
  private val title = text(20f, bold = true)
  private val body = text(15f, bold = false)

  init {
    val card =
      LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        val side = dp(24)
        setPadding(side, side, side, side)
        background =
          GradientDrawable().apply {
            cornerRadius = dp(22).toFloat()
            setColor(Color.argb(220, 30, 30, 34))
          }
        addView(title)
        addView(body, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply { topMargin = dp(12) })
        addView(
          Button(context).apply {
            text = context.getString(R.string.pane_problem_settings)
            setOnClickListener { context.startActivity(Intent(context, SettingsActivity::class.java)) }
          },
          LinearLayout.LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply { topMargin = dp(20) },
        )
      }
    val margin = dp(20)
    addView(card, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, Gravity.CENTER).apply { setMargins(margin, margin, margin, margin) })
  }

  fun show(pane: ProblemPane) {
    title.text = context.getString(R.string.pane_problem_title, pane.label)
    body.text = pane.problem
  }

  private fun text(sizeSp: Float, bold: Boolean): TextView =
    TextView(context).apply {
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
      if (bold) setTypeface(typeface, android.graphics.Typeface.BOLD)
    }

  private fun dp(value: Int): Int = (value * density).toInt()
}
