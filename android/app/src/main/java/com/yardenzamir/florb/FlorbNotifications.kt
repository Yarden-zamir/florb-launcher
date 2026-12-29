package com.yardenzamir.florb

import android.app.ActivityOptions
import android.app.Notification
import android.app.NotificationChannel
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.os.Parcelable
import android.os.UserHandle
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationManagerCompat
import com.yardenzamir.florb.apps.AppPlatform
import java.lang.ref.WeakReference
import org.json.JSONArray
import org.json.JSONObject

/**
 * Florb's notification listener: the source of the notification dots and of the notifications in the long-press menu
 * (README R32). Android binds it only after the person allows Notification access for Florb. It follows the rules of
 * Launcher3's `NotificationListener`, so the dots match the Pixel launcher:
 *
 * - no dot for a channel that cannot show a badge (`Ranking.canShowBadge`);
 * - no group summaries (their children count), and no notification without a title and a text;
 * - no ongoing notification of the default "Miscellaneous" channel.
 *
 * Callbacks run on the main thread, so [Notifications] needs no locks.
 */
class FlorbNotifications : NotificationListenerService() {

  // Each callback runs in the Home process: one bad notification must not end Home (README R79).
  override fun onListenerConnected() =
    Guard.run("notification listener connected") {
      Notifications.service = WeakReference(this)
      rebuild()
    }

  override fun onListenerDisconnected() =
    Guard.run("notification listener disconnected") {
      Notifications.service = null
      Notifications.replace(emptyList())
    }

  override fun onNotificationPosted(sbn: StatusBarNotification, rankingMap: RankingMap) = Guard.run("notification posted") { rebuild() }

  override fun onNotificationRemoved(sbn: StatusBarNotification, rankingMap: RankingMap) = Guard.run("notification removed") { rebuild() }

  override fun onNotificationRankingUpdate(rankingMap: RankingMap) = Guard.run("notification ranking") { rebuild() }

  /** Reads all active notifications again. A few dozen at most, so this is cheaper than keeping a second copy in step. */
  private fun rebuild() {
    val list =
      try {
        activeNotifications.orEmpty().toList()
      } catch (_: SecurityException) {
        // The person turned off the access between two callbacks.
        emptyList()
      }
    val apps = AppPlatform.get(this)
    // The counts go to every launcher pane, so notifications of the private space stay in Android's own shade (README R90).
    Notifications.replace(list.filterNot { filteredOut(it) || apps.isPrivate(it.user) }.map { Notifications.entryOf(it, apps::keyOf) })
  }

  private fun filteredOut(sbn: StatusBarNotification): Boolean {
    val notification = sbn.notification
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val ranking = Ranking()
      if (currentRanking.getRanking(sbn.key, ranking)) {
        if (!ranking.canShowBadge()) return true
        if (ranking.channel?.id == NotificationChannel.DEFAULT_CHANNEL_ID && notification.flags and Notification.FLAG_ONGOING_EVENT != 0) return true
      }
    }
    return Notifications.hidden(notification.flags, Notifications.title(notification.extras), Notifications.text(notification.extras))
  }
}

/** The active notifications that pass the filter, and what launcher panes may do with them. Main thread only. */
object Notifications {
  /** Characters of a title or a text that a launcher pane gets. */
  const val TEXT_LIMIT = 200
  /** Notifications of one app that the long-press menu gets. */
  const val PER_APP_LIMIT = 10

  data class Entry(
    val key: String,
    val packageName: String,
    val title: String,
    val text: String,
    val time: Long,
    /** `Notification.number`, at least 1: the count of the dot. */
    val count: Int,
    val clearable: Boolean,
    val autoCancel: Boolean,
    val intent: PendingIntent?,
  )

  var service: WeakReference<NotificationListenerService>? = null
  private var entries: List<Entry> = emptyList()

  /** Called after every change: MainActivity sends the new counts to the launcher panes. */
  var onChange: (() -> Unit)? = null

  fun hasAccess(context: Context): Boolean = context.packageName in NotificationManagerCompat.getEnabledListenerPackages(context)

  fun component(context: Context) = ComponentName(context, FlorbNotifications::class.java)

  fun replace(next: List<Entry>) {
    entries = next
    onChange?.invoke()
  }

  /** `NotificationState` of protocol.ts: the dot count of each app. No content: that comes only with [forApp]. */
  fun state(context: Context): JSONObject {
    val counts = JSONObject()
    for ((packageName, count) in counts(entries)) counts.put(packageName, count)
    return JSONObject().put("access", hasAccess(context)).put("counts", counts)
  }

  /** `[{key, title, text, time, clearable}]` of one app, newest first. */
  fun forApp(packageName: String): JSONArray =
    JSONArray(
      entries
        .filter { it.packageName == packageName }
        .sortedByDescending { it.time }
        .take(PER_APP_LIMIT)
        .map { JSONObject().put("key", it.key).put("title", it.title).put("text", it.text).put("time", it.time).put("clearable", it.clearable) }
    )

  fun find(key: String): Entry? = entries.firstOrNull { it.key == key }

  /** Opens the notification like the shade does: its content intent, then gone when it cancels itself. */
  fun open(entry: Entry): Boolean {
    val intent = entry.intent ?: return false
    val options =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        // Florb is in front and starts the notification's screen on the person's tap, as the shade does.
        ActivityOptions.makeBasic().setPendingIntentBackgroundActivityStartMode(ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED).toBundle()
      } else {
        null
      }
    try {
      intent.send(null, 0, null, null, null, null, options)
    } catch (_: PendingIntent.CanceledException) {
      return false
    }
    if (entry.autoCancel) dismiss(entry)
    return true
  }

  fun dismiss(entry: Entry): Boolean {
    val listener = service?.get() ?: return false
    listener.cancelNotification(entry.key)
    return true
  }

  /** [keyOf]: the app's key in the profile that posted it (apps/AppKey.kt), so a work app's dot is on the work app. */
  fun entryOf(sbn: StatusBarNotification, keyOf: (String, UserHandle) -> String): Entry {
    val notification = sbn.notification
    return Entry(
      key = sbn.key,
      packageName = keyOf(sbn.packageName, sbn.user),
      title = title(notification.extras).take(TEXT_LIMIT),
      text = text(notification.extras).take(TEXT_LIMIT),
      time = sbn.postTime,
      count = maxOf(1, notification.number),
      clearable = sbn.isClearable,
      autoCancel = notification.flags and Notification.FLAG_AUTO_CANCEL != 0,
      intent = notification.contentIntent,
    )
  }

  // --- Rules without Android objects, so JVM tests cover them (NotificationsTest.kt). ----------------------------

  /** Launcher3's filter for what [Notification] carries: group summaries and notifications without words. */
  fun hidden(flags: Int, title: String, text: String): Boolean =
    flags and Notification.FLAG_GROUP_SUMMARY != 0 || (title.isBlank() && text.isBlank())

  /** The dot count of each app: the sum of the counts of its notifications (Launcher3's `DotInfo`). */
  fun counts(list: List<Entry>): Map<String, Int> = list.groupingBy { it.packageName }.fold(0) { sum, entry -> sum + entry.count }

  /** A conversation's name, else the title. */
  fun title(extras: Bundle): String =
    (extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE) ?: extras.getCharSequence(Notification.EXTRA_TITLE))?.toString().orEmpty()

  /** The text, else the last message of a conversation (MessagingStyle). */
  fun text(extras: Bundle): String {
    extras.getCharSequence(Notification.EXTRA_TEXT)?.let { return it.toString() }
    @Suppress("DEPRECATION") val messages: Array<Parcelable>? = extras.getParcelableArray(Notification.EXTRA_MESSAGES)
    val last = messages?.lastOrNull() as? Bundle ?: return ""
    return last.getCharSequence("text")?.toString().orEmpty()
  }
}
