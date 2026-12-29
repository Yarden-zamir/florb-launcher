package com.yardenzamir.florb

import android.annotation.SuppressLint
import android.appwidget.AppWidgetHostView
import android.content.Context
import android.graphics.Outline
import android.graphics.Rect
import android.graphics.drawable.Drawable
import android.graphics.drawable.DrawableContainer
import android.graphics.drawable.DrawableWrapper
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.os.Build
import android.os.Bundle
import android.util.SizeF
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.widget.RemoteViews
import androidx.annotation.RequiresApi
import java.util.Collections
import java.util.WeakHashMap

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
