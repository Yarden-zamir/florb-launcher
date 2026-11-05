package com.yardenzamir.quietlauncher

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
    /** The page content owns the rest of the gesture (vertical scroll, a carousel, a page edge). */
    CONTENT,
  }

  /**
   * Who owns a gesture after the finger moved [dx], [dy] pixels from where it went down.
   * A sideways move must be clearly more sideways than vertical: at most about 40 degrees from horizontal.
   *
   * @param hasPageInDirection there is a page on the side that the finger pulls in.
   * @param contentTakesSideways the content under the finger scrolls sideways in that direction.
   */
  fun claim(
    dx: Float,
    dy: Float,
    touchSlop: Int,
    hasPageInDirection: Boolean,
    contentTakesSideways: Boolean,
  ): Claim {
    val sideways = abs(dx)
    val vertical = abs(dy)
    if (vertical > touchSlop && vertical >= sideways) {
      return Claim.CONTENT
    }
    if (sideways <= touchSlop) {
      return Claim.UNDECIDED
    }
    if (sideways < vertical * 1.2f) {
      return Claim.UNDECIDED
    }
    return if (hasPageInDirection && !contentTakesSideways) Claim.PAGER else Claim.CONTENT
  }

  /**
   * The page to settle on when the finger lifts.
   *
   * A fling (speed of at least [minFlingVelocity] px/s) goes one page in its direction. A slow release goes to the
   * nearest page. Never more than one page from [startPage], the page where the drag started.
   * Positive [velocityX] means the finger moved right, which pulls in the page on the left.
   */
  fun settlePage(
    startPage: Int,
    scrollX: Int,
    pageWidth: Int,
    velocityX: Float,
    minFlingVelocity: Int,
    pageCount: Int,
  ): Int {
    require(pageWidth > 0 && pageCount > 0) { "Pager has no size or pages" }
    val position = scrollX.toFloat() / pageWidth
    val target =
      when {
        velocityX <= -minFlingVelocity -> ceil(position).toInt()
        velocityX >= minFlingVelocity -> floor(position).toInt()
        else -> position.roundToInt()
      }
    return target.coerceIn(startPage - 1, startPage + 1).coerceIn(0, pageCount - 1)
  }
}
