package com.yardenzamir.florb

import com.yardenzamir.florb.WidgetCorners.Part
import com.yardenzamir.florb.WidgetCorners.Shape
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

class WidgetCornersTest {
  private data class Node(val name: String, val id: Int = 0, val background: Boolean = false, val visible: Boolean = true, val ownClip: Boolean = false, val children: List<Node> = emptyList())

  private object Nodes : WidgetCorners.Tree<Node> {
    override fun id(view: Node) = view.id

    override fun children(view: Node) = view.children

    override fun visible(view: Node) = view.visible

    override fun hasBackground(view: Node) = view.background

    override fun clipsToOwnOutline(view: Node) = view.ownClip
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

  @Test
  fun `a marked background that clips to its own outline keeps its shape`() {
    // The Pixel clock's Scallop face: @android:id/background with clipToOutline and a circle (README R59).
    val circle = Node("circle", id = backgroundId, background = true, ownClip = true)
    assertNull(WidgetCorners.backgroundToRound(Node("root", children = listOf(circle)), Nodes, backgroundId))
    val marked = Node("marked", id = backgroundId, background = true)
    assertSame(marked, WidgetCorners.backgroundToRound(Node("root", children = listOf(marked)), Nodes, backgroundId))
    // An own clip on a view without the id is not an opt-out: radius 0 turns that clip off.
    val root = Node("root", background = true, ownClip = true)
    assertSame(root, WidgetCorners.backgroundToRound(root, Nodes, backgroundId))
  }

  private sealed interface Fake {
    data class Gradient(val shape: Shape, val rounded: Boolean) : Fake

    data class Group(val children: List<Fake>) : Fake

    data class Other(val name: String) : Fake
  }

  private fun part(fake: Fake): Part<Fake> =
    when (fake) {
      is Fake.Gradient -> Part.Gradient(fake.shape, fake.rounded)
      is Fake.Group -> Part.Group(fake.children)
      is Fake.Other -> Part.Other
    }

  @Test
  fun `only rectangles with round corners take the radius`() {
    val roundRect = Fake.Gradient(Shape.RECTANGLE, rounded = true)
    assertEquals(listOf(roundRect), WidgetCorners.roundRects(roundRect, ::part))
    for (other in listOf(Fake.Gradient(Shape.RECTANGLE, rounded = false), Fake.Gradient(Shape.OVAL, rounded = true), Fake.Gradient(Shape.RING, rounded = true), Fake.Other("path"), Fake.Other("bitmap"))) {
      assertEquals(emptyList<Fake>(), WidgetCorners.roundRects(other, ::part))
    }
  }

  @Test
  fun `a layer with mixed children changes only its round rectangles, also nested`() {
    val card = Fake.Gradient(Shape.RECTANGLE, rounded = true)
    val inset = Fake.Gradient(Shape.RECTANGLE, rounded = true)
    val layers = Fake.Group(listOf(Fake.Gradient(Shape.OVAL, rounded = false), card, Fake.Other("vector"), Fake.Group(listOf(inset, Fake.Other("bitmap")))))
    assertEquals(listOf(card, inset), WidgetCorners.roundRects(layers, ::part))
  }
}
