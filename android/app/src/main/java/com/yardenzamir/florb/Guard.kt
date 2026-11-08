package com.yardenzamir.florb

import android.util.Log

/**
 * Native entry points of Florb (README R79): a broadcast or listener callback, a method that React Native calls, an
 * activity result, a task of a background thread, a posted timer. One bad event costs that event, never the Home
 * process: after a crash, Android starts Home again at once, the same event can come again, and the screen flashes in
 * a loop (a OnePlus restarts Home forever). An [Exception] ends the event with a line in the diagnostic log (README
 * R69); Kotlin has no checked exceptions, so a JSONException or an IOException counts too. An [Error] (out of memory,
 * a stack overflow) still crashes: the process cannot trust its state then.
 */
object Guard {
  private const val TAG = "FlorbGuard"

  /** Runs [block], the entry point [label] (no private data in it). */
  fun run(label: String, block: () -> Unit) {
    guarded(block, Unit) { report(label, it) }
  }

  /** [block] as a [Runnable] for a handler or an executor, guarded like [run]. */
  fun runnable(label: String, block: () -> Unit): Runnable = Runnable { run(label, block) }

  /** The value of [block], or [fallback] after [onError] got its [Exception]. No Android types: JVM tests. */
  fun <T> guarded(block: () -> T, fallback: T, onError: (Exception) -> Unit): T =
    try {
      block()
    } catch (error: Exception) {
      onError(error)
      fallback
    }

  /** The class and the top frame of [error]: its message can hold private data (docs/remote.md RC20). */
  fun describe(error: Throwable): String =
    error.javaClass.name + (error.stackTrace.firstOrNull()?.let { " at ${it.className}.${it.methodName}:${it.lineNumber}" } ?: "")

  private fun report(label: String, error: Exception) {
    Log.e(TAG, "$label failed; Home keeps running", error)
    Diagnostics.record(Diagnostics.Tag.CRASH, "caught in $label, Home kept running: ${describe(error)}")
  }
}
