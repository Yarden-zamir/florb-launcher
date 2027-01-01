package com.yardenzamir.florb

import android.graphics.Bitmap
import android.graphics.drawable.BitmapDrawable
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import android.view.View
import android.view.Window

/**
 * README R49: a picture of the launcher that covers it on the return from another app, until the pane on screen draws
 * again.
 *
 * Android's renderer frees the window's GPU memory while the launcher is in the background: at once on
 * `TRIM_MEMORY_BACKGROUND` or a higher level, and some seconds after the window is hidden even without that trim (seen
 * on the emulator after 20 s with only `TRIM_MEMORY_UI_HIDDEN`). Each WebView then loses the frame that it drew. On the
 * return, the WebView shows nothing until its page draws a new frame: the wallpaper without the grid, for 0.1 to 0.8 s
 * on the emulator. The WebView's own trim handling is not the cause: hiding the trim from the WebView changed nothing.
 *
 * So the launcher copies its window when it leaves the screen ([capture]), and the copy covers the window from the first
 * frame of every return ([show]) until the pane's WebView reports a new frame, a touch, a page change, or [TIMEOUT_MS].
 * Meanwhile [content] draws at alpha 0: its views keep drawing, so the WebView makes its new frame, but the copy is the
 * only picture on screen.
 * When the WebView kept its frame, that is the next frame, and the copy is the same picture.
 *
 * Known limits: the copy is a full-screen bitmap (about 10 MB on a 1080 × 2400 screen) that stays while the launcher is
 * in the background. A return to another page than the one that left the screen (Home from another page) shows no
 * cover, so that page can still show empty for a moment. Revisit if either shows on the phone.
 */
class ReturnCover(private val window: Window, private val content: View) {
  private val main = Handler(Looper.getMainLooper())
  private var picture: Bitmap? = null
  private var page: Pair<Int, Int>? = null
  private var shown: BitmapDrawable? = null
  private val timeout = Runnable { hide() }

  /** Counts [forget], so a copy that was still running then is dropped. */
  private var round = 0

  /** Drops the copy: it may show something that must not show any more, such as an app of the locked private space. */
  fun forget() {
    round += 1
    picture = null
    hide()
  }

  /** The launcher leaves the screen: copy the window as it is now. */
  fun capture(currentPage: Pair<Int, Int>) {
    hide()
    val decor = window.decorView
    if (decor.width == 0 || decor.height == 0) return
    val target = picture?.takeIf { it.width == decor.width && it.height == decor.height } ?: Bitmap.createBitmap(decor.width, decor.height, Bitmap.Config.ARGB_8888)
    picture = null
    val started = round
    try {
      PixelCopy.request(
        window,
        target,
        { result ->
          if (result == PixelCopy.SUCCESS && started == round) {
            picture = target
            page = currentPage
          }
        },
        main,
      )
    } catch (_: IllegalArgumentException) {
      // The window has no surface: the launcher leaves before its first frame, or after Android took the surface. No copy.
    }
  }

  /**
   * The launcher comes back, before its first frame. Shows the copy when the same page shows. [whenDrawn] runs its
   * argument once the pane on screen drew a new frame; null for a pane without a WebView, which needs no cover.
   */
  fun show(currentPage: Pair<Int, Int>, whenDrawn: ((() -> Unit) -> Unit)?) {
    val copy = picture
    if (copy == null || currentPage != page || whenDrawn == null || shown != null) return
    val decor = window.decorView
    val drawable = BitmapDrawable(decor.resources, copy).apply { setBounds(0, 0, copy.width, copy.height) }
    decor.overlay.add(drawable)
    // The live panes draw under the copy but do not show: a see-through folder never shows twice in one frame.
    content.alpha = 0f
    shown = drawable
    whenDrawn { hide() }
    main.postDelayed(timeout, TIMEOUT_MS)
  }

  /** Removes the copy from the window. Safe to call at any time. */
  fun hide() {
    val drawable = shown ?: return
    shown = null
    main.removeCallbacks(timeout)
    window.decorView.overlay.remove(drawable)
    content.alpha = 1f
  }

  companion object {
    /** The longest time that the copy covers the launcher: a page that never reports a frame shows after it. */
    const val TIMEOUT_MS = 1500L
  }
}
