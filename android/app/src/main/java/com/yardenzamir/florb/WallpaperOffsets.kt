package com.yardenzamir.florb

import android.app.WallpaperManager
import android.view.View
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicReference

/**
 * The wallpaper follows the pages, like in the stock launcher: a wallpaper wider than the screen, or a live one, moves
 * with the pager. The call goes to the system, so it runs off the UI thread with the newest offset only.
 */
class WallpaperOffsets(private val view: View) {
  private val manager = WallpaperManager.getInstance(view.context)
  private val next = AtomicReference<Pair<Float, Float>>()
  private var last: Pair<Float, Float>? = null

  fun setPages(columns: Int, rows: Int) = manager.setWallpaperOffsetSteps(1f / maxOf(1, columns - 1), 1f / maxOf(1, rows - 1))

  /** [x], [y]: from 0 at the left and top page to 1 at the right and bottom page. */
  fun moveTo(x: Float, y: Float) {
    val token = view.windowToken ?: return
    val offset = x to y
    if (offset == last) return
    last = offset
    if (next.getAndSet(offset) != null) return
    sender.execute {
      val (newX, newY) = next.getAndSet(null) ?: return@execute
      try {
        manager.setWallpaperOffsets(token, newX, newY)
      } catch (_: IllegalArgumentException) {
        // The window went away in the meantime.
      }
    }
  }

  private companion object {
    val sender = Executors.newSingleThreadExecutor()
  }
}
