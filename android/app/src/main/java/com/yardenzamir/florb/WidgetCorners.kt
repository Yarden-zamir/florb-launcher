package com.yardenzamir.florb

/**
 * Which view of a widget draws its background, and which shapes in it take the box radius (README R59). The view
 * lookup is Launcher3's `RoundedCornerEnforcement`: the one view with the id `@android:id/background`, else the first
 * visible view with a background along the chain of first children under the widget's root. Free of Android views
 * and drawables ([Tree], [Part]), so JVM tests cover it.
 */
object WidgetCorners {
  /** How to read a view tree of type [V]. */
  interface Tree<V> {
    fun id(view: V): Int

    fun children(view: V): List<V>

    fun visible(view: V): Boolean

    fun hasBackground(view: V): Boolean

    /** True when the widget clips [view] to an outline of its own, not to Florb's box outline. */
    fun clipsToOwnOutline(view: V): Boolean
  }

  /** The shape of a `GradientDrawable`. */
  enum class Shape {
    RECTANGLE,
    OVAL,
    LINE,
    RING,
  }

  /** What one drawable of a widget background is, for the corner rule. */
  sealed interface Part<out D> {
    /** A `GradientDrawable`. [rounded]: it has a corner radius or per-corner radii now, or Florb set its radius. */
    data class Gradient(val shape: Shape, val rounded: Boolean) : Part<Nothing>

    /** A layer, inset, state or other wrapper drawable: the rule looks at each child. */
    data class Group<D>(val children: List<D>) : Part<D>

    /** Any other drawable: a path, a vector, a bitmap, a nine-patch, a colour. */
    data object Other : Part<Nothing>
  }

  /** The background view of the widget whose content is [content], or null when the widget draws no background. */
  fun <V> findBackground(content: V, tree: Tree<V>, backgroundId: Int): V? {
    val marked = mutableListOf<V>()
    fun collect(view: V) {
      if (tree.id(view) == backgroundId) marked += view
      tree.children(view).forEach(::collect)
    }
    collect(content)
    if (marked.size == 1) return marked.single()
    var current: V? = content
    while (current != null && tree.visible(current)) {
      if (tree.hasBackground(current)) return current
      current = tree.children(current).firstOrNull()
    }
    return null
  }

  /**
   * The background view that takes the box radius, or null. Null also when the widget keeps its own shape: its
   * `@android:id/background` view clips to its own outline (Launcher3's `hasAppWidgetOptedOut`), for example the
   * circle behind the Pixel clock's Scallop face.
   */
  fun <V> backgroundToRound(content: V, tree: Tree<V>, backgroundId: Int): V? {
    val background = findBackground(content, tree, backgroundId) ?: return null
    return background.takeUnless { tree.id(it) == backgroundId && tree.clipsToOwnOutline(it) }
  }

  /**
   * The drawables in [drawable] that take the box radius: each rectangle `GradientDrawable` with round corners, also
   * inside groups. Other shapes (an oval, a ring, a square rectangle, a path, a bitmap) never change.
   */
  fun <D> roundRects(drawable: D, part: (D) -> Part<D>): List<D> =
    when (val kind = part(drawable)) {
      is Part.Gradient -> if (kind.shape == Shape.RECTANGLE && kind.rounded) listOf(drawable) else emptyList()
      is Part.Group -> kind.children.flatMap { roundRects(it, part) }
      Part.Other -> emptyList()
    }
}
