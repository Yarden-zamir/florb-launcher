package com.yardenzamir.florb

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The events of a drag that the app list hands to Home (README R87). */
class CarryTest {
  private val sent = mutableListOf<JSONObject>()
  /** Home's page sits [offset] window pixels to the right, at density 2. */
  private var offset = 0f
  private val carry = Carry("home", "com.example", { x, y -> ((x - offset) / 2.0) to (y / 2.0) }) { sent.add(it) }

  private fun phases() = sent.map { it.getString("phase") }

  @Test
  fun `sends start with the app, the moves, and end in CSS pixels of Home`() {
    carry.start(100f, 200f)
    carry.touch(Carry.Touch.MOVE, 120f, 220f)
    carry.touch(Carry.Touch.UP, 140f, 240f)
    carry.touch(Carry.Touch.MOVE, 160f, 260f)
    assertEquals(listOf("start", "move", "end"), phases())
    assertEquals("com.example", sent[0].getString("packageName"))
    assertEquals(50.0, sent[0].getDouble("x"), 0.0)
    assertEquals(120.0, sent[2].getDouble("y"), 0.0)
    assertEquals("carry", sent[2].getString("type"))
    assertTrue(carry.ended)
  }

  @Test
  fun `a page that slides under a still finger gets a move, once per change`() {
    offset = 400f
    carry.start(500f, 100f)
    offset = 200f
    carry.moved()
    carry.moved()
    assertEquals(listOf("start", "move"), phases())
    assertEquals(150.0, sent[1].getDouble("x"), 0.0)
  }

  @Test
  fun `a cancel ends the carry once, without a point`() {
    carry.start(0f, 0f)
    carry.touch(Carry.Touch.CANCEL, 10f, 10f)
    carry.cancel()
    carry.touch(Carry.Touch.UP, 10f, 10f)
    assertEquals(listOf("start", "cancel"), phases())
    assertEquals(false, sent[1].has("x"))
  }
}
