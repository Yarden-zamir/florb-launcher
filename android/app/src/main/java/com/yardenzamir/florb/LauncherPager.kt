package com.yardenzamir.florb

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import android.view.animation.DecelerateInterpolator
import android.widget.OverScroller
import android.widget.StackView
import androidx.annotation.RequiresApi
import com.facebook.react.uimanager.RootView
import com.yardenzamir.florb.PagerGestures.Axis
import com.yardenzamir.florb.PagerGestures.Claim
import kotlin.math.abs

/**
 * The launcher pages on a map: each page has a position x, y (Home is 0, 0; x grows to the right, y grows up).
 * The finger drags along a row or a column to the next page there; an empty position stops the drag.
 *
 * The pager decides who owns a gesture as soon as the finger passed the touch slop ([PagerGestures.axis]).
 * Content under the finger that scrolls in that direction keeps the gesture: native and React Native scroll views
 * answer at once, and web pages report their scroll areas ahead of time ([SwipeContent]). So the decision never
 * waits. Every gesture ends on a whole page: lift, cancel and [settleNow] all settle.
 */
@SuppressLint("ViewConstructor")
class LauncherPager(context: Context, private val listener: Listener) : ViewGroup(context) {

  interface Listener {
    fun onPageChanged(x: Int, y: Int)

    /** The finger moved in [direction] on the page at [x], [y], and the map has no page on that side. */
    fun onSwipeWithoutPage(x: Int, y: Int, direction: Direction)

    /** The map cells with at least one pixel on screen changed, for example when a drag starts or a slide ends. */
    fun onPagesOnScreen(cells: Set<Pair<Int, Int>>)
  }

  /** A page that knows where its content scrolls, for example a web page. */
  interface SwipeContent {
    /** [x], [y] are in the page's own coordinates. */
    fun takesSwipe(x: Float, y: Float, direction: Direction): Boolean
  }

  enum class Direction(val finger: PagerGestures.Finger) {
    FINGER_LEFT(PagerGestures.Finger.LEFT),
    FINGER_RIGHT(PagerGestures.Finger.RIGHT),
    FINGER_UP(PagerGestures.Finger.UP),
    FINGER_DOWN(PagerGestures.Finger.DOWN),
  }

  private class Cell(val x: Int, val y: Int)

  private val cells = LinkedHashMap<View, Cell>()
  private var minX = 0
  private var maxY = 0
  private var columns = 1
  private var rows = 1
  private val wallpaper = WallpaperOffsets(this)

  private val config = ViewConfiguration.get(context)
  private val touchSlop = config.scaledTouchSlop
  private val minFlingVelocity = config.scaledMinimumFlingVelocity * 4
  private val maxFlingVelocity = config.scaledMaximumFlingVelocity
  private val scroller = OverScroller(context, DecelerateInterpolator(1.6f))
  private var velocity: VelocityTracker? = null

  private var claim = Claim.CONTENT
  private var axis = Axis.HORIZONTAL
  private var activePointer = MotionEvent.INVALID_POINTER_ID
  private var downX = 0f
  private var downY = 0f
  private var lastX = 0f
  private var lastY = 0f
  private val nativeGestureRoots = mutableListOf<RootView>()

  /** While true, every gesture stays with the page. JavaScript sets it while an icon drags or a folder resizes. */
  var hold = false

  var currentX = 0
    private set
  var currentY = 0
    private set

  init {
    overScrollMode = View.OVER_SCROLL_NEVER
  }

  fun hasPage(x: Int, y: Int): Boolean = cells.values.any { it.x == x && it.y == y }

  private fun pageView(x: Int, y: Int): View? = cells.entries.firstOrNull { it.value.x == x && it.value.y == y }?.key

  /**
   * Shows exactly these pages. Views that stay keep their state; the current position stays when a page is still
   * there, else the pager goes to Home.
   */
  fun setPages(pages: List<Triple<View, Int, Int>>) {
    endDrag()
    scroller.forceFinished(true)
    val keep = pages.map { it.first }.toSet()
    for (view in cells.keys.toList()) {
      if (view !in keep) {
        removeView(view)
        cells.remove(view)
      }
    }
    for ((view, x, y) in pages) {
      if (view.parent == null) addView(view)
      cells[view] = Cell(x, y)
    }
    minX = cells.values.minOf { it.x }
    maxY = cells.values.maxOf { it.y }
    columns = cells.values.maxOf { it.x } - minX + 1
    rows = maxY - cells.values.minOf { it.y } + 1
    wallpaper.setPages(columns, rows)
    requestLayout()
    if (hasPage(currentX, currentY)) moveTo(currentX, currentY, animate = false, notify = false)
    else moveTo(0, 0, animate = false)
    // A new or moved pane must hear whether it is on screen, also when the cells on screen stay the same (README R37).
    onScreen = emptySet()
    reportOnScreen()
  }

  private fun scrollXOf(x: Int) = (x - minX) * width

  private var onScreen: Set<Pair<Int, Int>> = emptySet()

  override fun onScrollChanged(l: Int, t: Int, oldl: Int, oldt: Int) {
    super.onScrollChanged(l, t, oldl, oldt)
    reportOnScreen()
  }

  /** Tells the listener when the cells on screen change: at most once per scroll step, and only on a change. */
  private fun reportOnScreen() {
    if (width == 0 || height == 0) return
    wallpaper.moveTo(PagerGestures.wallpaperOffset(scrollX, columns, width), PagerGestures.wallpaperOffset(scrollY, rows, height))
    val next = PagerGestures.onScreen(cells.values.map { it.x to it.y }, scrollX, scrollY, width, height, minX, maxY)
    if (next != onScreen) {
      onScreen = next
      listener.onPagesOnScreen(next)
    }
  }

  private fun scrollYOf(y: Int) = (maxY - y) * height

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    val width = MeasureSpec.getSize(widthMeasureSpec)
    val height = MeasureSpec.getSize(heightMeasureSpec)
    val childWidth = MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY)
    val childHeight = MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY)
    for (index in 0 until childCount) {
      getChildAt(index).measure(childWidth, childHeight)
    }
    setMeasuredDimension(width, height)
  }

  /** A rotation, a fold or a new split: a slide or a drag of the old size ends, and [onLayout] shows the current page whole. */
  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    scroller.forceFinished(true)
    endDrag()
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    val width = right - left
    val height = bottom - top
    for ((view, cell) in cells) {
      val x = (cell.x - minX) * width
      val y = (maxY - cell.y) * height
      view.layout(x, y, x + width, y + height)
    }
    if (scroller.isFinished && claim != Claim.PAGER) {
      // A new size or new pages: keep the current page in view.
      scrollTo(scrollXOf(currentX), scrollYOf(currentY))
    }
    // New pages at the same scroll position: no scroll change reports them.
    reportOnScreen()
  }

  /** Shows the page at [x], [y], with a short slide when [animate] is true. */
  fun showPage(x: Int, y: Int, animate: Boolean, notify: Boolean = true) {
    if (claim == Claim.PAGER) endDrag()
    moveTo(x, y, animate, notify)
  }

  private fun moveTo(x: Int, y: Int, animate: Boolean, notify: Boolean = true) {
    if (!hasPage(x, y)) return
    scroller.forceFinished(true)
    val changed = x != currentX || y != currentY
    currentX = x
    currentY = y
    if (width == 0 || height == 0 || !animate) {
      scrollTo(scrollXOf(x), scrollYOf(y))
    } else {
      val dx = scrollXOf(x) - scrollX
      val dy = scrollYOf(y) - scrollY
      val distance = maxOf(abs(dx).toFloat() / width, abs(dy).toFloat() / height)
      scroller.startScroll(scrollX, scrollY, dx, dy, (220 + 160 * distance).toInt().coerceAtMost(380))
      postInvalidateOnAnimation()
    }
    if (changed && notify) listener.onPageChanged(x, y)
  }

  /** Ends a drag or slide at once on the nearest page, for example when the launcher goes to the background. */
  fun settleNow() {
    hold = false
    if (claim == Claim.PAGER || !scroller.isFinished) {
      if (claim == Claim.PAGER) settle(0f, animate = false) else moveTo(currentX, currentY, animate = false)
      endDrag()
    }
  }

  override fun computeScroll() {
    if (scroller.computeScrollOffset()) {
      scrollTo(scroller.currX, scroller.currY)
      postInvalidateOnAnimation()
    }
  }

  override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        startTracking(event)
        if (!scroller.isFinished && !hold) {
          // The finger caught a sliding page: hold it and keep dragging from here, along the same axis.
          scroller.forceFinished(true)
          axis = if (abs(scrollX - scrollXOf(currentX)) >= abs(scrollY - scrollYOf(currentY))) Axis.HORIZONTAL else Axis.VERTICAL
          claimPager(event)
          return true
        }
        claim = Claim.UNDECIDED
      }
      MotionEvent.ACTION_MOVE -> {
        velocity?.addMovement(event)
        if (claim == Claim.UNDECIDED) decide(event)
      }
      MotionEvent.ACTION_POINTER_UP -> onSecondaryPointerUp(event)
      MotionEvent.ACTION_UP,
      MotionEvent.ACTION_CANCEL -> endDrag()
    }
    return claim == Claim.PAGER
  }

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        if (claim == Claim.PAGER) {
          // onInterceptTouchEvent caught a sliding page with this touch and already tracks it.
          return true
        }
        // No page took the touch, for example an empty area. Watch it like any other gesture.
        startTracking(event)
        claim = Claim.UNDECIDED
        return true
      }
      MotionEvent.ACTION_MOVE -> {
        velocity?.addMovement(event)
        if (claim == Claim.UNDECIDED) decide(event)
        if (claim == Claim.PAGER) {
          val index = event.findPointerIndex(activePointer)
          if (index >= 0) dragTo(event.getX(index), event.getY(index))
        }
        return claim != Claim.CONTENT
      }
      MotionEvent.ACTION_POINTER_DOWN -> {
        // The newest finger leads the drag.
        val index = event.actionIndex
        activePointer = event.getPointerId(index)
        lastX = event.getX(index)
        lastY = event.getY(index)
      }
      MotionEvent.ACTION_POINTER_UP -> onSecondaryPointerUp(event)
      MotionEvent.ACTION_UP -> {
        velocity?.addMovement(event)
        if (claim == Claim.PAGER) {
          val tracker = velocity
          tracker?.computeCurrentVelocity(1000, maxFlingVelocity.toFloat())
          val speed =
            if (axis == Axis.HORIZONTAL) tracker?.getXVelocity(activePointer) ?: 0f
            else tracker?.getYVelocity(activePointer) ?: 0f
          settle(speed, animate = true)
        }
        endDrag(event)
      }
      MotionEvent.ACTION_CANCEL -> {
        if (claim == Claim.PAGER) settle(0f, animate = true)
        endDrag(event)
      }
    }
    return true
  }

  private fun startTracking(event: MotionEvent) {
    activePointer = event.getPointerId(0)
    downX = event.x
    downY = event.y
    lastX = event.x
    lastY = event.y
    velocity?.recycle()
    velocity = VelocityTracker.obtain().also { it.addMovement(event) }
  }

  private fun decide(event: MotionEvent) {
    val index = event.findPointerIndex(activePointer)
    if (index < 0) return
    val x = event.getX(index)
    val y = event.getY(index)
    val dx = x - downX
    val dy = y - downY
    if (hold) {
      claim = Claim.CONTENT
      return
    }
    val moved = PagerGestures.axis(dx, dy, touchSlop) ?: return
    val direction =
      when (moved) {
        Axis.HORIZONTAL -> if (dx < 0) Direction.FINGER_LEFT else Direction.FINGER_RIGHT
        Axis.VERTICAL -> if (dy < 0) Direction.FINGER_UP else Direction.FINGER_DOWN
      }
    // The finger pulls in the page on the opposite side (PagerGestures.target); a page there wins over the swipe action.
    val (targetX, targetY) = PagerGestures.target(direction.finger, currentX, currentY)
    when (PagerGestures.route(contentTakesSwipe(downX, downY, direction), hasPage(targetX, targetY))) {
      PagerGestures.Route.CONTENT -> {
        claim = Claim.CONTENT
        return
      }
      PagerGestures.Route.SWIPE_ACTION -> {
        listener.onSwipeWithoutPage(currentX, currentY, direction)
        claim = Claim.CONTENT
        return
      }
      PagerGestures.Route.PAGER -> Unit
    }
    axis = moved
    claimPager(event)
    // Keep the distance past the touch slop, so the page sits under the finger from the first frame.
    when (direction) {
      Direction.FINGER_LEFT -> lastX = downX - touchSlop
      Direction.FINGER_RIGHT -> lastX = downX + touchSlop
      Direction.FINGER_UP -> lastY = downY - touchSlop
      Direction.FINGER_DOWN -> lastY = downY + touchSlop
    }
    dragTo(x, y)
  }

  private fun claimPager(event: MotionEvent) {
    claim = Claim.PAGER
    parent?.requestDisallowInterceptTouchEvent(true)
    // Tell React Native at once, so it cancels presses and long presses on the page under the finger. The
    // ACTION_CANCEL that Android sends next does not always reach the JavaScript press handling in time.
    for (index in 0 until childCount) {
      val child = getChildAt(index)
      if (child is RootView) {
        child.onChildStartedNativeGesture(child, event)
        nativeGestureRoots.add(child)
      }
    }
  }

  private fun dragTo(x: Float, y: Float) {
    if (axis == Axis.HORIZONTAL) {
      val low = if (hasPage(currentX - 1, currentY)) currentX - 1 else currentX
      val high = if (hasPage(currentX + 1, currentY)) currentX + 1 else currentX
      scrollTo((scrollX + (lastX - x)).toInt().coerceIn(scrollXOf(low), scrollXOf(high)), scrollYOf(currentY))
    } else {
      // A higher y is further up, so it has the smaller scroll offset.
      val above = if (hasPage(currentX, currentY + 1)) currentY + 1 else currentY
      val below = if (hasPage(currentX, currentY - 1)) currentY - 1 else currentY
      scrollTo(scrollXOf(currentX), (scrollY + (lastY - y)).toInt().coerceIn(scrollYOf(above), scrollYOf(below)))
    }
    lastX = x
    lastY = y
  }

  private fun settle(speed: Float, animate: Boolean) {
    if (width == 0 || height == 0) return
    if (axis == Axis.HORIZONTAL) {
      val start = currentX - minX
      val low = if (hasPage(currentX - 1, currentY)) start - 1 else start
      val high = if (hasPage(currentX + 1, currentY)) start + 1 else start
      val target = PagerGestures.settle(start, scrollX, width, speed, minFlingVelocity, low, high)
      moveTo(target + minX, currentY, animate)
    } else {
      // Rows count down from the top: row = maxY - y.
      val start = maxY - currentY
      val low = if (hasPage(currentX, currentY + 1)) start - 1 else start
      val high = if (hasPage(currentX, currentY - 1)) start + 1 else start
      val target = PagerGestures.settle(start, scrollY, height, speed, minFlingVelocity, low, high)
      moveTo(currentX, maxY - target, animate)
    }
  }

  private fun contentTakesSwipe(x: Float, y: Float, direction: Direction): Boolean {
    val cell = pageView(currentX, currentY) ?: return false
    // A pane's view fills its slot, so both have the same coordinates.
    val page = (cell as? PaneSlot)?.content ?: cell
    val pageX = x + scrollX - cell.left
    val pageY = y + scrollY - cell.top
    if (page is SwipeContent) return page.takesSwipe(pageX, pageY, direction)
    return scrollsAt(page, pageX, pageY, direction)
  }

  // TalkBack offers the pages next to this one as actions: a swipe of one finger moves its focus, not the pager.

  override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
    super.onInitializeAccessibilityNodeInfo(info)
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
    for ((action, finger) in pageActions()) {
      val (x, y) = PagerGestures.target(finger, currentX, currentY)
      if (hasPage(x, y)) info.addAction(action)
    }
  }

  override fun performAccessibilityAction(action: Int, arguments: Bundle?): Boolean {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val finger = pageActions().entries.firstOrNull { it.key.id == action }?.value
      if (finger != null) {
        val (x, y) = PagerGestures.target(finger, currentX, currentY)
        showPage(x, y, animate = true)
        return hasPage(x, y)
      }
    }
    return super.performAccessibilityAction(action, arguments)
  }

  @RequiresApi(Build.VERSION_CODES.Q)
  private fun pageActions(): Map<AccessibilityAction, PagerGestures.Finger> =
    mapOf(
      AccessibilityAction.ACTION_PAGE_LEFT to PagerGestures.Finger.RIGHT,
      AccessibilityAction.ACTION_PAGE_RIGHT to PagerGestures.Finger.LEFT,
      AccessibilityAction.ACTION_PAGE_UP to PagerGestures.Finger.DOWN,
      AccessibilityAction.ACTION_PAGE_DOWN to PagerGestures.Finger.UP,
    )

  companion object {
    /** True when a view under the point scrolls in the direction that the finger moves content. */
    fun scrollsAt(view: View, x: Float, y: Float, direction: Direction): Boolean {
      val scrolls =
        when (direction) {
          Direction.FINGER_LEFT -> view.canScrollHorizontally(1)
          Direction.FINGER_RIGHT -> view.canScrollHorizontally(-1)
          Direction.FINGER_UP -> view.canScrollVertically(1)
          Direction.FINGER_DOWN -> view.canScrollVertically(-1)
        }
      if (scrolls) return true
      // A stack of cards (an Android widget's StackView) flips with up and down swipes, but reports no vertical scroll.
      if (view is StackView && (direction == Direction.FINGER_UP || direction == Direction.FINGER_DOWN)) return true
      if (view !is ViewGroup) return false
      val bounds = Rect()
      for (index in view.childCount - 1 downTo 0) {
        val child = view.getChildAt(index)
        if (child.visibility != View.VISIBLE) continue
        child.getHitRect(bounds)
        val childX = x + view.scrollX
        val childY = y + view.scrollY
        if (bounds.contains(childX.toInt(), childY.toInt())) {
          if (scrollsAt(child, childX - child.left, childY - child.top, direction)) return true
        }
      }
      return false
    }
  }

  private fun onSecondaryPointerUp(event: MotionEvent) {
    val index = event.actionIndex
    if (event.getPointerId(index) == activePointer) {
      val other = if (index == 0) 1 else 0
      activePointer = event.getPointerId(other)
      lastX = event.getX(other)
      lastY = event.getY(other)
      velocity?.clear()
    }
  }

  private fun endDrag(event: MotionEvent? = null) {
    if (event != null) {
      nativeGestureRoots.forEach { root -> root.onChildEndedNativeGesture(root as View, event) }
    }
    nativeGestureRoots.clear()
    claim = Claim.CONTENT
    activePointer = MotionEvent.INVALID_POINTER_ID
    velocity?.recycle()
    velocity = null
  }
}
