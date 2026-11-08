package com.yardenzamir.florb

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.AnimatorSet
import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Rect
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.view.Gravity
import android.view.MotionEvent
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.view.Window
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsAnimationCompat
import androidx.core.view.WindowInsetsCompat

/** A rectangle in window pixels. Plain numbers, so JVM tests cover the geometry ([PaneHostGeometry]). */
data class Box(val left: Int, val top: Int, val right: Int, val bottom: Int) {
  val width: Int
    get() = right - left

  val height: Int
    get() = bottom - top

  init {
    require(right >= left && bottom >= top) { "A box has a negative size: $this" }
  }
}

/** Where a pane shows outside its map cell. No Android types. */
object PaneHostGeometry {
  /**
   * The box of a mini pane card (README R57) of at most [width] × [height] px in [area]: the window without the bars,
   * the cutout and the keyboard. The card keeps [margin] from the edges of [area], and shrinks to the room that is left.
   * With [anchor] (the tile that the trigger touched), the card is centred on it sideways and sits [gap] above it; when
   * it does not fit above, [gap] below it; else as near to it as the room allows. Without [anchor], in the middle.
   * The card never leaves the room, also when the anchor is under the keyboard.
   */
  fun miniCard(area: Box, width: Int, height: Int, anchor: Box?, margin: Int, gap: Int): Box {
    require(width > 0 && height > 0 && margin >= 0 && gap >= 0) { "A mini pane needs a size, and a margin and a gap of 0 or more" }
    val left = area.left + margin
    val top = area.top + margin
    val room = Box(left, top, maxOf(left, area.right - margin), maxOf(top, area.bottom - margin))
    val w = minOf(width, room.width)
    val h = minOf(height, room.height)
    if (anchor == null) {
      val x = room.left + (room.width - w) / 2
      val y = room.top + (room.height - h) / 2
      return Box(x, y, x + w, y + h)
    }
    val x = ((anchor.left + anchor.right) / 2 - w / 2).coerceIn(room.left, room.right - w)
    val y =
      when {
        anchor.top - gap - h >= room.top -> anchor.top - gap - h
        anchor.bottom + gap + h <= room.bottom -> anchor.bottom + gap
        else -> (anchor.top + anchor.bottom) / 2 - h / 2
      }.coerceIn(room.top, room.bottom - h)
    return Box(x, y, x + w, y + h)
  }

  /**
   * The card and its expand button (README R72) in [area]: the button of [button] px sits [buttonGap] above the card's
   * top right corner, outside the card, so it never covers the pane. The card gets [miniCard] in [area] less the
   * button's row at the top.
   */
  fun miniCardWithButton(area: Box, width: Int, height: Int, anchor: Box?, margin: Int, gap: Int, button: Int, buttonGap: Int): Pair<Box, Box> {
    require(button > 0 && buttonGap >= 0) { "The expand button needs a size, and a gap of 0 or more" }
    val below = Box(area.left, minOf(area.bottom, area.top + button + buttonGap), area.right, area.bottom)
    val card = miniCard(below, width, height, anchor, margin, gap)
    val top = card.top - buttonGap - button
    return card to Box(card.right - button, top, card.right, top + button)
  }
}

/** A map cell of [LauncherPager]: it holds its pane's view while [PaneHost] does not lend the view out. */
@SuppressLint("ViewConstructor")
class PaneSlot(context: Context, val paneId: String) : FrameLayout(context) {
  /** The pane's view, or null while it shows elsewhere. */
  val content: View?
    get() = if (childCount == 0) null else getChildAt(0)
}

/**
 * A rounded frame in the window that shows one pane's view at any box ([place]), for example the card of a mini pane.
 * Its parent is a [FrameLayout] that fills the window. The pane inside gets no bar insets: the frame never covers the
 * bars, so the pane keeps no room for them. A frame that fills the window ([passInsets]) gives the pane the window's
 * insets, as a map cell does.
 */
@SuppressLint("ViewConstructor")
class PaneFrame(context: Context, cornerPx: Float) : FrameLayout(context) {
  /** The corner radius in pixels. A portal (README R68) takes the corner of its tile. */
  var corner: Float = cornerPx
    set(value) {
      if (field == value) return
      field = value
      invalidateOutline()
    }

  /** True: the pane inside gets the window's insets (the bars, the keyboard). False: none. */
  var passInsets: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      ViewCompat.requestApplyInsets(this)
    }

  init {
    outlineProvider =
      object : ViewOutlineProvider() {
        override fun getOutline(view: View, outline: Outline) = outline.setRoundRect(0, 0, view.width, view.height, corner)
      }
    clipToOutline = true
    ViewCompat.setOnApplyWindowInsetsListener(this) { _, insets ->
      val given = if (passInsets) insets else WindowInsetsCompat.Builder().build()
      for (index in 0 until childCount) ViewCompat.dispatchApplyWindowInsets(getChildAt(index), given)
      WindowInsetsCompat.CONSUMED
    }
  }

  /** Shows the frame at [box], in the pixels of its parent. A call with a new box moves or resizes it. */
  fun place(box: Box) {
    layoutParams =
      FrameLayout.LayoutParams(box.width, box.height, Gravity.TOP or Gravity.START).apply {
        leftMargin = box.left
        topMargin = box.top
      }
  }
}

/**
 * The one view of each pane, and where it shows: its map cell ([PaneSlot] in the pager), the park (off-map panes, an
 * invisible layer that keeps them loaded), or a frame that borrows it ([lend], for example a mini pane). A pane shows in
 * one place at a time, so a site keeps one session and a widget one host view.
 */
class PaneHost(private val context: Context, private val park: FrameLayout) {
  private val slots = mutableMapOf<String, PaneSlot>()
  private val views = mutableMapOf<String, View>()
  /** Panes whose view a frame borrows now, with that frame. */
  private val lent = mutableMapOf<String, ViewGroup>()
  /** Panes that a portal shows (README R68): the portal's frame is their home instead of the map cell or the park. */
  private val portals = mutableMapOf<String, ViewGroup>()

  /**
   * Puts each view at its home: the slot of its map cell for [onMap], else the park. A borrowed view stays where it is
   * and goes to its new home in [giveBack]. Returns the slots of [onMap], for the pager.
   */
  fun arrange(all: Map<String, View>, onMap: Set<String>): Map<String, PaneSlot> {
    require(all.keys.containsAll(onMap)) { "Every pane on the map needs a view" }
    for ((id, view) in views.toMap()) {
      if (all[id] !== view) {
        // The pane is gone, or has a new view: the old view leaves the window.
        (view.parent as? ViewGroup)?.removeView(view)
        views.remove(id)
        lent.remove(id)
        portals.remove(id)
      }
    }
    slots.keys.retainAll(onMap)
    for ((id, view) in all) {
      views[id] = view
      if (id in onMap) slots.getOrPut(id) { PaneSlot(context, id) }
      if (id !in lent) moveTo(view, home(id))
    }
    return slots.toMap()
  }

  /** The view of [paneId] moves into [frame], filling it. Null when the pane has no view or a frame borrows it already. */
  fun lend(paneId: String, frame: ViewGroup): View? {
    val view = views[paneId] ?: return null
    if (paneId in lent) return null
    lent[paneId] = frame
    moveTo(view, frame)
    return view
  }

  /** The view of [paneId] goes back from its frame to its home. Nothing happens when no frame borrows it. */
  fun giveBack(paneId: String) {
    if (lent.remove(paneId) == null) return
    val view = views[paneId] ?: return
    moveTo(view, home(paneId))
  }

  fun isLent(paneId: String): Boolean = paneId in lent

  /**
   * Makes [frame] the home of [paneId] (a portal, README R68), or with null its map cell or the park again. A view
   * that a frame borrows (a mini pane) goes to its new home in [giveBack]. False when the pane has no view.
   */
  fun setPortal(paneId: String, frame: ViewGroup?): Boolean {
    val view = views[paneId] ?: return false
    if (frame == null) portals.remove(paneId) else portals[paneId] = frame
    if (paneId !in lent) moveTo(view, home(paneId))
    return true
  }

  /** The frame of the portal that shows [paneId], or null. */
  fun portalOf(paneId: String): ViewGroup? = portals[paneId]

  /** The panes that a portal shows now. */
  val portalPanes: Set<String>
    get() = portals.keys.toSet()

  private fun home(paneId: String): ViewGroup = portals[paneId] ?: slots[paneId] ?: park

  private fun moveTo(view: View, parent: ViewGroup) {
    if (view.parent === parent) return
    (view.parent as? ViewGroup)?.removeView(view)
    parent.addView(view, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
    // The new place has other insets: the frame of a mini pane none, a map cell the bars.
    ViewCompat.requestApplyInsets(view)
  }
}

/**
 * The mini pane (README R57, R72): one pane in a floating card over the screen, between the bars, next to the tile that
 * the trigger touched. It fills the window and takes no touch while it is closed. A tap outside the card closes it.
 *
 * The card shows once the pane drew at the card's size ([Listener.whenDrawn], at most [REVEAL_MS]), so the pane never
 * shows a frame of its old size or an empty frame. The card follows the keyboard: it slides with the keyboard's own
 * animation to its place above it, and back.
 *
 * The expand button sits above the card, outside it, so it never covers the pane. It shows the pane full screen: in its
 * map cell, or for a pane off the map, full screen in this layer ([Mode.FULL]) until Back. A picture of the card grows
 * to the full screen and then fades over the pane. The pane draws at alpha 0 until the picture covers the screen, so no
 * frame of the pane at its old size, and no part of the pane beside the picture, shows.
 */
@SuppressLint("ViewConstructor")
class MiniPane(context: Context, private val window: Window, private val host: PaneHost, private val listener: Listener) : FrameLayout(context) {

  interface Listener {
    /** The pane's view is in the card now. */
    fun onMiniPaneOpened(paneId: String)

    /** The pane's view is back at its home. */
    fun onMiniPaneClosed(paneId: String)

    /** Runs [done] once [view] drew a frame as it is now. */
    fun whenDrawn(view: View, done: () -> Unit)

    /**
     * The expand button: closes the card and shows [paneId] in its map cell, and returns true. False for a pane that has
     * no map cell to show it (off the map, or a portal shows it): the mini pane shows it full screen itself.
     */
    fun expandMiniPane(paneId: String): Boolean
  }

  /** How the pane shows: in the floating card, or over the whole launcher (an off-map pane after expand). */
  enum class Mode {
    CARD,
    FULL,
  }

  private val density = resources.displayMetrics.density
  private val card = PaneFrame(context, CORNER_DP * density).apply { elevation = ELEVATION_DP * density }
  private val expandButton = ExpandButton(context)
  /** The size and anchor of the open card, to place it again when the room changes (the keyboard). */
  private var request: Triple<Int, Int, Box?>? = null
  /** The box of the card now, in the pixels of this view. */
  private var placed: Box? = null
  /** The bars, the cutout and the keyboard: the card stays out of them. */
  private var insets = Insets.NONE
  /** Counts opens and closes, so a late callback of an earlier card does nothing. */
  private var generation = 0
  /** A pane whose card fades out: it goes home at the end of the fade, or at once when another card opens. */
  private var leaving: String? = null
  private var lightCard = false

  /** The pane in the card, or null. */
  var paneId: String? = null
    private set

  var mode: Mode = Mode.CARD
    private set

  init {
    visibility = GONE
    addView(card, LayoutParams(0, 0))
    addView(expandButton, LayoutParams(0, 0))
    expandButton.setOnClickListener { expand() }
    ViewCompat.setOnApplyWindowInsetsListener(this) { _, windowInsets ->
      insets = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
      place()
      // The card's frame decides what the pane inside gets ([PaneFrame.passInsets]).
      windowInsets
    }
    ViewCompat.setWindowInsetsAnimationCallback(this, KeyboardFollower())
  }

  /**
   * Shows [paneId] in the card, at most [widthPx] × [heightPx], next to [anchor] (window pixels) when it is there.
   * [light]: the wallpaper is light, so the card is light too and a launcher pane's dark names read on it. Returns
   * false when the host has no view for the pane.
   */
  fun open(paneId: String, widthPx: Int, heightPx: Int, anchor: Box?, light: Boolean): Boolean {
    close(animate = false)
    val view = host.lend(paneId, card) ?: return false
    this.paneId = paneId
    val token = ++generation
    request = Triple(widthPx, heightPx, anchor)
    lightCard = light
    card.setBackgroundColor(if (light) LIGHT_CARD else DARK_CARD)
    expandButton.light = light
    card.animate().cancel()
    expandButton.animate().cancel()
    card.alpha = 0f
    expandButton.alpha = 0f
    visibility = VISIBLE
    place()
    ViewCompat.requestApplyInsets(this)
    listener.onMiniPaneOpened(paneId)
    val reveal = Runnable { if (token == generation) reveal() }
    postDelayed(reveal, REVEAL_MS)
    listener.whenDrawn(view) {
      removeCallbacks(reveal)
      reveal.run()
    }
    return true
  }

  /** Closes the card; the pane goes home. With [animate], after a short fade. Safe to call at any time. */
  fun close(animate: Boolean) {
    leaving?.let { finish(it) }
    val id = paneId ?: return
    paneId = null
    request = null
    generation++
    if (!animate || card.alpha == 0f) {
      finish(id)
      return
    }
    leaving = id
    expandButton.animate().alpha(0f).setDuration(LEAVE_MS).start()
    card.animate().alpha(0f).scaleX(LEAVE_SCALE).scaleY(LEAVE_SCALE).setDuration(LEAVE_MS).withEndAction { if (leaving == id) finish(id) }.start()
  }

  private fun finish(id: String) {
    leaving = null
    card.animate().cancel()
    expandButton.animate().cancel()
    host.giveBack(id)
    if (paneId == null) {
      visibility = GONE
      setMode(Mode.CARD)
    }
    listener.onMiniPaneClosed(id)
  }

  private fun setMode(next: Mode) {
    mode = next
    val full = next == Mode.FULL
    card.corner = if (full) 0f else CORNER_DP * density
    card.elevation = if (full) 0f else ELEVATION_DP * density
    card.passInsets = full
    card.translationY = 0f
    expandButton.translationY = 0f
    place()
  }

  private fun reveal() {
    val anchor = request?.third
    card.pivotX = if (anchor == null) card.width / 2f else ((anchor.left + anchor.right) / 2f - card.left).coerceIn(0f, card.width.toFloat())
    card.pivotY = if (anchor == null) card.height / 2f else if (anchor.top >= card.bottom) card.height.toFloat() else 0f
    card.scaleX = ENTER_SCALE
    card.scaleY = ENTER_SCALE
    card.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(ENTER_MS).start()
    expandButton.animate().alpha(1f).setDuration(ENTER_MS).start()
  }

  private fun place() {
    val (width, height, anchor) = request ?: return
    if (this.width == 0 || this.height == 0) return
    if (mode == Mode.FULL) {
      placed = Box(0, 0, this.width, this.height).also(card::place)
      expandButton.visibility = GONE
      return
    }
    val area = Box(insets.left, insets.top, maxOf(insets.left, this.width - insets.right), maxOf(insets.top, this.height - insets.bottom))
    val size = (BUTTON_DP * density).toInt()
    val (box, button) =
      PaneHostGeometry.miniCardWithButton(area, width, height, anchor, (MARGIN_DP * density).toInt(), (GAP_DP * density).toInt(), size, (BUTTON_GAP_DP * density).toInt())
    placed = box
    card.place(box)
    expandButton.visibility = VISIBLE
    expandButton.layoutParams =
      LayoutParams(size, size, Gravity.TOP or Gravity.START).apply {
        leftMargin = button.left
        topMargin = button.top
      }
  }

  /** The expand button (README R72): the pane full screen, with a picture of the card that grows over it. */
  private fun expand() {
    val id = paneId ?: return
    val from = placed ?: return
    val view = card.getChildAt(0) ?: return
    if (mode != Mode.CARD) return
    val token = generation
    picture(from) { shot ->
      if (token != generation || paneId != id) return@picture
      val cover = shot?.let { Cover(it, windowBox(from), view) }
      if (!listener.expandMiniPane(id)) {
        card.animate().cancel()
        card.alpha = 1f
        card.scaleX = 1f
        card.scaleY = 1f
        setMode(Mode.FULL)
      }
      cover?.let { grow ->
        val timeout = Runnable { grow.start() }
        postDelayed(timeout, REVEAL_MS)
        listener.whenDrawn(view) {
          removeCallbacks(timeout)
          grow.start()
        }
      }
    }
  }

  private fun windowBox(box: Box): Box {
    val origin = IntArray(2).also(::getLocationInWindow)
    return Box(box.left + origin[0], box.top + origin[1], box.right + origin[0], box.bottom + origin[1])
  }

  /** A copy of [box] of the window as it shows now, or null before Android 8 or when the copy fails. */
  private fun picture(box: Box, done: (Bitmap?) -> Unit) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || box.width <= 0 || box.height <= 0) {
      done(null)
      return
    }
    val inWindow = windowBox(box)
    val bitmap = Bitmap.createBitmap(box.width, box.height, Bitmap.Config.ARGB_8888)
    PixelCopy.request(window, Rect(inWindow.left, inWindow.top, inWindow.right, inWindow.bottom), bitmap, { result -> done(if (result == PixelCopy.SUCCESS) bitmap else null) }, handler)
  }

  /**
   * A picture of the card in the window's overlay, from the expand until the pane drew full screen. Then it grows to the
   * full screen, and fades over the pane. [pane] draws at alpha 0 until the picture covers the screen: without that,
   * the pane at its full size showed beside the picture while the pane drew (up to [REVEAL_MS]) and while it grew.
   */
  private inner class Cover(picture: Bitmap, private val from: Box, private val pane: View) {
    private val decor = window.decorView
    private val drawable = BitmapDrawable(resources, picture).apply { setBounds(from.left, from.top, from.right, from.bottom) }
    private var started = false

    init {
      decor.overlay.add(drawable)
      // It keeps drawing at alpha 0, so its first frame at the new size comes (README R49 does the same).
      pane.alpha = 0f
    }

    fun start() {
      if (started) return
      started = true
      val grow =
        ValueAnimator.ofFloat(0f, 1f).apply {
          duration = EXPAND_MS
          interpolator = DecelerateInterpolator()
          addUpdateListener { animator ->
            val f = animator.animatedValue as Float
            fun lerp(a: Int, b: Int) = (a + (b - a) * f).toInt()
            drawable.setBounds(lerp(from.left, 0), lerp(from.top, 0), lerp(from.right, decor.width), lerp(from.bottom, decor.height))
            decor.invalidate()
          }
        }
      val fade =
        ValueAnimator.ofInt(255, 0).apply {
          duration = FADE_MS
          addUpdateListener { animator ->
            drawable.alpha = animator.animatedValue as Int
            decor.invalidate()
          }
        }
      AnimatorSet().apply {
        playSequentially(grow, fade)
        grow.addListener(
          object : AnimatorListenerAdapter() {
            // Also on cancel: the pane never stays invisible.
            override fun onAnimationEnd(animation: Animator) {
              pane.alpha = 1f
            }
          }
        )
        addListener(
          object : AnimatorListenerAdapter() {
            override fun onAnimationEnd(animation: Animator) {
              pane.alpha = 1f
              decor.overlay.remove(drawable)
            }
          }
        )
        start()
      }
    }
  }

  /**
   * Moves the card with the keyboard's own animation. Android applies the end state of the insets first ([place] puts
   * the card at its new box); the card then starts at its old place and slides to the new one, frame by frame.
   */
  private inner class KeyboardFollower : WindowInsetsAnimationCompat.Callback(DISPATCH_MODE_STOP) {
    private var before: Box? = null
    private var offset = 0f

    override fun onPrepare(animation: WindowInsetsAnimationCompat) {
      if (animation.typeMask and WindowInsetsCompat.Type.ime() != 0) before = placed
    }

    override fun onStart(animation: WindowInsetsAnimationCompat, bounds: WindowInsetsAnimationCompat.BoundsCompat): WindowInsetsAnimationCompat.BoundsCompat {
      val start = before
      val end = placed
      offset = if (start != null && end != null && mode == Mode.CARD) (start.top - end.top).toFloat() else 0f
      card.translationY = offset
      expandButton.translationY = offset
      return bounds
    }

    override fun onProgress(insets: WindowInsetsCompat, running: MutableList<WindowInsetsAnimationCompat>): WindowInsetsCompat {
      val keyboard = running.firstOrNull { it.typeMask and WindowInsetsCompat.Type.ime() != 0 } ?: return insets
      val shift = offset * (1f - keyboard.interpolatedFraction)
      card.translationY = shift
      expandButton.translationY = shift
      return insets
    }

    override fun onEnd(animation: WindowInsetsAnimationCompat) {
      if (animation.typeMask and WindowInsetsCompat.Type.ime() == 0) return
      before = null
      offset = 0f
      card.translationY = 0f
      expandButton.translationY = 0f
    }
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    post { place() }
  }

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    if (paneId == null) return false
    // A touch in the card that the pane did not take stays in the card; a touch outside closes it and goes nowhere.
    // A widget pane that resizes a box ends the resize first, and the card stays open (README R59).
    val inCard = event.x >= card.left && event.x < card.right && event.y >= card.top && event.y < card.bottom
    if (event.actionMasked == MotionEvent.ACTION_DOWN && !inCard) {
      val endedEditing = (card.getChildAt(0) as? AppWidgetPaneView)?.endEditing() == true
      if (!endedEditing) close(animate = true)
    }
    return true
  }

  /** A round button with the "open in full" arrows, in the colours of the card. */
  private class ExpandButton(context: Context) : ImageView(context) {
    var light: Boolean = false
      set(value) {
        field = value
        background = GradientDrawable().apply {
          shape = GradientDrawable.OVAL
          setColor(if (value) LIGHT_BUTTON else DARK_BUTTON)
        }
        imageTintList = ColorStateList.valueOf(if (value) DARK_CARD else Color.WHITE)
      }

    init {
      setImageResource(R.drawable.ic_open_in_full)
      scaleType = ScaleType.CENTER_INSIDE
      val pad = (7 * resources.displayMetrics.density).toInt()
      setPadding(pad, pad, pad, pad)
      contentDescription = context.getString(R.string.mini_pane_expand)
      elevation = (ELEVATION_DP + 1) * resources.displayMetrics.density
      light = false
    }
  }

  companion object {
    private const val CORNER_DP = 22f
    private const val ELEVATION_DP = 12f
    private const val MARGIN_DP = 12f
    private const val GAP_DP = 8f
    private const val BUTTON_DP = 30f
    /** Between the expand button and the top of the card. */
    private const val BUTTON_GAP_DP = 6f
    /** The longest wait for the pane's first frame in the card. */
    private const val REVEAL_MS = 400L
    private const val ENTER_MS = 140L
    private const val LEAVE_MS = 120L
    private const val EXPAND_MS = 220L
    private const val FADE_MS = 140L
    private const val ENTER_SCALE = 0.92f
    private const val LEAVE_SCALE = 0.96f
    /** `--card` of web/launcher/src/styles.css without its alpha, and a light card for light wallpapers. */
    const val DARK_CARD = 0xFF2E2E32.toInt()
    const val LIGHT_CARD = 0xFFF2F2F5.toInt()
    private const val DARK_BUTTON = 0xCC1C1C1F.toInt()
    private const val LIGHT_BUTTON = 0xCCFFFFFF.toInt()
  }
}
