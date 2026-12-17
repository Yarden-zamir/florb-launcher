package com.yardenzamir.florb

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The write of README R86: only when each key still holds the value that JavaScript read. */
class GoneAppsTest {
  private val home = """{"items":[{"id":"a","col":0,"row":0,"w":1,"h":1,"tile":{"kind":"app","packageName":"com.gone"}}]}"""
  private val data = JSONObject("""{"pane:home":$home,"dock":[],"grid":{"columns":5}}""")

  @Test
  fun `writes the keys when each key still holds its value`() {
    val before = JSONObject().put("pane:home", JSONObject(home))
    val after = JSONObject().put("pane:home", JSONObject("""{"items":[]}""")).put("dock", JSONObject.NULL)
    val next = GoneApps.applyIfSame(data, before, after)!!
    assertEquals(0, next.getJSONObject("pane:home").getJSONArray("items").length())
    assertFalse(next.has("dock"))
    assertEquals(5, next.getJSONObject("grid").getInt("columns"))
    // The stored data itself does not change.
    assertEquals(1, data.getJSONObject("pane:home").getJSONArray("items").length())
  }

  @Test
  fun `writes nothing when a page wrote a key since the read`() {
    val read = JSONObject().put("pane:home", JSONObject("""{"items":[]}"""))
    assertNull(GoneApps.applyIfSame(data, read, JSONObject().put("pane:home", JSONObject("""{"items":[]}"""))))
    assertNull(GoneApps.applyIfSame(data, JSONObject().put("pane:other", JSONObject("{}")), JSONObject()))
  }

  @Test
  fun `compares JSON in any key order, and numbers by value`() {
    assertTrue(GoneApps.sameJson(JSONObject("""{"a":1,"b":[1,{"c":true}]}"""), JSONObject("""{"b":[1.0,{"c":true}],"a":1}""")))
    assertFalse(GoneApps.sameJson(JSONObject("""{"a":1}"""), JSONObject("""{"a":1,"b":null}""")))
    assertFalse(GoneApps.sameJson(JSONArray("[1,2]"), JSONArray("[2,1]")))
    assertTrue(GoneApps.sameJson(JSONObject.NULL, null))
    assertFalse(GoneApps.sameJson("1", 1))
  }
}
