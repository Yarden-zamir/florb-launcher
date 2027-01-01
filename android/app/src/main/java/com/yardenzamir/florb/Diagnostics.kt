package com.yardenzamir.florb

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import android.util.Log
import android.view.Choreographer
import androidx.annotation.RequiresApi
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.time.Instant
import java.util.concurrent.Executors
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit

/**
 * Florb's diagnostic log (README R69, docs/remote.md RC18 to RC20): short lines in a ring buffer, kept in a file so a
 * crash does not lose them. The remote control sends new lines to the sync server. Each line also goes to logcat
 * (tag `Florb` and the tag name, for example `FlorbIcons`).
 *
 * A line holds no private data: no contact data, no notification text, no search query, no address beyond a host,
 * no exception message (it can hold data). Package names, pane ids, request kinds and exception classes are fine.
 */
object Diagnostics {
  enum class Tag(val json: String) {
    /** Icons that did not draw, and what Florb showed instead. */
    ICONS("icons"),
    /** A bridge request that failed (README R20). */
    BRIDGE("bridge"),
    /** How the previous process ended (`ApplicationExitInfo`). */
    EXIT("exit"),
    /**
     * An exception that ended the process, an exception that one event caught ([Guard]), and safe mode ([SafeMode]).
     * One tag for all three: an older sync server takes only the tags that it knows (docs/remote.md RC18).
     */
    CRASH("crash"),
    /** A pane whose start page did not load. */
    PANE("pane"),
    /** A page switch with a frame of more than [SLOW_FRAME_MS], with the slow UI-thread work of that time. */
    SLOW("slow"),
    /** A line that a bundled launcher page sent (`diagnostic` request). */
    PAGE("page"),
    /** Focus modes that the phone cannot show, rule changes and automations (README R81). */
    FOCUS("focus"),
  }

  data class Line(val seq: Long, val time: Long, val tag: Tag, val text: String) {
    fun toJson(): JSONObject = JSONObject().put("seq", seq).put("t", time).put("tag", tag.json).put("text", text)
  }

  const val LINES = 500
  const val TEXT_LIMIT = 300
  const val SLOW_FRAME_MS = 200L
  /** UI-thread work of at least this long counts as slow work ([noteWork]). */
  const val SLOW_WORK_MS = 16L
  /** How long [watchFrames] watches: the slide of a page takes at most 380 ms. */
  private const val WATCH_MS = 1000L
  private const val TAG = "Florb"
  private const val FILE = "diagnostics.jsonl"
  private const val WORK_KEPT = 20

  private val lines = ArrayDeque<Line>()
  private var nextSeq = 1L
  @Volatile private var file: File? = null
  private var saveQueued = false
  private val writer = Executors.newSingleThreadExecutor()
  /** Recent slow UI-thread work, `time to label`, for [Tag.SLOW] lines. */
  private val work = ArrayDeque<Pair<Long, String>>()

  /** Reads the kept lines; the lines of this process come after them. */
  private val load = FutureTask {
    val kept = file?.let(::kept).orEmpty()
    synchronized(this) {
      val before = kept.lastOrNull()?.seq ?: 0L
      val own = lines.map { it.copy(seq = it.seq + before) }
      lines.clear()
      lines.addAll((kept + own).takeLast(LINES))
      nextSeq += before
    }
  }

  /** The lines of [log]. A log that cannot be read counts as empty: it must not stop the new lines or the sync. */
  fun kept(log: File): List<Line> =
    try {
      if (log.isFile) log.readLines().takeLast(LINES).mapNotNull(::parse) else emptyList()
    } catch (_: IOException) {
      emptyList()
    }

  /** Catches crashes, and reads the kept lines on another thread. Call once per process, before the first [record]. */
  fun start(context: Context) {
    if (file != null) return
    file = File(context.filesDir, FILE)
    writer.execute(load)
    val previous = Thread.getDefaultUncaughtExceptionHandler()
    val filesDir = context.filesDir
    Thread.setDefaultUncaughtExceptionHandler { thread, error ->
      // The class and the top frame only: the message can hold private data.
      record(Tag.CRASH, "${Guard.describe(error)} on thread ${thread.name}")
      try {
        // Never the new lines alone over the kept ones. The process ends: no long wait.
        load.get(1, TimeUnit.SECONDS)
        saveNow()
      } catch (_: Exception) {
        // The read is slow: the log stays as it is.
      }
      SafeMode.noteCrash(filesDir)
      previous?.uncaughtException(thread, error)
    }
  }

  /** Adds a line. The text is cut to [TEXT_LIMIT] characters. */
  @Synchronized
  fun record(tag: Tag, text: String) {
    val line = Line(nextSeq++, System.currentTimeMillis(), tag, text.take(TEXT_LIMIT))
    lines.addLast(line)
    while (lines.size > LINES) lines.removeFirst()
    Log.i(TAG + tag.json.replaceFirstChar { it.uppercase() }, line.text)
    if (file != null && !saveQueued) {
      saveQueued = true
      writer.execute { saveNow() }
    }
  }

  /**
   * The lines after [seq], oldest first, as `[{seq, t, tag, text}]`. A [seq] past the newest line means that the log
   * started again (the app data was cleared): then all lines. Never on the UI thread: it waits for the kept lines.
   */
  fun after(seq: Long): JSONArray {
    load.get()
    return synchronized(this) {
      val from = if (seq >= nextSeq) 0L else seq
      JSONArray(lines.filter { it.seq > from }.map { it.toJson() })
    }
  }

  /** Notes UI-thread work that took [millis], for the next [Tag.SLOW] line. Quick work is not kept. */
  @Synchronized
  fun noteWork(label: String, millis: Long) {
    if (millis < SLOW_WORK_MS) return
    work.addLast(System.currentTimeMillis() to "$label ${millis} ms")
    while (work.size > WORK_KEPT) work.removeFirst()
  }

  /** The work of [noteWork] since [since] (ms since 1970). */
  @Synchronized
  fun workSince(since: Long): List<String> = work.filter { it.first >= since }.map { it.second }

  /**
   * Watches the frames of [what] for [WATCH_MS] and records the longest one when it is longer than [SLOW_FRAME_MS], with
   * the slow UI-thread work of that time. Call it on the UI thread.
   */
  fun watchFrames(what: String) {
    val started = System.currentTimeMillis()
    val choreographer = Choreographer.getInstance()
    var last = 0L
    var longest = 0L
    choreographer.postFrameCallback(
      object : Choreographer.FrameCallback {
        override fun doFrame(frameTimeNanos: Long) {
          val now = frameTimeNanos / 1_000_000
          if (last != 0L) longest = maxOf(longest, now - last)
          last = now
          if (System.currentTimeMillis() - started < WATCH_MS) {
            choreographer.postFrameCallback(this)
          } else if (longest > SLOW_FRAME_MS) {
            val work = workSince(started - WATCH_MS).joinToString(", ").ifEmpty { "none noted" }
            record(Tag.SLOW, "$what: a frame of $longest ms; slow UI-thread work: $work")
          }
        }
      }
    )
  }

  /**
   * Records how earlier processes of Florb ended, once each (Android 11 and later): a crash, an ANR, low memory, a kill
   * by the system. [Tag.EXIT] lines.
   */
  fun recordExits(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
    val prefs = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)
    val seen = prefs.getLong("lastExit", 0L)
    val manager = context.getSystemService(ActivityManager::class.java) ?: return
    val exits = manager.getHistoricalProcessExitReasons(null, 0, 10).filter { it.timestamp > seen }.sortedBy { it.timestamp }
    for (exit in exits.filter { worthALine(it, context.packageName) }) {
      record(Tag.EXIT, "${exitReason(exit.reason)} of ${exit.processName} at ${Instant.ofEpochMilli(exit.timestamp)}, importance ${exit.importance}, ${exit.pss / 1024} MB: ${exit.description?.take(120) ?: "no description"}")
    }
    exits.lastOrNull()?.let { prefs.edit().putLong("lastExit", it.timestamp).apply() }
  }

  /**
   * Leaves out the routine ends: an update, a stop by the person or Florb itself. A WebView renderer process (another
   * process name) counts only when it crashed or the system killed it, because a page without its renderer shows nothing.
   */
  @RequiresApi(Build.VERSION_CODES.R)
  private fun worthALine(exit: ApplicationExitInfo, packageName: String): Boolean {
    val routine = setOf(ApplicationExitInfo.REASON_EXIT_SELF, ApplicationExitInfo.REASON_USER_REQUESTED, ApplicationExitInfo.REASON_USER_STOPPED, ApplicationExitInfo.REASON_PACKAGE_UPDATED)
    val killed = setOf(
      ApplicationExitInfo.REASON_CRASH,
      ApplicationExitInfo.REASON_CRASH_NATIVE,
      ApplicationExitInfo.REASON_ANR,
      ApplicationExitInfo.REASON_LOW_MEMORY,
      ApplicationExitInfo.REASON_SIGNALED,
      ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE,
    )
    return exit.reason !in routine && (exit.processName == packageName || exit.reason in killed)
  }

  @RequiresApi(Build.VERSION_CODES.R)
  private fun exitReason(reason: Int): String =
    when (reason) {
      ApplicationExitInfo.REASON_ANR -> "ANR"
      ApplicationExitInfo.REASON_CRASH -> "crash"
      ApplicationExitInfo.REASON_CRASH_NATIVE -> "native crash"
      ApplicationExitInfo.REASON_LOW_MEMORY -> "low memory"
      ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "excessive resource use"
      ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "start failure"
      ApplicationExitInfo.REASON_SIGNALED -> "signal"
      ApplicationExitInfo.REASON_EXIT_SELF -> "exit"
      ApplicationExitInfo.REASON_USER_REQUESTED -> "stopped by the user"
      ApplicationExitInfo.REASON_USER_STOPPED -> "user stopped"
      ApplicationExitInfo.REASON_PACKAGE_UPDATED -> "update"
      ApplicationExitInfo.REASON_DEPENDENCY_DIED -> "dependency died"
      ApplicationExitInfo.REASON_PERMISSION_CHANGE -> "permission change"
      ApplicationExitInfo.REASON_FREEZER -> "freezer"
      ApplicationExitInfo.REASON_OTHER -> "other"
      else -> "reason $reason"
    }

  private fun parse(text: String): Line? =
    try {
      val json = JSONObject(text)
      val tag = Tag.entries.firstOrNull { it.json == json.getString("tag") }
      tag?.let { Line(json.getLong("seq"), json.getLong("t"), it, json.getString("text")) }
    } catch (_: org.json.JSONException) {
      null
    }

  /** Writes all lines through a temporary file, so a crash during the write keeps the old file. */
  private fun saveNow() {
    val (target, text) =
      synchronized(this) {
        saveQueued = false
        val target = file ?: return
        target to lines.joinToString("\n") { it.toJson().toString() }
      }
    val temp = File(target.parentFile, "$FILE.tmp")
    try {
      temp.writeText(text)
      if (!temp.renameTo(target)) temp.delete()
    } catch (error: IOException) {
      Log.w(TAG, "The diagnostic log was not saved", error)
    }
  }
}
