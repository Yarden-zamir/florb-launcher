package com.yardenzamir.florb

import android.annotation.SuppressLint
import android.appwidget.AppWidgetHostView
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.drawable.Drawable
import android.graphics.drawable.DrawableContainer
import android.graphics.drawable.DrawableWrapper
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.os.Build
import android.os.Bundle
import android.util.SizeF
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.widget.FrameLayout
import android.widget.PopupMenu
import android.widget.RemoteViews
import android.widget.ScrollView
import android.widget.TextView
import androidx.annotation.RequiresApi
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.yardenzamir.florb.AppWidgetGrid.Handle
import com.yardenzamir.florb.AppWidgetGrid.Limits
import java.util.Collections
import java.util.WeakHashMap
import kotlin.math.abs
import kotlin.math.hypot

/**
 * An Android widget pane (README R44, R59): real widgets on a cell grid on the wallpaper, between the bars and above
 * the page dots. The cell size comes from the size of this view, so it lays out at any size. More rows than one screen
 * holds scroll.
 *
 * A long press on an empty cell adds a widget there. A long press on a box lifts it and opens its menu; a move then
 * drags it to free cells, with a drop place in its final shape. Resize in the menu shows a frame with handles on its
 * sides and corners that snap to cells. A box of several widgets is a stack: a side swipe shows the next one.
 *
 * [LauncherPager] leaves a swipe to a widget's list or grid that can scroll that way (`canScrollVertically`), to the
 * grid when it scrolls, and to a stack that has a card that way.
 */
@SuppressLint("ViewConstructor")
class AppWidgetPaneView(context: Context, pane: AppWidgetPane, private val actions: Actions) : FrameLayout(context) {

  interface Actions {
    /** A long press on the empty cell [col], [row], after the haptic: shows the widget list or a notice, never nothing. */
    fun addAt(view: AppWidgetPaneView, col: Int, row: Int)

    /** A tap on card [card] of box [boxId], which has no widget on this phone. */
    fun restore(view: AppWidgetPaneView, boxId: String, card: Int)

    /** A long press on box [boxId], which shows card [card]. Returns the menu, which closes when a drag starts. */
    fun boxMenu(view: AppWidgetPaneView, boxId: String, card: Int, anchor: View): PopupMenu?

    /** The person dropped or resized box [boxId] at [span], a free place. False: it stays where it was. */
    fun place(view: AppWidgetPaneView, boxId: String, span: Span): Boolean

    /** The spans that box [boxId] may take, or null when it does not resize. */
    fun limits(view: AppWidgetPaneView, boxId: String): Limits?

    /** Box [boxId] shows at [span] while the person resizes it: its widgets get the new size. */
    fun resizing(view: AppWidgetPaneView, boxId: String, span: Span)

    /** The pane changed its size: the widgets get their new sizes. */
    fun sizeChanged(view: AppWidgetPaneView)

    /** The grid's part of the pane measured [widthPx] × [heightPx] at its home (not in a mini pane), for the widget report. */
    fun measuredAtHome(view: AppWidgetPaneView, widthPx: Int, heightPx: Int)
  }

  /** What one box shows. */
  data class BoxContent(val id: String, val span: Span, val cards: List<CardContent>, val radiusPx: Float)

  sealed interface CardContent {
    data class Widget(val view: FlorbWidgetHostView) : CardContent

    data class Placeholder(val text: String) : CardContent
  }

  var pane: AppWidgetPane = pane
    set(value) {
      val old = field.grid
      field = value
      // A new cell count, gap or margin moves every box.
      if (old.copy(boxes = emptyList(), background = null) != value.grid.copy(boxes = emptyList(), background = null)) requestLayout()
      if (old.background != value.grid.background) applyBackground()
    }

  /** The wallpaper is light: the card background ([PaneBackground.Card]) is light too, as the mini pane's card. */
  var lightWallpaper: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      applyBackground()
    }

  /** True while the mini pane shows this pane: its size then is the card's, not its home's. */
  var inMiniPane: Boolean = false

  private val scroll = ScrollView(context)
  private val layer = GridLayer(context)
  private val overlay = EditOverlay(context)
  private val emptyHint = TextView(context)
  private val boxViews = mutableMapOf<String, BoxView>()
  private var barTop = 0
  private var barBottom = 0
  private val slop = ViewConfiguration.get(context).scaledTouchSlop
  private var menu: PopupMenu? = null

  /** The height that the collapsed page dots cover above the navigation bar, in pixels ([PageDotsView.overlayHeight]). */
  var dotsHeight: Int = 0
    set(value) {
      if (field != value) {
        field = value
        applyInsets()
      }
    }

  /**
   * True while a portal shows this pane (README R68): the grid page around it owns the long press (the portal's menu),
   * so a long press here neither lifts a box nor adds a widget. Open the pane as a mini pane to change its widgets.
   */
  var inPortal: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      // A resize that a mini pane left open ends here: a portal shows no resize frame (README R68).
      if (value) endEditing()
      layer.isLongClickable = !value
      emptyHint.text = context.getString(if (value) R.string.app_widgets_empty_portal else R.string.app_widgets_empty)
    }

  /** A long press holds a box: it follows the finger once the finger moves. */
  private class Lift(val box: BoxView, val downX: Float, val downY: Float, val scrollY: Int) {
    var dragging = false
    var target: Span? = null
  }

  /** The resize frame of one box, and the handle that the finger holds. */
  private class Resize(val boxId: String, val limits: Limits, var span: Span) {
    var handle: Handle? = null
    var start: Span = span
    var downX = 0f
    var downY = 0f
    var dx = 0f
    var dy = 0f
  }

  private var lift: Lift? = null
  private var resize: Resize? = null

  init {
    applyBackground()
    scroll.isFillViewport = true
    scroll.overScrollMode = OVER_SCROLL_NEVER
    scroll.isVerticalScrollBarEnabled = false
    scroll.clipToPadding = false
    layer.addView(overlay)
    scroll.addView(layer, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
    addView(scroll, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    emptyHint.text = context.getString(R.string.app_widgets_empty)
    emptyHint.setTextColor(Color.WHITE)
    emptyHint.setShadowLayer(dp(4f), 0f, dp(1f), Color.argb(160, 0, 0, 0))
    emptyHint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
    emptyHint.gravity = Gravity.CENTER
    addView(emptyHint, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.CENTER))
    layer.setOnLongClickListener {
      // View gives the long-press haptic when this returns true, so true only with a result: [Actions.addAt] always
      // shows the widget list or a notice. A long press next to a box or in a margin with no free cell does nothing.
      val cell = pane.grid.emptyCellAt(layer.metrics, layer.downX, layer.downY) ?: return@setOnLongClickListener false
      actions.addAt(this, cell.first, cell.second)
      true
    }
    ViewCompat.setOnApplyWindowInsetsListener(this) { _, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      if (bars.top != barTop || bars.bottom != barBottom) {
        barTop = bars.top
        barBottom = bars.bottom
        applyInsets()
      }
      insets
    }
    applyInsets()
  }

  /** README R73: the pane's background under the whole pane, also under the bars. */
  private fun applyBackground() {
    setBackgroundColor(
      when (val background = pane.grid.background) {
        null -> Color.TRANSPARENT
        PaneBackground.Card -> if (lightWallpaper) MiniPane.LIGHT_CARD else MiniPane.DARK_CARD
        is PaneBackground.Color -> background.argb
      }
    )
  }

  private fun applyInsets() {
    // The grid ends above the collapsed dots, which float over the pane. Rows past the screen scroll under the bars.
    scroll.setPadding(0, barTop, 0, barBottom + dotsHeight)
    requestLayout()
  }

  /** The cell sizes in pixels for the current grid and size. Before the first layout: the window size. */
  val metrics: AppWidgetGrid.Metrics
    get() = metricsFor(if (width > 0) width else resources.displayMetrics.widthPixels, if (height > 0) height else resources.displayMetrics.heightPixels)

  private fun metricsFor(width: Int, height: Int): AppWidgetGrid.Metrics {
    val grid = pane.grid
    return AppWidgetGrid.Metrics.of(width.toFloat(), (height - barTop - barBottom - dotsHeight).toFloat(), grid.columns, grid.screenRows, dp(grid.gapDp.toFloat()), dp(grid.marginDp.toFloat()))
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    val width = MeasureSpec.getSize(widthMeasureSpec)
    val height = MeasureSpec.getSize(heightMeasureSpec)
    layer.metrics = metricsFor(width, height)
    if (!inMiniPane && width > 0 && height > 0) actions.measuredAtHome(this, width, height - barTop - barBottom - dotsHeight)
    layer.rows = pane.grid.rows
    layer.fillsScreen = pane.grid.rows == pane.grid.screenRows
    super.onMeasure(widthMeasureSpec, heightMeasureSpec)
  }

  /** Shows [boxes]. Views that stay keep their place and their stack card; only what changed moves. */
  fun show(boxes: List<BoxContent>) {
    val ids = boxes.map { it.id }.toSet()
    for ((id, view) in boxViews.toMap()) {
      if (id !in ids) {
        layer.removeView(view)
        boxViews.remove(id)
      }
    }
    for (content in boxes) {
      val view = boxViews.getOrPut(content.id) { BoxView(context, content.id).also { layer.addView(it, layer.childCount - 1, GridLayer.Params(content.span)) } }
      view.radius = content.radiusPx
      view.setCards(content.cards)
      // A box that the person holds keeps the place that the gesture gives it.
      if (lift?.box !== view && resize?.boxId != content.id) layer.setSpan(view, content.span)
    }
    resize?.let { state -> if (state.boxId !in ids) endResize() }
    emptyHint.visibility = if (boxes.isEmpty()) VISIBLE else GONE
    overlay.invalidate()
  }

  /** Shows card [card] of box [boxId], for example a widget that the person just added to a stack. */
  fun showCard(boxId: String, card: Int) {
    boxViews[boxId]?.select(card)
  }

  /** Shows the resize frame of box [boxId] (README R59). */
  fun startResize(boxId: String) {
    val limits = actions.limits(this, boxId) ?: return
    val box = pane.grid.box(boxId) ?: return
    resize = Resize(boxId, limits, box.span)
    overlay.invalidate()
  }

  private fun endResize() {
    resize = null
    overlay.invalidate()
  }

  /**
   * Ends a resize and keeps the current size (README R59). True when a resize was open, so a tap outside a mini pane
   * card or Back ends the resize first and does nothing else. A drag ends when the finger lifts; the box menu closes
   * on its own on a tap outside it or Back.
   */
  fun endEditing(): Boolean {
    if (resize == null) return false
    endResize()
    return true
  }

  // --- Touches ----------------------------------------------------------------------------------------------------

  /** The point of a screen position in the grid layer, which scrolls. */
  private fun inLayer(rawX: Float, rawY: Float): Pair<Float, Float> {
    val location = IntArray(2)
    layer.getLocationOnScreen(location)
    return rawX - location[0] to rawY - location[1]
  }

  override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
    val state = resize ?: return false
    if (event.actionMasked != MotionEvent.ACTION_DOWN) return state.handle != null
    val (x, y) = inLayer(event.rawX, event.rawY)
    val handle = handleAt(state, x, y)
    if (handle == null) {
      // A touch on the box goes to the box: a long press moves it, a tap ends the resize. Any other touch ends it here.
      if (onBox(state, x, y)) return false
      endResize()
      return true
    }
    parent?.requestDisallowInterceptTouchEvent(true)
    state.handle = handle
    state.start = state.span
    state.downX = event.rawX
    state.downY = event.rawY
    state.dx = 0f
    state.dy = 0f
    return true
  }

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    val state = resize ?: return super.onTouchEvent(event)
    val handle = state.handle ?: return true
    when (event.actionMasked) {
      MotionEvent.ACTION_MOVE -> {
        state.dx = event.rawX - state.downX
        state.dy = event.rawY - state.downY
        val grid = pane.grid
        val next = AppWidgetGrid.resize(state.start, handle, state.dx, state.dy, layer.metrics, state.limits, grid.columns, grid.rows)
        if (next != state.span && grid.fits(next, state.boxId)) {
          state.span = next
          boxViews[state.boxId]?.let { layer.setSpan(it, next) }
          performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
          actions.resizing(this, state.boxId, next)
        }
        overlay.invalidate()
      }
      MotionEvent.ACTION_UP,
      MotionEvent.ACTION_CANCEL -> {
        state.handle = null
        if (state.span != state.start && !actions.place(this, state.boxId, state.span)) {
          state.span = state.start
          boxViews[state.boxId]?.let { layer.setSpan(it, state.start) }
          actions.resizing(this, state.boxId, state.start)
        }
        overlay.invalidate()
      }
    }
    return true
  }

  /** True when the touch is on the box in the frame. */
  private fun onBox(state: Resize, x: Float, y: Float): Boolean {
    val box = layer.metrics.box(state.span)
    return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
  }

  /** The handles that the frame shows: only the axes on which the widget resizes. */
  private fun handles(limits: Limits): List<Handle> =
    Handle.entries.filter { (!it.horizontal || limits.minW < limits.maxW) && (!it.vertical || limits.minH < limits.maxH) }

  private fun handlePoint(box: RectF, handle: Handle): Pair<Float, Float> =
    (if (handle.left) box.left else if (handle.right) box.right else box.centerX()) to (if (handle.top) box.top else if (handle.bottom) box.bottom else box.centerY())

  private fun handleAt(state: Resize, x: Float, y: Float): Handle? {
    val box = frameRect(state)
    return handles(state.limits)
      .map { it to handlePoint(box, it).let { (hx, hy) -> hypot(x - hx, y - hy) } }
      .filter { it.second <= dp(HANDLE_HIT_DP) }
      .minByOrNull { it.second }
      ?.first
  }

  /** The frame: the box of its span, with the edges that the finger holds following the finger within the limits. */
  private fun frameRect(state: Resize): RectF {
    val metrics = layer.metrics
    val box = metrics.box(state.span)
    val rect = RectF(box.left.toFloat(), box.top.toFloat(), box.right.toFloat(), box.bottom.toFloat())
    val handle = state.handle ?: return rect
    val start = metrics.box(state.start)
    val limits = state.limits
    if (handle.right) rect.right = (start.right + state.dx).coerceIn(start.left + metrics.width(limits.minW), minOf(start.left + metrics.width(limits.maxW), layer.width - metrics.margin))
    if (handle.left) rect.left = (start.left + state.dx).coerceIn(maxOf(start.right - metrics.width(limits.maxW), metrics.margin), start.right - metrics.width(limits.minW))
    if (handle.bottom) rect.bottom = (start.bottom + state.dy).coerceIn(start.top + metrics.height(limits.minH), minOf(start.top + metrics.height(limits.maxH), layer.height - metrics.margin))
    if (handle.top) rect.top = (start.top + state.dy).coerceIn(maxOf(start.bottom - metrics.height(limits.maxH), metrics.margin), start.bottom - metrics.height(limits.minH))
    return rect
  }

  /** A long press on [box]: it lifts and its menu opens. */
  private fun onBoxLongPress(box: BoxView, rawX: Float, rawY: Float) {
    resize?.let { if (it.boxId != box.boxId) endResize() }
    lift = Lift(box, rawX, rawY, scroll.scrollY)
    box.animate().scaleX(LIFT_SCALE).scaleY(LIFT_SCALE).setDuration(LIFT_MS).start()
    box.translationZ = dp(8f)
    menu = actions.boxMenu(this, box.boxId, box.index, box)
    overlay.invalidate()
  }

  private fun onBoxMove(rawX: Float, rawY: Float) {
    val state = lift ?: return
    if (!state.dragging) {
      if (hypot(rawX - state.downX, rawY - state.downY) < slop) return
      state.dragging = true
      menu?.dismiss()
      menu = null
      endResize()
    }
    lastRawX = rawX
    lastRawY = rawY
    follow(state, rawX, rawY)
    autoScroll(rawY)
  }

  private fun follow(state: Lift, rawX: Float, rawY: Float) {
    val box = state.box
    box.translationX = rawX - state.downX
    box.translationY = rawY - state.downY + (scroll.scrollY - state.scrollY)
    val span = (box.layoutParams as GridLayer.Params).span
    val grid = pane.grid
    val (col, row) = layer.metrics.snap(box.left + box.translationX, box.top + box.translationY, span.w, span.h, grid.columns, grid.rows)
    val target = Span(col, row, span.w, span.h)
    if (target != state.target) {
      state.target = target
      overlay.invalidate()
    }
  }

  private fun onBoxUp(cancelled: Boolean) {
    val state = lift ?: return
    lift = null
    removeCallbacks(scroller)
    val box = state.box
    val target = state.target
    val from = (box.layoutParams as GridLayer.Params).span
    if (!cancelled && state.dragging && target != null && target != from && pane.grid.fits(target, box.boxId) && actions.place(this, box.boxId, target)) {
      // The box moves to its new cells now; the translation keeps it under the finger, then it glides into place.
      val old = layer.metrics.box(from)
      val new = layer.metrics.box(target)
      layer.setSpan(box, target)
      box.translationX += old.left - new.left
      box.translationY += old.top - new.top
    }
    box.animate().translationX(0f).translationY(0f).scaleX(1f).scaleY(1f).setDuration(DROP_MS).withEndAction { box.translationZ = 0f }.start()
    overlay.invalidate()
  }

  private var lastRawX = 0f
  private var lastRawY = 0f

  /** While a box is near the top or the bottom of a grid that scrolls, the grid scrolls under it. */
  private val scroller =
    object : Runnable {
      override fun run() {
        val state = lift ?: return
        val step = scrollStep(lastRawY)
        if (step == 0 || !scroll.canScrollVertically(step)) return
        scroll.scrollBy(0, step)
        follow(state, lastRawX, lastRawY)
        postOnAnimation(this)
      }
    }

  private fun autoScroll(rawY: Float) {
    removeCallbacks(scroller)
    if (scrollStep(rawY) != 0) postOnAnimation(scroller)
  }

  private fun scrollStep(rawY: Float): Int {
    val location = IntArray(2)
    scroll.getLocationOnScreen(location)
    val top = location[1] + scroll.paddingTop
    val bottom = location[1] + scroll.height - scroll.paddingBottom
    val edge = dp(EDGE_DP)
    return when {
      rawY < top + edge -> -dp(SCROLL_STEP_DP).toInt()
      rawY > bottom - edge -> dp(SCROLL_STEP_DP).toInt()
      else -> 0
    }
  }

  /** A pane added after the window got its insets hears no dispatch on its own: ask for one. */
  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    ViewCompat.requestApplyInsets(this)
  }

  /** The pane moves to another place (a mini pane card closes or opens): a resize does not follow it there. */
  override fun onDetachedFromWindow() {
    endResize()
    super.onDetachedFromWindow()
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    // After this layout pass: a size change asks for another layout.
    post { actions.sizeChanged(this) }
  }

  fun dp(value: Float): Float = value * resources.displayMetrics.density

  // --- Views ------------------------------------------------------------------------------------------------------

  /** Lays out boxes on their cells ([metrics], set by the pane before each measure) and the edit overlay on top. */
  private class GridLayer(context: Context) : ViewGroup(context) {
    class Params(var span: Span) : ViewGroup.LayoutParams(0, 0)

    var metrics = AppWidgetGrid.Metrics(1f, 1f, 0f, 0f)
    var rows = 1
    /** True when all rows fit on one screen: the layer takes the screen height exactly, so nothing scrolls. */
    var fillsScreen = true
    /** The last touch down, for a long press on an empty cell. */
    var downX = 0f
    var downY = 0f

    fun setSpan(view: View, span: Span) {
      val params = view.layoutParams as Params
      if (params.span != span) {
        params.span = span
        view.requestLayout()
        requestLayout()
      }
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
      val width = MeasureSpec.getSize(widthMeasureSpec)
      // All rows on one screen: never a pixel more than the screen, so nothing scrolls (the scroll view fills the rest).
      val content = metrics.contentHeight(rows).let { if (fillsScreen) kotlin.math.floor(it) else kotlin.math.ceil(it) }.toInt()
      val height = if (MeasureSpec.getMode(heightMeasureSpec) == MeasureSpec.EXACTLY) maxOf(MeasureSpec.getSize(heightMeasureSpec), content) else content
      for (index in 0 until childCount) {
        val child = getChildAt(index)
        val params = child.layoutParams
        if (params is Params) {
          val box = metrics.box(params.span)
          child.measure(MeasureSpec.makeMeasureSpec(box.width, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(box.height, MeasureSpec.EXACTLY))
        } else {
          child.measure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY))
        }
      }
      setMeasuredDimension(width, height)
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
      for (index in 0 until childCount) {
        val child = getChildAt(index)
        val params = child.layoutParams
        if (params is Params) {
          val box = metrics.box(params.span)
          child.layout(box.left, box.top, box.right, box.bottom)
        } else {
          child.layout(0, 0, child.measuredWidth, child.measuredHeight)
        }
      }
    }

    override fun generateLayoutParams(params: ViewGroup.LayoutParams): ViewGroup.LayoutParams = params as? Params ?: ViewGroup.LayoutParams(params)

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
      if (event.actionMasked == MotionEvent.ACTION_DOWN) {
        downX = event.x
        downY = event.y
      }
      return super.onTouchEvent(event)
    }
  }

  /** Draws the cells, the drop place of a dragged box and the resize frame with its handles, over the boxes. */
  private inner class EditOverlay(context: Context) : View(context) {
    private val cellPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(28, 255, 255, 255) }
    private val dropFill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(26, 255, 255, 255) }
    private val dropStroke =
      Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = dp(2f)
        color = Color.argb(90, 255, 255, 255)
      }
    private val blockedStroke = Paint(dropStroke).apply { pathEffect = DashPathEffect(floatArrayOf(dp(6f), dp(5f)), 0f) }
    private val framePaint =
      Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = dp(3f)
        color = Color.argb(200, 255, 255, 255)
        setShadowLayer(dp(4f), 0f, dp(1f), Color.argb(60, 0, 0, 0))
      }
    private val handlePaint =
      Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = dp(7f)
        strokeCap = Paint.Cap.ROUND
        color = Color.WHITE
        setShadowLayer(dp(4f), 0f, dp(2f), Color.argb(90, 0, 0, 0))
      }

    override fun onDraw(canvas: Canvas) {
      val dragging = lift?.dragging == true
      val state = resize
      if (!dragging && state == null) return
      val grid = pane.grid
      val metrics = layer.metrics
      val radius = dp(CELL_RADIUS_DP)
      // The cells show only where no box is: the box that the finger holds leaves its cells free.
      val held = lift?.box?.boxId ?: resize?.boxId
      val covered = grid.boxes.filter { it.id != held }.map { it.span }
      for (row in 0 until grid.rows) {
        for (col in 0 until grid.columns) {
          val cell = Span(col, row, 1, 1)
          if (covered.any { it.overlaps(cell) }) continue
          val box = metrics.box(cell)
          canvas.drawRoundRect(box.left.toFloat(), box.top.toFloat(), box.right.toFloat(), box.bottom.toFloat(), radius, radius, cellPaint)
        }
      }
      lift?.takeIf { it.dragging }?.let { drop ->
        val target = drop.target ?: return@let
        // The drop place has the box's own shape: its cells and its corner radius (README R51).
        val box = metrics.box(target)
        val corner = maxOf(drop.box.radius, radius)
        val rect = RectF(box.left.toFloat(), box.top.toFloat(), box.right.toFloat(), box.bottom.toFloat())
        val free = grid.fits(target, drop.box.boxId)
        if (free) canvas.drawRoundRect(rect, corner, corner, dropFill)
        canvas.drawRoundRect(rect, corner, corner, if (free) dropStroke else blockedStroke)
      }
      state?.let { drawFrame(canvas, it) }
    }

    /** The frame of the web grid's resize (README R51): a white outline, arcs at the corners and bars on the sides. */
    private fun drawFrame(canvas: Canvas, state: Resize) {
      val rect = frameRect(state)
      val corner = maxOf(boxViews[state.boxId]?.radius ?: 0f, dp(CELL_RADIUS_DP))
      canvas.drawRoundRect(rect, corner, corner, framePaint)
      val out = dp(4f)
      val arc = dp(26f)
      val bar = dp(14f)
      for (handle in handles(state.limits)) {
        val (x, y) = handlePoint(rect, handle)
        if (handle.horizontal && handle.vertical) {
          val dx = if (handle.left) -out else out
          val dy = if (handle.top) -out else out
          val oval = RectF(x + dx - arc, y + dy - arc, x + dx + arc, y + dy + arc)
          // The arc hugs the corner on the outside: a quarter circle centred one arc radius inside the corner.
          oval.offset(if (handle.left) arc else -arc, if (handle.top) arc else -arc)
          val start = when (handle) {
            Handle.TOP_LEFT -> 180f
            Handle.TOP_RIGHT -> 270f
            Handle.BOTTOM_RIGHT -> 0f
            else -> 90f
          }
          canvas.drawArc(oval, start, 90f, false, handlePaint)
        } else if (handle.horizontal) {
          val hx = x + if (handle.left) -out else out
          canvas.drawLine(hx, y - bar, hx, y + bar, handlePaint)
        } else {
          val hy = y + if (handle.top) -out else out
          canvas.drawLine(x - bar, hy, x + bar, hy, handlePaint)
        }
      }
    }
  }

  /**
   * One box: its cards (a widget, a "Tap to add … again" place, or a stack of them), clipped to its corner radius.
   * A long press anywhere on it (like Launcher3's `CheckLongPressHelper`) takes the touch from the widget's own views,
   * so a button under the finger does not fire, and lifts the box. A side swipe on a stack shows the next card.
   */
  private inner class BoxView(context: Context, val boxId: String) : FrameLayout(context) {
    var index = 0
      private set
    private var cards: List<View> = emptyList()
    private val placeholders = mutableMapOf<Int, TextView>()
    private var downX = 0f
    private var downY = 0f
    private var downRawX = 0f
    private var downRawY = 0f
    private var longPressed = false
    private var swiping = false
    /** True from a touch down until it moves, lifts or ends. */
    private var waiting = false
    private var velocity: VelocityTracker? = null
    private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { setShadowLayer(dp(2f), 0f, dp(0.5f), Color.argb(120, 0, 0, 0)) }

    var radius: Float = 0f
      set(value) {
        if (field == value) return
        field = value
        clipToOutline = value > 0f
        invalidateOutline()
      }

    private val check = Runnable {
      if (isAttachedToWindow && waiting) {
        waiting = false
        longPressed = true
        performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
        parent?.requestDisallowInterceptTouchEvent(true)
        onBoxLongPress(this, downRawX, downRawY)
      }
    }

    init {
      outlineProvider =
        object : ViewOutlineProvider() {
          override fun getOutline(view: View, outline: Outline) = outline.setRoundRect(0, 0, view.width, view.height, radius)
        }
      setWillNotDraw(false)
      // A lifted box rises above the others, with no shadow: the box outline is not the widget's shape.
      if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) {
        outlineAmbientShadowColor = Color.TRANSPARENT
        outlineSpotShadowColor = Color.TRANSPARENT
      }
    }

    fun setCards(contents: List<CardContent>) {
      val views =
        contents.mapIndexed { place, content ->
          when (content) {
            is CardContent.Widget -> content.view
            is CardContent.Placeholder -> placeholder(place).also { it.text = content.text }
          }
        }
      placeholders.keys.retainAll(contents.indices.filter { contents[it] is CardContent.Placeholder }.toSet())
      if (views != cards) {
        for (index in childCount - 1 downTo 0) if (getChildAt(index) !in views) removeViewAt(index)
        views.forEach { view ->
          if (view.parent !== this) {
            (view.parent as? ViewGroup)?.removeView(view)
            addView(view, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
          }
        }
        cards = views
      }
      index = index.coerceIn(0, maxOf(cards.size - 1, 0))
      showCard(0f)
    }

    fun select(card: Int) {
      index = card.coerceIn(0, maxOf(cards.size - 1, 0))
      showCard(0f)
    }

    /** Shows card [index], moved by [offset] pixels, with the next card beside it while a swipe runs. */
    private fun showCard(offset: Float) {
      cards.forEachIndexed { place, view ->
        val position = (place - index) * width + offset
        val shown = place == index || (offset < 0 && place == index + 1) || (offset > 0 && place == index - 1)
        view.visibility = if (shown) VISIBLE else INVISIBLE
        view.translationX = if (place == index) offset else position
      }
      invalidate()
    }

    private fun placeholder(place: Int): TextView =
      placeholders.getOrPut(place) {
        TextView(context).apply {
          gravity = Gravity.CENTER
          setTextColor(Color.WHITE)
          setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
          val side = dp(12f).toInt()
          setPadding(side, 0, side, 0)
          background =
            GradientDrawable().apply {
              cornerRadius = dp(CELL_RADIUS_DP)
              setColor(Color.argb(90, 0, 0, 0))
              setStroke(dp(1f).toInt(), Color.argb(120, 255, 255, 255))
            }
          setOnClickListener { actions.restore(this@AppWidgetPaneView, boxId, place) }
        }
      }

    /** A stack takes side swipes while it has a card that way, so [LauncherPager] leaves them to it. */
    override fun canScrollHorizontally(direction: Int): Boolean = if (direction > 0) index < cards.size - 1 else index > 0 && direction < 0

    override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
      track(event)
      // After a long press or the start of a swipe the rest of the gesture is ours: the widget's views get ACTION_CANCEL.
      // While the box resizes, every touch is ours: a tap ends the resize and never presses a button of the widget.
      return longPressed || swiping || resize?.boxId == boxId
    }

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
      // Same checks when no child of the box took the touch. The down already went through onInterceptTouchEvent.
      if (event.actionMasked != MotionEvent.ACTION_DOWN) track(event)
      // Take every touch on the box, so a long press on it never reaches the grid's own long press (add a widget).
      return true
    }

    private fun track(event: MotionEvent) {
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          longPressed = false
          swiping = false
          waiting = true
          downX = event.x
          downY = event.y
          downRawX = event.rawX
          downRawY = event.rawY
          velocity?.recycle()
          velocity = VelocityTracker.obtain().also { it.addMovement(event) }
          if (!inPortal) postDelayed(check, ViewConfiguration.getLongPressTimeout().toLong())
        }
        MotionEvent.ACTION_MOVE -> {
          velocity?.addMovement(event)
          val dx = event.x - downX
          val dy = event.y - downY
          when {
            longPressed -> onBoxMove(event.rawX, event.rawY)
            swiping -> showCard(resisted(dx))
            abs(dx) > slop || abs(dy) > slop -> {
              cancelCheck()
              if (cards.size > 1 && abs(dx) > abs(dy) && canScrollHorizontally(if (dx < 0) 1 else -1)) {
                swiping = true
                parent?.requestDisallowInterceptTouchEvent(true)
              }
            }
          }
        }
        MotionEvent.ACTION_POINTER_DOWN -> if (!longPressed && !swiping) cancelCheck()
        MotionEvent.ACTION_UP,
        MotionEvent.ACTION_CANCEL -> {
          // A tap: the finger lifts before the long press, with no move past the slop.
          val tap = waiting && event.actionMasked == MotionEvent.ACTION_UP
          cancelCheck()
          if (tap && resize?.boxId == boxId) endResize()
          if (longPressed) onBoxUp(event.actionMasked == MotionEvent.ACTION_CANCEL)
          if (swiping) settle(event.x - downX)
          longPressed = false
          swiping = false
          velocity?.recycle()
          velocity = null
        }
      }
    }

    /** A swipe past the first or the last card moves only a little. */
    private fun resisted(dx: Float): Float = if ((dx > 0 && index == 0) || (dx < 0 && index == cards.size - 1)) dx / 4 else dx

    private fun settle(dx: Float) {
      val speed = velocity?.let { it.computeCurrentVelocity(1000); it.xVelocity } ?: 0f
      val fling = abs(speed) > ViewConfiguration.get(context).scaledMinimumFlingVelocity * 4
      val next =
        when {
          (dx < -width / 4f || (fling && speed < 0)) && index < cards.size - 1 -> index + 1
          (dx > width / 4f || (fling && speed > 0)) && index > 0 -> index - 1
          else -> index
        }
      val from = resisted(dx) + (next - index) * width
      index = next
      android.animation.ValueAnimator.ofFloat(from, 0f).apply {
        duration = DROP_MS
        addUpdateListener { showCard(it.animatedValue as Float) }
        start()
      }
    }

    private fun cancelCheck() {
      waiting = false
      removeCallbacks(check)
    }

    override fun dispatchDraw(canvas: Canvas) {
      super.dispatchDraw(canvas)
      if (cards.size < 2) return
      // The dots of a stack: one per card, the shown one bright.
      val size = dp(5f)
      val step = dp(10f)
      val y = height - dp(8f)
      val start = width / 2f - (cards.size - 1) * step / 2
      cards.indices.forEach { place ->
        dotPaint.color = if (place == index) Color.WHITE else Color.argb(110, 255, 255, 255)
        canvas.drawCircle(start + place * step, y, size / 2, dotPaint)
      }
    }

    override fun onDetachedFromWindow() {
      cancelCheck()
      super.onDetachedFromWindow()
    }
  }

  companion object {
    private const val HANDLE_HIT_DP = 28f
    private const val CELL_RADIUS_DP = 16f
    private const val LIFT_SCALE = 1.03f
    private const val LIFT_MS = 120L
    private const val DROP_MS = 180L
    private const val EDGE_DP = 56f
    private const val SCROLL_STEP_DP = 6f
  }
}

/**
 * A widget on the grid. With [padded] false it drops Android's default widget padding, so the widget fills its box
 * (README R59). Long presses are the box's ([AppWidgetPaneView]).
 */
@SuppressLint("ViewConstructor")
class FlorbWidgetHostView(context: Context) : AppWidgetHostView(context) {
  /** The size last sent to the widget, in dp, so it gets a new size only on a change. */
  var sentSize: Pair<Int, Int>? = null
  /** The padding that Android gives the widget ([AppWidgetHostView.setAppWidget]). Null until it sets one. */
  private var defaultPadding: Rect? = null

  var padded: Boolean = true
    set(value) {
      field = value
      applyPadding()
    }

  /** The padding that the widget has now, in pixels. */
  val currentPadding: Rect
    get() = defaultPadding?.takeIf { padded }?.let(::Rect) ?: Rect()

  override fun setPadding(left: Int, top: Int, right: Int, bottom: Int) {
    defaultPadding = Rect(left, top, right, bottom)
    applyPadding()
  }

  private fun applyPadding() {
    val padding = currentPadding
    super.setPadding(padding.left, padding.top, padding.right, padding.bottom)
  }

  /**
   * The corner radius of the box, in pixels. The widget's own background takes it too (README R59), so 0 is square
   * also for a widget that draws round corners itself. Null until the pane sets it: the widget keeps its own corners.
   */
  var cornerRadius: Float? = null
    set(value) {
      if (field == value) return
      field = value
      applyCorners()
    }

  // Each RemoteViews apply can set the background and the outline again: the corners follow every apply.
  override fun updateAppWidget(remoteViews: RemoteViews?) {
    super.updateAppWidget(remoteViews)
    applyCorners()
  }

  override fun onViewAdded(child: View?) {
    super.onViewAdded(child)
    applyCorners()
  }

  /** A new size can pick another layout of the widget's sized RemoteViews. */
  @RequiresApi(Build.VERSION_CODES.S)
  override fun updateAppWidgetSize(newOptions: Bundle, sizes: List<SizeF>) {
    super.updateAppWidgetSize(newOptions, sizes)
    applyCorners()
  }

  /**
   * Gives the widget's background view ([WidgetCorners.backgroundToRound]) the box radius: each rectangle with round
   * corners in its background drawable takes the radius, and the view clips to a rectangle with the radius while the
   * radius is greater than 0. Radius 0 turns the clip off, so the widget's own outline (for example from
   * `setViewOutlinePreferredRadius`) rounds nothing. A background with no such rectangle (a circle, a path, an image)
   * stays as it is, with no clip: the box clip cuts it at the box corners.
   */
  private fun applyCorners() {
    val radius = cornerRadius ?: return
    val content = if (childCount > 0) getChildAt(0) else return
    val background = WidgetCorners.backgroundToRound(content, ViewTree, android.R.id.background) ?: return
    val drawable = background.background ?: return
    if (WidgetCorners.roundRects(drawable, ::part).isEmpty()) return
    // mutate() keeps the change out of the app's shared drawable state. It can make new child drawables (a layer
    // list does), so the shapes come from the drawable after it.
    drawable.mutate()
    WidgetCorners.roundRects(drawable, ::part).forEach { shape ->
      check(shape is GradientDrawable) { "Only a GradientDrawable takes the box radius" }
      if (shape.cornerRadii != null || shape.cornerRadius != radius) shape.cornerRadius = radius
      rounded += shape
    }
    if (radius > 0f && (background.outlineProvider as? BoxOutline)?.radius != radius) background.outlineProvider = BoxOutline(radius)
    background.clipToOutline = radius > 0f
  }

  /** The rectangles that took the box radius: one with radius 0 stays a round rectangle for the next radius. */
  private val rounded: MutableSet<GradientDrawable> = Collections.newSetFromMap(WeakHashMap())

  private fun part(drawable: Drawable): WidgetCorners.Part<Drawable> =
    when (drawable) {
      is GradientDrawable ->
        when (drawable.shape) {
          GradientDrawable.RECTANGLE -> WidgetCorners.Part.Gradient(WidgetCorners.Shape.RECTANGLE, drawable.cornerRadii != null || drawable.cornerRadius > 0f || drawable in rounded)
          GradientDrawable.OVAL -> WidgetCorners.Part.Gradient(WidgetCorners.Shape.OVAL, rounded = false)
          GradientDrawable.LINE -> WidgetCorners.Part.Gradient(WidgetCorners.Shape.LINE, rounded = false)
          GradientDrawable.RING -> WidgetCorners.Part.Gradient(WidgetCorners.Shape.RING, rounded = false)
          // Android has no other shape. If one comes, it is not a round rectangle: leave it.
          else -> WidgetCorners.Part.Other
        }
      is LayerDrawable -> WidgetCorners.Part.Group((0 until drawable.numberOfLayers).mapNotNull(drawable::getDrawable))
      is DrawableWrapper -> WidgetCorners.Part.Group(listOfNotNull(drawable.drawable))
      is DrawableContainer -> WidgetCorners.Part.Group((drawable.constantState as? DrawableContainer.DrawableContainerState)?.children?.filterNotNull().orEmpty())
      else -> WidgetCorners.Part.Other
    }

  private class BoxOutline(val radius: Float) : ViewOutlineProvider() {
    override fun getOutline(view: View, outline: Outline) = outline.setRoundRect(0, 0, view.width, view.height, radius)
  }

  private object ViewTree : WidgetCorners.Tree<View> {
    override fun id(view: View): Int = view.id

    override fun children(view: View): List<View> = (view as? ViewGroup)?.let { group -> (0 until group.childCount).map(group::getChildAt) } ?: emptyList()

    override fun visible(view: View): Boolean = view.visibility == View.VISIBLE

    override fun hasBackground(view: View): Boolean = view.background?.let { it.isVisible && it.alpha > 0 } == true

    override fun clipsToOwnOutline(view: View): Boolean = view.clipToOutline && view.outlineProvider !is BoxOutline
  }
}
