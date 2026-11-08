package com.yardenzamir.florb

import android.annotation.SuppressLint
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.CancellationSignal
import android.provider.CalendarContract
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.roundToInt

/**
 * The phone side of the At a Glance tile (README R74): the next calendar events, the calendar app, and the weather from
 * Open-Meteo. The page names no address: Florb builds the two Open-Meteo addresses itself, with a city from the layout
 * or the phone's coarse location rounded to 2 decimals (about 1 km). No cookies, no cache, no other host.
 */
object Glance {
  private const val HOUR_MS = 60L * 60 * 1000
  /** Events that the tile can show: from 12 hours back (an event that runs now) to 7 days ahead. */
  private const val BACK_MS = 12 * HOUR_MS
  private const val AHEAD_MS = 7 * 24 * HOUR_MS
  /** The most events of one answer. The page picks the next one. */
  const val EVENTS_LIMIT = 10
  const val CITY_LIMIT = 100
  private const val TIMEOUT_MS = 8000
  /** The largest answer of Open-Meteo that Florb reads. */
  private const val BODY_LIMIT = 64 * 1024

  /** Instances of visible calendars that did not end before [now], first begin first: `CalendarEvent` of protocol.ts. */
  fun upcomingEvents(context: Context, now: Long): JSONArray {
    val builder = CalendarContract.Instances.CONTENT_URI.buildUpon()
    ContentUris.appendId(builder, now - BACK_MS)
    ContentUris.appendId(builder, now + AHEAD_MS)
    val columns =
      arrayOf(
        CalendarContract.Instances.EVENT_ID,
        CalendarContract.Instances.TITLE,
        CalendarContract.Instances.BEGIN,
        CalendarContract.Instances.END,
        CalendarContract.Instances.ALL_DAY,
        CalendarContract.Instances.EVENT_LOCATION,
        CalendarContract.Instances.DISPLAY_COLOR,
      )
    val events = JSONArray()
    context.contentResolver
      .query(builder.build(), columns, "${CalendarContract.Instances.VISIBLE} = 1 AND ${CalendarContract.Instances.END} > ?", arrayOf(now.toString()), "${CalendarContract.Instances.BEGIN} ASC")
      ?.use { cursor ->
        while (events.length() < EVENTS_LIMIT && cursor.moveToNext()) {
          val title = cursor.getString(1)?.trim()?.takeIf { it.isNotEmpty() } ?: continue
          events.put(
            JSONObject()
              .put("id", cursor.getLong(0))
              .put("title", title.take(ContactDetails.VALUE_LIMIT))
              .put("begin", cursor.getLong(2))
              .put("end", cursor.getLong(3))
              .put("allDay", cursor.getInt(4) != 0)
              .also { json ->
                cursor.getString(5)?.trim()?.takeIf { it.isNotEmpty() }?.let { json.put("location", it.take(ContactDetails.VALUE_LIMIT)) }
                if (!cursor.isNull(6)) json.put("color", String.format("#%06x", cursor.getInt(6) and 0xffffff))
              }
          )
        }
      }
    return events
  }

  /** The calendar app on the day of [now]: Android's calendar address, which every calendar app takes. */
  fun calendarIntent(now: Long): Intent {
    val uri = CalendarContract.CONTENT_URI.buildUpon().appendPath("time").also { ContentUris.appendId(it, now) }.build()
    return Intent(Intent.ACTION_VIEW, uri)
  }

  /** A place for the weather: coordinates rounded to 2 decimals, and a name when it came from a city. */
  data class Place(val latitude: Double, val longitude: Double, val name: String?)

  /** Rounds to 2 decimals, so no address holds a finer place than about 1 km. */
  fun coarse(value: Double): Double = (value * 100).roundToInt() / 100.0

  fun geocodeAddress(city: String): String =
    "https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=" + URLEncoder.encode(city, "UTF-8")

  fun forecastAddress(place: Place, fahrenheit: Boolean): String =
    "https://api.open-meteo.com/v1/forecast?latitude=${coarse(place.latitude)}&longitude=${coarse(place.longitude)}" +
      "&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min&forecast_days=1&timezone=auto" +
      (if (fahrenheit) "&temperature_unit=fahrenheit" else "")

  /** The first result of the geocoding answer, or null when the city is unknown. */
  fun parseGeocode(body: String): Place? {
    val results = (JSONTokener(body).nextValue() as? JSONObject)?.optJSONArray("results") ?: return null
    val first = results.optJSONObject(0) ?: return null
    if (!first.has("latitude") || !first.has("longitude")) return null
    return Place(coarse(first.getDouble("latitude")), coarse(first.getDouble("longitude")), first.optString("name").takeIf { it.isNotEmpty() }?.take(CITY_LIMIT))
  }

  /** `Weather` of protocol.ts from the forecast answer. Throws [JSONException] when a field is missing. */
  fun parseForecast(body: String, place: Place, fahrenheit: Boolean, now: Long): JSONObject {
    val root = JSONTokener(body).nextValue() as? JSONObject ?: throw JSONException("The forecast is not an object")
    val current = root.getJSONObject("current")
    val daily = root.getJSONObject("daily")
    return JSONObject()
      .put("temperature", current.getDouble("temperature_2m").roundToInt())
      .put("code", current.getInt("weather_code"))
      .put("isDay", current.getInt("is_day") == 1)
      .put("high", daily.getJSONArray("temperature_2m_max").getDouble(0).roundToInt())
      .put("low", daily.getJSONArray("temperature_2m_min").getDouble(0).roundToInt())
      .put("unit", if (fahrenheit) "f" else "c")
      .put("place", place.name ?: JSONObject.NULL)
      .put("at", now)
  }

  private val geocoded = mutableMapOf<String, Place>()

  /**
   * The weather at [city], else at the phone's coarse location when [locationAllowed]. Runs off the UI thread: it
   * waits for the network and for a location fix. Throws [IllegalStateException] with a short reason.
   */
  fun weather(context: Context, city: String?, fahrenheit: Boolean, locationAllowed: Boolean, now: Long): JSONObject {
    val place =
      if (city != null) {
        synchronized(geocoded) { geocoded[city] } ?: (parseGeocode(get(geocodeAddress(city))) ?: throw IllegalStateException("No place is called $city")).also { synchronized(geocoded) { geocoded[city] = it } }
      } else {
        if (!locationAllowed) throw IllegalStateException("noPlace")
        val location = coarseLocation(context) ?: throw IllegalStateException("The phone has no location yet")
        Place(coarse(location.latitude), coarse(location.longitude), null)
      }
    return parseForecast(get(forecastAddress(place, fahrenheit)), place, fahrenheit, now)
  }

  /** The newest last known location of any provider, else one new network fix (Android 11 and later, at most 8 s). */
  @SuppressLint("MissingPermission")
  private fun coarseLocation(context: Context): Location? {
    val manager = context.getSystemService(LocationManager::class.java) ?: return null
    val known = manager.getProviders(true).mapNotNull { runCatching { manager.getLastKnownLocation(it) }.getOrNull() }.maxByOrNull { it.time }
    if (known != null || Build.VERSION.SDK_INT < Build.VERSION_CODES.R || !manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) return known
    val latch = CountDownLatch(1)
    var fix: Location? = null
    val cancel = CancellationSignal()
    manager.getCurrentLocation(LocationManager.NETWORK_PROVIDER, cancel, context.mainExecutor) { location ->
      fix = location
      latch.countDown()
    }
    if (!latch.await(TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)) cancel.cancel()
    return fix
  }

  /** GET [address] (one of the two Open-Meteo addresses above) with no cookies and no cache. */
  private fun get(address: String): String {
    // HttpURLConnection sends cookies only through a default CookieHandler. Florb sets none; refuse if one appears.
    if (java.net.CookieHandler.getDefault() != null) throw IllegalStateException("A cookie handler is set, so Florb sends no weather request")
    val connection = URL(address).openConnection() as HttpURLConnection
    try {
      connection.connectTimeout = TIMEOUT_MS
      connection.readTimeout = TIMEOUT_MS
      connection.useCaches = false
      connection.instanceFollowRedirects = false
      connection.setRequestProperty("Accept", "application/json")
      if (connection.responseCode != 200) throw IllegalStateException("Open-Meteo answered ${connection.responseCode}")
      val bytes = connection.inputStream.use { it.readNBytesCompat(BODY_LIMIT + 1) }
      if (bytes.size > BODY_LIMIT) throw IllegalStateException("The Open-Meteo answer is too large")
      return String(bytes, Charsets.UTF_8)
    } finally {
      connection.disconnect()
    }
  }

  private fun java.io.InputStream.readNBytesCompat(limit: Int): ByteArray {
    val out = java.io.ByteArrayOutputStream()
    val buffer = ByteArray(8192)
    while (out.size() < limit) {
      val read = read(buffer, 0, minOf(buffer.size, limit - out.size()))
      if (read < 0) break
      out.write(buffer, 0, read)
    }
    return out.toByteArray()
  }
}

/**
 * Status lines of panes for the At a Glance tile (README R74): a pane's page sets `<meta name="florb-glance"
 * content="…">` in its main frame, and [PaneView] reports it. One line per pane, at most [TEXT_LIMIT] characters, plain
 * text. They stay in memory: a pane reports its line again when it loads.
 */
class GlanceLines {
  private val lines = linkedMapOf<String, String>()

  /** Returns true when the line of [paneId] changed. An empty [text] removes it. */
  fun set(paneId: String, text: String): Boolean {
    val clean = clean(text)
    val old = lines[paneId]
    if (clean.isEmpty()) return lines.remove(paneId) != null
    lines[paneId] = clean
    return old != clean
  }

  /** `{paneId: text}` of the panes in [paneIds]; lines of removed panes are left out. */
  fun json(paneIds: Set<String>): JSONObject = JSONObject().also { json -> lines.filterKeys { it in paneIds }.forEach { (id, text) -> json.put(id, text) } }

  companion object {
    const val TEXT_LIMIT = 80

    /** One line: control characters become spaces, runs of space become one, at most [TEXT_LIMIT] characters. */
    fun clean(text: String): String =
      text.map { if (it.isISOControl() || it.isWhitespace()) ' ' else it }.joinToString("").split(' ').filter { it.isNotEmpty() }.joinToString(" ").take(TEXT_LIMIT)
  }
}
