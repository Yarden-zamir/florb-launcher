package com.yardenzamir.florb

import com.yardenzamir.florb.BridgeMessages.Refused
import com.yardenzamir.florb.BridgeMessages.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The At a Glance tile (README R74): its bridge messages, the Open-Meteo addresses and answers, and status lines. */
class GlanceTest {
  @Test
  fun `reads the glance requests, for the bundled pages only, and keeps the weather off the search thread`() {
    assertEquals(Request.Weather(1, "Tel Aviv", false), BridgeMessages.parse("""{"id":1,"type":"weather","city":"Tel Aviv","fahrenheit":false}"""))
    assertEquals(Request.Weather(1, null, true), BridgeMessages.parse("""{"id":1,"type":"weather","fahrenheit":true}"""))
    assertThrows(Refused::class.java) { BridgeMessages.parse("""{"id":1,"type":"weather","city":"","fahrenheit":true}""") }
    assertThrows(Refused::class.java) { BridgeMessages.parse("""{"id":1,"type":"weather","city":"${"x".repeat(Glance.CITY_LIMIT + 1)}","fahrenheit":true}""") }
    assertThrows(Refused::class.java) { BridgeMessages.parse("""{"id":1,"type":"weather"}""") }
    assertEquals(Request.RequestPermission(2, BridgeMessages.Permission.LOCATION), BridgeMessages.parse("""{"id":2,"type":"requestPermission","permission":"location"}"""))
    for (text in listOf("""{"id":1,"type":"upcomingEvents"}""", """{"id":1,"type":"openCalendar"}""", """{"id":1,"type":"weather","fahrenheit":false}""")) {
      assertTrue(text, BridgeMessages.bundledOnly(BridgeMessages.parse(text)))
    }
    assertTrue(BridgeMessages.waitsForNetwork(Request.Weather(1, null, false)))
    assertTrue(BridgeMessages.readsOffMainThread(Request.UpcomingEvents(1)))
    assertFalse(BridgeMessages.waitsForNetwork(Request.UpcomingEvents(1)))
  }

  @Test
  fun `builds only Open-Meteo addresses, with coordinates of 2 decimals`() {
    val place = Glance.Place(32.08534, 34.78177, null)
    assertEquals(
      "https://api.open-meteo.com/v1/forecast?latitude=32.09&longitude=34.78&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min&forecast_days=1&timezone=auto",
      Glance.forecastAddress(place, fahrenheit = false),
    )
    assertTrue(Glance.forecastAddress(place, fahrenheit = true).endsWith("&temperature_unit=fahrenheit"))
    assertEquals("https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=S%C3%A3o+Paulo%26x%3D1", Glance.geocodeAddress("São Paulo&x=1"))
    assertEquals(-0.01, Glance.coarse(-0.0149), 0.0)
  }

  @Test
  fun `reads the geocoding and forecast answers`() {
    assertEquals(Glance.Place(52.37, 4.89, "Amsterdam"), Glance.parseGeocode("""{"results":[{"name":"Amsterdam","latitude":52.37403,"longitude":4.88969}]}"""))
    assertNull(Glance.parseGeocode("""{"generationtime_ms":0.2}"""))
    val weather =
      Glance.parseForecast(
        """{"current":{"temperature_2m":17.6,"weather_code":3,"is_day":1},"daily":{"temperature_2m_max":[21.2],"temperature_2m_min":[12.4]}}""",
        Glance.Place(52.37, 4.89, "Amsterdam"),
        fahrenheit = false,
        now = 5,
      )
    assertEquals(
      mapOf("temperature" to 18, "code" to 3, "isDay" to true, "high" to 21, "low" to 12, "unit" to "c", "place" to "Amsterdam", "at" to 5L),
      weather.keys().asSequence().associateWith { weather.get(it) },
    )
    assertThrows(org.json.JSONException::class.java) { Glance.parseForecast("""{"current":{}}""", Glance.Place(0.0, 0.0, null), false, 0) }
  }

  @Test
  fun `keeps one clean line per pane, and only for panes of the layout`() {
    val lines = GlanceLines()
    assertTrue(lines.set("groceries", "  next order:\n Tue\t9:00 "))
    assertFalse(lines.set("groceries", "next order: Tue 9:00"))
    assertTrue(lines.set("other", "x".repeat(200)))
    assertEquals("""{"groceries":"next order: Tue 9:00"}""", lines.json(setOf("groceries")).toString())
    assertEquals(GlanceLines.TEXT_LIMIT, lines.json(setOf("other")).getString("other").length)
    assertTrue(lines.set("groceries", ""))
    assertFalse(lines.set("groceries", "   "))
    assertEquals("{}", lines.json(setOf("groceries")).toString())
  }
}
