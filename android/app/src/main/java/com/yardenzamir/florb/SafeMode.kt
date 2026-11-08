package com.yardenzamir.florb

import android.content.Context
import android.os.Process
import android.os.SystemClock
import java.io.File
import java.io.IOException

/** The rule of the crash-loop breaker (README R80), without Android types, so JVM tests cover it (SafeModeTest.kt). */
object CrashLoop {
  const val WINDOW_MS = 30_000L
  /** The crash times that the phone keeps: two are enough for the rule, the others help a look at the file. */
  const val KEPT = 5

  /** True when a crash [processAgeMs] after the start of the process counts as a crash at start. */
  fun atStart(processAgeMs: Long): Boolean = processAgeMs in 0..WINDOW_MS

  /**
   * True when this start must be safe: the last two crashes at start ([crashesAtStart], ms since 1970) came within
   * [WINDOW_MS] of each other. The list holds only crashes since the last good start ([SafeMode.startedWell]). The time
   * since the last crash does not count: stock Android starts Home again only after the person closes its "keeps
   * stopping" dialog, and that can take longer than [WINDOW_MS].
   */
  fun tripped(crashesAtStart: List<Long>): Boolean {
    val last = crashesAtStart.sorted().takeLast(2)
    return last.size == 2 && last[1] - last[0] in 0..WINDOW_MS
  }

  /** The kept times after a new crash at [time]. */
  fun added(crashesAtStart: List<Long>, time: Long): List<Long> = (crashesAtStart + time).sorted().takeLast(KEPT)

  /** The times of the file text [text]; a line that is not a number is left out. */
  fun parse(text: String): List<Long> = text.lines().mapNotNull { it.trim().toLongOrNull() }
}

/**
 * Safe mode (README R80): when Home crashed twice within 30 s of its start, with no good start between the two
 * crashes, the next start shows only the Home grid of the APK's pages, with no signed bundle (R39), no portals (R68),
 * no Android widget panes (R44) and no canvas panes (R75), and a notice with "Try normal start". It stays until the
 * person taps that button.
 *
 * Limit: only crashes that reach the uncaught exception handler count. A native crash or an ANR in a loop does not
 * start safe mode. Revisit if the diagnostic log shows such a loop (`ApplicationExitInfo` has them).
 */
object SafeMode {
  private const val CRASHES = "crash-starts.txt"
  private const val PREFS = "florb-safe-mode"
  private const val ON = "on"

  /** Read on WebView network threads too. */
  @Volatile
  var active = false
    private set

  /** Decides the mode of this process. Call it once at start, after [Diagnostics.start] and before the pages load. */
  fun start(context: Context) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    if (prefs.getBoolean(ON, false)) {
      active = true
      return
    }
    val crashes = read(File(context.filesDir, CRASHES))
    if (!CrashLoop.tripped(crashes)) return
    active = true
    // commit: a crash in the next moments must still find safe mode on.
    prefs.edit().putBoolean(ON, true).commit()
    Diagnostics.record(Diagnostics.Tag.CRASH, "safe mode: Home crashed ${crashes.size} times at start, the last two within ${CrashLoop.WINDOW_MS / 1000} s")
  }

  /** The process ran [CrashLoop.WINDOW_MS] without a crash: earlier crashes no longer count. */
  fun startedWell(context: Context) {
    File(context.filesDir, CRASHES).delete()
  }

  /**
   * Keeps the time of a crash at start. Called by the uncaught exception handler, so it writes at once: the process
   * ends right after it.
   */
  fun noteCrash(filesDir: File) {
    if (!CrashLoop.atStart(SystemClock.uptimeMillis() - Process.getStartUptimeMillis())) return
    val file = File(filesDir, CRASHES)
    try {
      file.writeText(CrashLoop.added(read(file), System.currentTimeMillis()).joinToString("\n"))
    } catch (_: IOException) {
      // The process ends anyway; the next start then counts one crash less.
    }
  }

  /** "Try normal start": forgets the crashes and turns safe mode off for the next start. */
  fun leave(context: Context) {
    File(context.filesDir, CRASHES).delete()
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(ON, false).commit()
    Diagnostics.record(Diagnostics.Tag.CRASH, "safe mode: the person asked for a normal start")
  }

  private fun read(file: File): List<Long> =
    try {
      if (file.isFile) CrashLoop.parse(file.readText()) else emptyList()
    } catch (_: IOException) {
      emptyList()
    }
}
