package com.yardenzamir.quietlauncher

import android.annotation.SuppressLint
import android.content.Context
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.animation.DecelerateInterpolator
import android.widget.OverScroller
import com.facebook.react.uimanager.RootView
import kotlin.math.abs

/**
 * The launcher pages side by side: site pages on the left, Home on the right. The pages follow the finger.
 *
 * The pager decides who owns a gesture as soon as the finger moved past the touch slop ([PagerGestures.claim]).
 * It asks the page under the finger whether its content scrolls sideways there ([SidewaysContent]), so a carousel
 * keeps its swipes. The answer comes from data that the page keeps up to date before the touch, so there is no race.
 * Every gesture ends on a whole page: lift, cancel and [settleNow] all settle.
 */
@SuppressLint("ViewConstructor")
class LauncherPager(context: Context, private val onPageChanged: (Int) -> Unit) : ViewGroup(context) {

  /** A page whose content can take a sideways swipe at a point, for example a carousel in a web page. */
  interface SidewaysContent {
    /** [x], [y] are in the page's own coordinates. [fingerMovesLeft] is the direction of the swipe. */
    fun takesSideways(x: Float, y: Float, fingerMovesLeft: Boolean): Boolean
  }

  private val config = ViewConfiguration.get(context)
  private val touchSlop = config.scaledTouchSlop
  private val minFlingVelocity = config.scaledMinimumFlingVelocity * 4
  private val maxFlingVelocity = config.scaledMaximumFlingVelocity
  private val scroller = OverScroller(context, DecelerateInterpolator(1.6f))
  private var velocity: VelocityTracker? = null

  private var claim = PagerGestures.Claim.CONTENT
  private var activePointer = MotionEvent.INVALID_POINTER_ID
  private var downX = 0f
  private var downY = 0f
  private var lastX = 0f
  private var dragStartPage = 0

  init {
    overScrollMode = View.OVER_SCROLL_NEVER
  }

  /** The page that is on screen, or that the pager is settling on. */
  var currentPage = 0
    private set

  val pageCount: Int
    get() = childCount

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

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    val width = right - left
    for (index in 0 until childCount) {
      getChildAt(index).layout(index * width, 0, (index + 1) * width, bottom - top)
    }
    if (changed && scroller.isFinished && claim != PagerGestures.Claim.PAGER) {
      // A new width, for example after rotation: keep the current page in view.
      scrollTo(currentPage * width, 0)
    }
  }

  /** Shows [page], with a short slide when [animate] is true. */
  fun showPage(page: Int, animate: Boolean) {
    val target = page.coerceIn(0, pageCount - 1)
    endDrag()
    if (width == 0 || !animate) {
      scroller.forceFinished(true)
      scrollTo(target * width, 0)
      setCurrent(target)
      return
    }
    scroller.forceFinished(true)
    val dx = target * width - scrollX
    scroller.startScroll(scrollX, 0, dx, 0, (220 + 160 * abs(dx) / width).coerceAtMost(380))
    setCurrent(target)
    postInvalidateOnAnimation()
  }

  /** Ends a drag or slide at once on the nearest page, for example when the launcher goes to the background. */
  fun settleNow() {
    if (claim == PagerGestures.Claim.PAGER || !scroller.isFinished) {
      val nearest =
        if (width == 0) currentPage
        else PagerGestures.settlePage(currentPage, scrollX, width, 0f, minFlingVelocity, pageCount)
      showPage(nearest, animate = false)
    }
  }

  override fun computeScroll() {
    if (scroller.computeScrollOffset()) {
      scrollTo(scroller.currX, 0)
      postInvalidateOnAnimation()
    }
  }

  override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        startTracking(event)
        if (!scroller.isFinished) {
          // The finger caught a sliding page: hold it and keep dragging from here.
          scroller.forceFinished(true)
          dragStartPage = currentPage
          claim = PagerGestures.Claim.PAGER
          parent?.requestDisallowInterceptTouchEvent(true)
          startNativeGesture(event)
          return true
        }
        claim = PagerGestures.Claim.UNDECIDED
      }
      MotionEvent.ACTION_MOVE -> {
        trackVelocity(event)
        if (claim == PagerGestures.Claim.UNDECIDED) {
          decide(event)
        }
      }
      MotionEvent.ACTION_POINTER_UP -> onSecondaryPointerUp(event)
      MotionEvent.ACTION_UP,
      MotionEvent.ACTION_CANCEL -> endDrag()
    }
    return claim == PagerGestures.Claim.PAGER
  }

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        if (claim == PagerGestures.Claim.PAGER) {
          // onInterceptTouchEvent caught a sliding page with this touch and already tracks it.
          return true
        }
        // No page took the touch, for example an empty area. Watch it like any other gesture.
        startTracking(event)
        if (!scroller.isFinished) {
          scroller.forceFinished(true)
          dragStartPage = currentPage
          claim = PagerGestures.Claim.PAGER
        } else {
          claim = PagerGestures.Claim.UNDECIDED
        }
        return true
      }
      MotionEvent.ACTION_MOVE -> {
        trackVelocity(event)
        if (claim == PagerGestures.Claim.UNDECIDED) {
          decide(event)
        }
        if (claim == PagerGestures.Claim.PAGER) {
          val index = event.findPointerIndex(activePointer)
          if (index < 0) return true
          dragTo(event.getX(index))
        }
        return claim != PagerGestures.Claim.CONTENT
      }
      MotionEvent.ACTION_POINTER_DOWN -> {
        // The newest finger leads the drag.
        val index = event.actionIndex
        activePointer = event.getPointerId(index)
        lastX = event.getX(index)
      }
      MotionEvent.ACTION_POINTER_UP -> onSecondaryPointerUp(event)
      MotionEvent.ACTION_UP -> {
        trackVelocity(event)
        if (claim == PagerGestures.Claim.PAGER) {
          val tracker = velocity
          tracker?.computeCurrentVelocity(1000, maxFlingVelocity.toFloat())
          val velocityX = tracker?.getXVelocity(activePointer) ?: 0f
          settle(velocityX)
        }
        endDrag(event)
      }
      MotionEvent.ACTION_CANCEL -> {
        if (claim == PagerGestures.Claim.PAGER) {
          settle(0f)
        }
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
    dragStartPage = currentPage
    velocity?.recycle()
    velocity = VelocityTracker.obtain().also { it.addMovement(event) }
  }

  private fun trackVelocity(event: MotionEvent) {
    velocity?.addMovement(event)
  }

  private fun decide(event: MotionEvent) {
    val index = event.findPointerIndex(activePointer)
    if (index < 0) return
    val x = event.getX(index)
    val dx = x - downX
    val dy = event.getY(index) - downY
    val fingerMovesLeft = dx < 0
    // Finger left pulls in the page on the right, finger right the page on the left.
    val hasPage = if (fingerMovesLeft) currentPage < pageCount - 1 else currentPage > 0
    val decision =
      PagerGestures.claim(
        dx = dx,
        dy = dy,
        touchSlop = touchSlop,
        hasPageInDirection = hasPage,
        contentTakesSideways = contentTakesSideways(downX, downY, fingerMovesLeft),
      )
    claim = decision
    if (decision == PagerGestures.Claim.PAGER) {
      dragStartPage = currentPage
      parent?.requestDisallowInterceptTouchEvent(true)
      startNativeGesture(event)
      // Keep the distance past the touch slop, so the page sits under the finger from the first frame.
      lastX = downX + if (fingerMovesLeft) -touchSlop.toFloat() else touchSlop.toFloat()
      dragTo(x)
    }
  }

  private fun dragTo(x: Float) {
    val maxScroll = (pageCount - 1) * width
    scrollTo((scrollX + (lastX - x)).toInt().coerceIn(0, maxScroll), 0)
    lastX = x
  }

  private fun contentTakesSideways(x: Float, y: Float, fingerMovesLeft: Boolean): Boolean {
    val page = getChildAt(currentPage) ?: return false
    // The pager scrolls its pages, so the page under the finger starts at currentPage * width.
    val pageX = x + scrollX - page.left
    val pageY = y - page.top
    if (page is SidewaysContent) {
      return page.takesSideways(pageX, pageY, fingerMovesLeft)
    }
    return page.canScrollHorizontally(if (fingerMovesLeft) 1 else -1)
  }

  private fun settle(velocityX: Float) {
    if (width == 0) return
    val target = PagerGestures.settlePage(dragStartPage, scrollX, width, velocityX, minFlingVelocity, pageCount)
    showPage(target, animate = true)
  }

  private fun onSecondaryPointerUp(event: MotionEvent) {
    val index = event.actionIndex
    if (event.getPointerId(index) == activePointer) {
      val other = if (index == 0) 1 else 0
      activePointer = event.getPointerId(other)
      lastX = event.getX(other)
      velocity?.clear()
    }
  }

  /**
   * Tells React Native that the pager took the gesture, so it cancels presses and long presses on the Home page at
   * once. The ACTION_CANCEL that Android sends next does not always reach the JavaScript press handling in time.
   */
  private fun startNativeGesture(event: MotionEvent) {
    for (index in 0 until childCount) {
      val child = getChildAt(index)
      if (child is RootView) {
        child.onChildStartedNativeGesture(child, event)
        nativeGestureRoots.add(child)
      }
    }
  }

  private val nativeGestureRoots = mutableListOf<RootView>()

  private fun endDrag(event: MotionEvent? = null) {
    if (event != null) {
      nativeGestureRoots.forEach { root -> root.onChildEndedNativeGesture(root as View, event) }
    }
    nativeGestureRoots.clear()
    claim = PagerGestures.Claim.CONTENT
    activePointer = MotionEvent.INVALID_POINTER_ID
    velocity?.recycle()
    velocity = null
  }

  private fun setCurrent(page: Int) {
    if (page != currentPage) {
      currentPage = page
      onPageChanged(page)
    }
  }

}
