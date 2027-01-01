package com.yardenzamir.florb

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.roundToInt

/** Pure gesture rules of [LauncherPager], kept free of Android types so unit tests cover them. */
object PagerGestures {

  enum class Claim {
    /** Not clear yet: keep watching the finger. */
    UNDECIDED,
    /** The pager drags the pages for the rest of the gesture. */
    PAGER,
    /** The page content owns the rest of the gesture (scrolling, a carousel, a page edge). */
    CONTENT,
  }

  enum class Axis { HORIZONTAL, VERTICAL }

  /**
   * Which axis a move of [dx], [dy] pixels follows, or null while it is too small or too diagonal.
   * The move must pass the touch slop and be clearly along one axis: at most about 40 degrees from it.
   */
  fun axis(dx: Float, dy: Float, touchSlop: Int): Axis? {
    val sideways = abs(dx)
    val vertical = abs(dy)
    return when {
      sideways > touchSlop && sideways >= vertical * 1.2f -> Axis.HORIZONTAL
      vertical > touchSlop && vertical >= sideways * 1.2f -> Axis.VERTICAL
      else -> null
    }
  }

  /** A move of the finger, as [LauncherPager.Direction]. */
  enum class Finger { LEFT, RIGHT, UP, DOWN }

  /**
   * The map cell that a move of the finger pulls in from [x], [y]: the page on the opposite side. Finger left shows the
   * page on the right, finger down the page above (y grows up), like a sheet of pages that the finger drags.
   */
  fun target(finger: Finger, x: Int, y: Int): Pair<Int, Int> =
    when (finger) {
      Finger.LEFT -> x + 1 to y
      Finger.RIGHT -> x - 1 to y
      Finger.UP -> x to y - 1
      Finger.DOWN -> x to y + 1
    }

  /** Who takes a swipe that passed the touch slop. */
  enum class Route {
    /** Content under the finger scrolls that way, or claims it (`data-florb-swipe`). */
    CONTENT,
    /** The pager slides to the page in that direction. */
    PAGER,
    /** No page is in that direction: the page runs its swipe action (README R27, `gestures.swipe*`). */
    SWIPE_ACTION,
  }

  /** A page in that direction always wins over the swipe action of the global gestures (README R27). */
  fun route(contentTakes: Boolean, hasTarget: Boolean): Route =
    when {
      contentTakes -> Route.CONTENT
      hasTarget -> Route.PAGER
      else -> Route.SWIPE_ACTION
    }

  /**
   * The index to settle on along one axis when the finger lifts. Index grows with [scroll].
   *
   * A fling (speed of at least [minFlingVelocity] px/s) goes one page in its direction. A slow release goes to the
   * nearest page. The result stays within [lowest]..[highest], the pages next to [start] that exist.
   * Positive [velocity] means the finger moved right or down, which pulls in the page with the lower index.
   */
  fun settle(
    start: Int,
    scroll: Int,
    pageSize: Int,
    velocity: Float,
    minFlingVelocity: Int,
    lowest: Int,
    highest: Int,
  ): Int {
    require(pageSize > 0) { "Pager has no size" }
    require(lowest <= start && start <= highest) { "The start page is outside the allowed range" }
    val position = scroll.toFloat() / pageSize
    val target =
      when {
        velocity <= -minFlingVelocity -> ceil(position).toInt()
        velocity >= minFlingVelocity -> floor(position).toInt()
        else -> position.roundToInt()
      }
    return target.coerceIn(lowest, highest)
  }

  /** Where the wallpaper stands, from 0 at the first of [pages] pages to 1 at the last: in the middle for one page. */
  fun wallpaperOffset(scroll: Int, pages: Int, pageSize: Int): Float =
    if (pages < 2 || pageSize <= 0) 0.5f else (scroll.toFloat() / ((pages - 1) * pageSize)).coerceIn(0f, 1f)

  /**
   * The map cells that show at least one pixel at this scroll position. A cell at map position x, y sits at
   * ((x - minX) * width, (maxY - y) * height) in the pager.
   */
  fun onScreen(cells: Collection<Pair<Int, Int>>, scrollX: Int, scrollY: Int, width: Int, height: Int, minX: Int, maxY: Int): Set<Pair<Int, Int>> =
    cells
      .filter { (x, y) ->
        val left = (x - minX) * width - scrollX
        val top = (maxY - y) * height - scrollY
        left < width && left + width > 0 && top < height && top + height > 0
      }
      .toSet()
}
