package com.yardenzamir.florb

import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.CalendarContract
import org.json.JSONArray
import org.json.JSONObject

/**
 * Calendar events in search (README R54): the events of visible calendars from [SearchRules.EVENT_DAYS_BACK] days back
 * to [SearchRules.EVENT_DAYS_AHEAD] days ahead whose title, place or description holds the query. The caller checks
 * the Calendar permission first. [search] runs off the UI thread, like contacts.
 */
object CalendarSearch {
  private const val DAY_MS = 24L * 60 * 60 * 1000
  /** Instances that one query reads at most before the order. */
  private const val CANDIDATES = 100
  private val COLUMNS =
    arrayOf(
      CalendarContract.Instances.EVENT_ID,
      CalendarContract.Instances.TITLE,
      CalendarContract.Instances.BEGIN,
      CalendarContract.Instances.END,
      CalendarContract.Instances.ALL_DAY,
      CalendarContract.Instances.EVENT_LOCATION,
      CalendarContract.Instances.DISPLAY_COLOR,
    )

  fun search(context: Context, query: String, now: Long): JSONArray {
    val builder = CalendarContract.Instances.CONTENT_SEARCH_URI.buildUpon()
    ContentUris.appendId(builder, now - SearchRules.EVENT_DAYS_BACK * DAY_MS)
    ContentUris.appendId(builder, now + SearchRules.EVENT_DAYS_AHEAD * DAY_MS)
    builder.appendPath(query)
    return JSONArray(SearchRules.orderEvents(read(context, builder.build(), CANDIDATES), now).map(::json))
  }

  /** The instances of visible calendars at [uri] that have a title, first begin first, at most [limit]. [endAfter]: only those that end later. */
  fun read(context: Context, uri: Uri, limit: Int, endAfter: Long = Long.MIN_VALUE): List<SearchRules.Event> {
    val events = mutableListOf<SearchRules.Event>()
    val shown = "${CalendarContract.Instances.VISIBLE} = 1 AND ${CalendarContract.Instances.END} > ?"
    context.contentResolver.query(uri, COLUMNS, shown, arrayOf(endAfter.toString()), "${CalendarContract.Instances.BEGIN} ASC")?.use { cursor ->
      while (events.size < limit && cursor.moveToNext()) {
        val title = cursor.getString(1)?.trim()?.ifEmpty { null } ?: continue
        val color = if (cursor.isNull(6)) null else cursor.getInt(6)
        events += SearchRules.Event(cursor.getLong(0), title, cursor.getLong(2), cursor.getLong(3), cursor.getInt(4) != 0, cursor.getString(5)?.trim()?.ifEmpty { null }, color)
      }
    }
    return events
  }

  /** `CalendarEvent` of protocol.ts. */
  fun json(event: SearchRules.Event): JSONObject =
    JSONObject()
      .put("id", event.id)
      .put("title", event.title.take(ContactDetails.VALUE_LIMIT))
      .put("begin", event.begin)
      .put("end", event.end)
      .put("allDay", event.allDay)
      // put leaves out a null.
      .put("location", event.location?.take(ContactDetails.VALUE_LIMIT))
      .put("color", event.color?.let { String.format("#%06x", it and 0xffffff) })

  /** The calendar app on the event, at the instance that starts at [begin]. Null when the event is gone. */
  fun intentFor(context: Context, eventId: Long, begin: Long, end: Long): Intent? {
    val uri = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, eventId)
    val exists = context.contentResolver.query(uri, arrayOf(CalendarContract.Events._ID), null, null, null)?.use { it.moveToFirst() } == true
    if (!exists) return null
    return Intent(Intent.ACTION_VIEW, uri).putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, begin).putExtra(CalendarContract.EXTRA_EVENT_END_TIME, end)
  }
}
