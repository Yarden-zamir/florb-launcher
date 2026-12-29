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
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.yardenzamir.florb.apps.HomeRole

/**
 * A native card at the top of the launcher, below the status bar: safe mode (README R80), and the way to the settings
 * when the panes give none (README R67). It needs no launcher page. Every card can open Florb's settings and Android's
 * choice of the Home app; [actions] come before those two.
 */
@SuppressLint("ViewConstructor")
class NoticeCard(context: Context, text: Int, actions: List<Pair<Int, () -> Unit>>) : LinearLayout(context) {
  init {
    orientation = VERTICAL
    elevation = dp(6).toFloat()
    setPadding(dp(18), dp(14), dp(10), dp(6))
    background = GradientDrawable().apply {
      cornerRadius = dp(22).toFloat()
      setColor(Color.parseColor("#2a2927"))
    }
    val message =
      TextView(context).apply {
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
        setTextColor(Color.WHITE)
        setText(text)
      }
    addView(message, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
    val ways = listOf(R.string.pane_problem_settings to { openFlorbSettings(context) }, R.string.notice_change_home to { HomeRole.openSettings(context) })
    for ((label, run) in actions + ways) {
      val button =
        Button(context, null, android.R.attr.borderlessButtonStyle).apply {
          setText(label)
          isAllCaps = false
          setTextColor(Color.parseColor("#8fb8ff"))
          setOnClickListener { Guard.run("notice button") { run() } }
        }
      // One below the other: large text never cuts a label.
      addView(button, LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { gravity = Gravity.END })
    }
    layoutParams = FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.TOP)
    // TalkBack reads the card when it opens.
    ViewCompat.setAccessibilityPaneTitle(this, context.getString(text))
    ViewCompat.setOnApplyWindowInsetsListener(this) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      view.layoutParams = (view.layoutParams as FrameLayout.LayoutParams).apply { setMargins(bars.left + dp(16), bars.top + dp(8), bars.right + dp(16), 0) }
      insets
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    ViewCompat.requestApplyInsets(this)
  }
}
