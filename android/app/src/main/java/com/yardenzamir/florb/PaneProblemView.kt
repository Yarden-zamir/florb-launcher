package com.yardenzamir.florb

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.yardenzamir.florb.apps.HomeRole

/**
 * What a [ProblemPane] shows (README R67): what failed, in plain words, and buttons to Launcher settings and to Android's
 * choice of the Home app, on a dark card over the wallpaper. Never an empty screen.
 */
@SuppressLint("ViewConstructor")
class PaneProblemView(context: Context, onRetry: () -> Unit) : FrameLayout(context) {
  private val title = text(20f).apply { setTypeface(typeface, android.graphics.Typeface.BOLD) }
  private val body = text(15f)
  private val retry = button(R.string.pane_problem_retry, onRetry)

  init {
    val card =
      LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(24), dp(24), dp(24), dp(24))
        addView(title)
        addView(body, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(12) })
        for (button in listOf(retry, button(R.string.pane_problem_settings) { openFlorbSettings(context) }, button(R.string.notice_change_home) { HomeRole.openSettings(context) })) {
          addView(button, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { topMargin = dp(12) })
        }
      }
    // Large text can make the card higher than the screen: the buttons stay in reach.
    val scroll =
      ScrollView(context).apply {
        background = GradientDrawable().apply {
          cornerRadius = dp(22).toFloat()
          setColor(Color.argb(220, 30, 30, 34))
        }
        addView(card)
      }
    addView(scroll, LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.CENTER).apply { setMargins(dp(20), dp(48), dp(20), dp(48)) })
  }

  fun show(pane: ProblemPane) {
    title.text = context.getString(R.string.pane_problem_title, pane.label)
    body.text = pane.problem
    retry.visibility = if (pane.retry) VISIBLE else GONE
  }

  private fun button(label: Int, run: () -> Unit) =
    Button(context).apply {
      setText(label)
      setOnClickListener { Guard.run("problem pane button") { run() } }
    }

  private fun text(sizeSp: Float) =
    TextView(context).apply {
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
    }
}
