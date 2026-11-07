package com.yardenzamir.florb

import android.annotation.SuppressLint
import android.appwidget.AppWidgetHostView
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import kotlin.math.abs

/**
 * An Android widget pane (README R44): a full-width column of real widgets on the wallpaper, between the bars and above
 * the page dots. No WebView and no scroll view: [AppWidgets] refuses a widget that does not fit. A long press on an
 * empty part adds a widget; a long press on a widget opens its menu ([FlorbWidgetHostView]).
 *
 * [LauncherPager] leaves a swipe to a widget's list or grid that can scroll that way (`canScrollVertically`), and to a
 * stack of cards.
 */
@SuppressLint("ViewConstructor")
class AppWidgetPaneView(context: Context, pane: AppWidgetPane, private val actions: Actions) : FrameLayout(context) {

  interface Actions {
    /** A long press on an empty part of the pane. */
    fun add(view: AppWidgetPaneView)

    /** A tap on the place of a provider with no widget on this phone. */
    fun restore(view: AppWidgetPaneView, index: Int)

    /** A long press on that place. */
    fun placeholderMenu(view: AppWidgetPaneView, index: Int, anchor: View)

    /** The column changed its size: the widgets get their new sizes. */
    fun sizeChanged(view: AppWidgetPaneView)
  }

  /** One place of the column, in pixels. */
  sealed interface Item {
    val heightPx: Int

    data class Widget(val view: FlorbWidgetHostView, val widthPx: Int, override val heightPx: Int) : Item

    data class Placeholder(val text: String, override val heightPx: Int) : Item
  }

  var pane: AppWidgetPane = pane

  private val column = LinearLayout(context)
  private val emptyHint = TextView(context)
  /** Placeholders by column index, so a new render keeps the same views. */
  private val placeholders = mutableMapOf<Int, TextView>()
  private var barTop = 0
  private var barBottom = 0

  /** The height that the collapsed page dots cover above the navigation bar, in pixels ([PageDotsView.overlayHeight]). */
  var dotsHeight: Int = 0
    set(value) {
      if (field != value) {
        field = value
        applyPadding()
      }
    }

  init {
    setBackgroundColor(Color.TRANSPARENT)
    column.orientation = LinearLayout.VERTICAL
    column.gravity = Gravity.CENTER_HORIZONTAL
    addView(column, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    emptyHint.text = context.getString(R.string.app_widgets_empty)
    emptyHint.setTextColor(Color.WHITE)
    emptyHint.setShadowLayer(dp(4).toFloat(), 0f, dp(1).toFloat(), Color.argb(160, 0, 0, 0))
    emptyHint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
    emptyHint.gravity = Gravity.CENTER
    addView(emptyHint, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.CENTER))
    setOnLongClickListener {
      actions.add(this)
      true
    }
    ViewCompat.setOnApplyWindowInsetsListener(this) { _, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      if (bars.top != barTop || bars.bottom != barBottom) {
        barTop = bars.top
        barBottom = bars.bottom
        applyPadding()
      }
      insets
    }
    applyPadding()
  }

  private fun applyPadding() {
    // The widgets end above the collapsed dots, which float over the pane.
    column.setPadding(dp(SIDE_DP), barTop + dp(TOP_DP), dp(SIDE_DP), barBottom + dotsHeight)
  }

  /** The width of the column for a widget, in dp. Before the first layout: the window width. */
  fun columnWidthDp(): Int {
    val width = if (width > 0) width else resources.displayMetrics.widthPixels
    return toDp(width - 2 * dp(SIDE_DP))
  }

  /** The height of the column for widgets, in dp. Before the first layout: the window height. */
  fun columnHeightDp(): Int {
    val height = if (height > 0) height else resources.displayMetrics.heightPixels
    return toDp(height - column.paddingTop - column.paddingBottom)
  }

  /** Shows [items] top to bottom. Views that stay keep their place; only what changed moves. */
  fun show(items: List<Item>) {
    val wanted =
      items.mapIndexed { index, item ->
        val view =
          when (item) {
            is Item.Widget -> item.view
            is Item.Placeholder -> placeholder(index).also { it.text = item.text }
          }
        val width = if (item is Item.Widget) item.widthPx else LinearLayout.LayoutParams.MATCH_PARENT
        view to LinearLayout.LayoutParams(width, item.heightPx).also { it.topMargin = if (index == 0) 0 else dp(AppWidgetSlots.GAP_DP) }
      }
    val keep = wanted.map { it.first }.toSet()
    for (index in column.childCount - 1 downTo 0) {
      if (column.getChildAt(index) !in keep) column.removeViewAt(index)
    }
    placeholders.keys.retainAll(items.indices.filter { items[it] is Item.Placeholder }.toSet())
    wanted.forEachIndexed { index, (view, params) ->
      if (column.getChildAt(index) !== view) {
        (view.parent as? android.view.ViewGroup)?.removeView(view)
        column.addView(view, index, params)
      } else {
        val old = view.layoutParams as LinearLayout.LayoutParams
        if (old.width != params.width || old.height != params.height || old.topMargin != params.topMargin) view.layoutParams = params
      }
    }
    emptyHint.visibility = if (items.isEmpty()) VISIBLE else GONE
  }

  private fun placeholder(index: Int): TextView =
    placeholders.getOrPut(index) {
      TextView(context).apply {
        gravity = Gravity.CENTER
        setTextColor(Color.WHITE)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
        setPadding(dp(16), 0, dp(16), 0)
        background = GradientDrawable().apply {
          cornerRadius = dp(20).toFloat()
          setColor(Color.argb(90, 0, 0, 0))
          setStroke(dp(1), Color.argb(120, 255, 255, 255))
        }
        setOnClickListener { actions.restore(this@AppWidgetPaneView, index) }
        setOnLongClickListener {
          actions.placeholderMenu(this@AppWidgetPaneView, index, it)
          true
        }
      }
    }

  /** A pane added after the window got its insets hears no dispatch on its own: ask for one. */
  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    ViewCompat.requestApplyInsets(this)
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    // After this layout pass: a size change asks for another layout.
    post { actions.sizeChanged(this) }
  }

  fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

  private fun toDp(px: Int): Int = (px / resources.displayMetrics.density).toInt()

  companion object {
    const val SIDE_DP = 8
    const val TOP_DP = 8
  }
}

/**
 * A widget in the column. A long press anywhere on it (like Launcher3's `CheckLongPressHelper`) takes the touch from the
 * widget's own views, so a button under the finger does not fire, and calls [onLongPress].
 */
@SuppressLint("ViewConstructor")
class FlorbWidgetHostView(context: Context) : AppWidgetHostView(context) {
  var onLongPress: ((FlorbWidgetHostView) -> Unit)? = null
  /** The size last sent to the widget, in dp, so it gets a new size only on a change. */
  var sentSize: Pair<Int, Int>? = null
  private val slop = ViewConfiguration.get(context).scaledTouchSlop
  private var downX = 0f
  private var downY = 0f
  private var longPressed = false
  /** True from a touch down until it moves, lifts or ends. */
  private var waiting = false
  private val check = Runnable {
    if (isAttachedToWindow && waiting) {
      longPressed = true
      performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
      parent?.requestDisallowInterceptTouchEvent(true)
      onLongPress?.invoke(this)
    }
  }
  override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        longPressed = false
        waiting = true
        downX = event.x
        downY = event.y
        postDelayed(check, ViewConfiguration.getLongPressTimeout().toLong())
      }
      MotionEvent.ACTION_MOVE -> if (abs(event.x - downX) > slop || abs(event.y - downY) > slop) cancelCheck()
      MotionEvent.ACTION_POINTER_DOWN,
      MotionEvent.ACTION_UP,
      MotionEvent.ACTION_CANCEL -> cancelCheck()
    }
    // After a long press the rest of the gesture is ours: the widget's views get ACTION_CANCEL.
    return longPressed
  }

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    // Same checks when no child of the widget took the touch. The down already went through onInterceptTouchEvent.
    if (event.actionMasked != MotionEvent.ACTION_DOWN) onInterceptTouchEvent(event)
    if (event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL) longPressed = false
    // Take every touch on the widget, so a long press on it never reaches the pane's own long press (add a widget).
    return true
  }

  private fun cancelCheck() {
    waiting = false
    removeCallbacks(check)
  }

  override fun onDetachedFromWindow() {
    cancelCheck()
    super.onDetachedFromWindow()
  }
}
