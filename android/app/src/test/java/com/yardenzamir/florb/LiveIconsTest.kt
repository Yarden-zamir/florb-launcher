package com.yardenzamir.florb

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

/** Live icons reach the launcher pages with addresses on the launcher origin, or not at all (README R36). */
class LiveIconsTest {
  private val address = { file: String -> if (file.startsWith("file:///icons/")) "https://appassets.androidplatform.net/icons/pack/${file.removePrefix("file:///icons/")}" else "" }

  @Test
  fun `turns the image files of calendars and clocks into launcher addresses`() {
    val days = JSONArray((1..31).map { "file:///icons/day$it.png" })
    val calendar = LauncherAppList.liveAddresses(JSONObject().put("kind", "calendar").put("days", days), address)!!
    assertEquals("https://appassets.androidplatform.net/icons/pack/day6.png", calendar.getJSONArray("days").getString(5))
    val clock =
      JSONObject()
        .put("kind", "clock")
        .put("face", "file:///icons/face.png")
        .put("hour", JSONObject().put("image", "file:///icons/h.png").put("from", 0).put("to", 3600))
        .put("minute", JSONObject.NULL)
        .put("defaultHour", 10)
        .put("defaultMinute", 10)
    val converted = LauncherAppList.liveAddresses(clock, address)!!
    assertEquals("https://appassets.androidplatform.net/icons/pack/h.png", converted.getJSONObject("hour").getString("image"))
    assertEquals(JSONObject.NULL, converted.get("minute"))
  }

  @Test
  fun `drops a live icon with an image outside the icon folders, and refuses unknown kinds`() {
    assertNull(LauncherAppList.liveAddresses(JSONObject().put("kind", "clock").put("face", "file:///data/secret.png").put("hour", JSONObject.NULL).put("minute", JSONObject.NULL).put("defaultHour", 0).put("defaultMinute", 0), address))
    assertThrows(IllegalArgumentException::class.java) { LauncherAppList.liveAddresses(JSONObject().put("kind", "video"), address) }
  }
}
