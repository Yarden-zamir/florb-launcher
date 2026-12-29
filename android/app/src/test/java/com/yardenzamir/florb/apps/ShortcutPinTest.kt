package com.yardenzamir.florb.apps

import org.json.JSONException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class ShortcutPinTest {
  private fun place(data: String?, vararg panes: String) = ShortcutPin.place(data?.let(::JSONObject), panes.toList(), "id1", "com.chrome", "s1", "News")

  private val full = """{"items":[{"id":"w","col":0,"row":0,"w":3,"h":4,"tile":{"kind":"portal","paneId":"x"}}]}"""
  private val small = """"grid":{"columns":3,"rows":4}"""

  @Test
  fun `takes the first free cell and keeps the other tiles and fields`() {
    val home = """{"later":1,"items":[{"id":"f","col":0,"row":0,"w":2,"h":2,"tile":{"kind":"folder"}},{"id":"a","col":2,"row":0,"w":1,"h":1,"tile":{"kind":"app","packageName":"com.a"}}]}"""
    val placed = place("""{$small,"pane:home":$home}""", "home")!!
    val items = placed.value.getJSONArray("items")
    assertEquals("home", placed.paneId)
    assertEquals(1, placed.value.getInt("later"))
    assertEquals(3, items.length())
    val item = items.getJSONObject(2)
    assertEquals(listOf(2, 1, 1, 1), listOf("col", "row", "w", "h").map(item::getInt))
    val tile = item.getJSONObject("tile")
    assertEquals(listOf("shortcut", "com.chrome", "s1", "News"), listOf("kind", "packageName", "shortcutId", "label").map(tile::getString))
  }

  @Test
  fun `a full Home sends it to the next grid, and no room places nothing`() {
    assertEquals("second", place("""{$small,"pane:home":$full}""", "home", "second")!!.paneId)
    assertNull(place("""{$small,"pane:home":$full}""", "home"))
    assertNull(place(null))
  }

  @Test
  fun `an empty layout takes it at the first cell`() {
    assertEquals(0, place(null, "home")!!.value.getJSONArray("items").getJSONObject(0).getInt("col"))
  }

  @Test
  fun `data that does not read is never written over`() {
    assertThrows(JSONException::class.java) { place("""{"pane:home":{"items":"x"}}""", "home") }
    assertThrows(JSONException::class.java) { place("""{"pane:home":[]}""", "home") }
  }
}
