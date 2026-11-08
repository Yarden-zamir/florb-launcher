package com.yardenzamir.florb

/**
 * Which view of a widget draws its background, so the box radius (README R59) applies to it too. The same rule as
 * Launcher3's `RoundedCornerEnforcement.findBackground`: the one view with the id `@android:id/background`, else the
 * first visible view with a background along the chain of first children under the widget's root. Free of Android
 * views ([Tree]), so JVM tests cover it.
 */
object WidgetCorners {
  /** How to read a view tree of type [V]. */
  interface Tree<V> {
    fun id(view: V): Int

    fun children(view: V): List<V>

    fun visible(view: V): Boolean

    fun hasBackground(view: V): Boolean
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
}
