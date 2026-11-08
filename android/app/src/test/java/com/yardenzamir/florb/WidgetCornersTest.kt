package com.yardenzamir.florb

import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

class WidgetCornersTest {
  private data class Node(val name: String, val id: Int = 0, val background: Boolean = false, val visible: Boolean = true, val children: List<Node> = emptyList())

  private object Nodes : WidgetCorners.Tree<Node> {
    override fun id(view: Node) = view.id

    override fun children(view: Node) = view.children

    override fun visible(view: Node) = view.visible

    override fun hasBackground(view: Node) = view.background
  }

  private val backgroundId = 0x1020000

  @Test
  fun `the one view with the background id is the background, also deep in the tree`() {
    val marked = Node("marked", id = backgroundId)
    val content = Node("root", background = true, children = listOf(Node("row", children = listOf(marked))))
    assertSame(marked, WidgetCorners.findBackground(content, Nodes, backgroundId))
  }

  @Test
  fun `without one marked view, the first visible view with a background along the first children`() {
    // Google Calendar's widget: no marked view, its root layout draws the rounded background.
    val inner = Node("inner", background = true)
    val content = Node("root", children = listOf(Node("first", background = true, children = listOf(inner)), Node("second", background = true)))
    assertSame(content.children[0], WidgetCorners.findBackground(content, Nodes, backgroundId))
    val twoMarked = Node("root", background = true, children = listOf(Node("a", id = backgroundId), Node("b", id = backgroundId)))
    assertSame(twoMarked, WidgetCorners.findBackground(twoMarked, Nodes, backgroundId))
  }

  @Test
  fun `a hidden view or a widget with no background has no background view`() {
    assertNull(WidgetCorners.findBackground(Node("root", children = listOf(Node("child"))), Nodes, backgroundId))
    assertNull(WidgetCorners.findBackground(Node("root", children = listOf(Node("hidden", background = true, visible = false))), Nodes, backgroundId))
  }
}
