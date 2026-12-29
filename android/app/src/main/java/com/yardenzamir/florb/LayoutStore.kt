package com.yardenzamir.florb

import android.content.Context
import android.os.Looper
import android.os.SystemClock
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.Arguments
import java.io.File
import java.io.IOException
import org.json.JSONException
import org.json.JSONObject

/**
 * The one owner of the stored layout (README R88). Every change of it goes through [LayoutOwner.commit] in one order:
 * read, change, check ([LauncherConfig.parse]), write, apply to the launcher, tell JavaScript. Nothing else writes the
 * stored layout: the write itself is private to this file.
 *
 * Each write adds 1 to the [LayoutOwner.generation]. A writer that read the layout earlier (JavaScript) names the
 * generation that it read, and the owner refuses the write with [Outcome.Changed] when another write came between, so
 * the writer changes the new layout again. Native writers read and write in one step on the UI thread, where the pages
 * write their keys, so they never start from an old layout.
 *
 * A write that replaces the layout, not an edit of it, first puts the exact old text into [copies] (README R89). Without
 * that copy nothing is written. The first start of a new app version makes its copy here, before anything can write.
 */
class LayoutOwner(private val storage: Storage, private val effects: Effects, private val copies: LayoutCopies, private val onOwnerThread: () -> Boolean = { true }) {

  /** Where the layout JSON lives: the shared preferences on the phone, memory in tests. */
  interface Storage {
    fun read(): String

    /** Readers see [json] at once. It is on the disk after [flush]. */
    fun write(json: String)

    /** Waits until every write is on the disk. False when it is not. Never on the UI thread. */
    fun flush(): Boolean
  }

  init {
    try {
      copies.start(storage.read())
    } catch (error: IOException) {
      // Each replacement still makes its own copy or stops. The next start tries this one again.
      effects.copyFailed(error)
    }
  }

  /** What follows a stored change, on the thread of the change and in the order of the changes. */
  interface Effects {
    /** The launcher shows [stored]. [how] says what changed, so a page write rebuilds no pane. */
    fun apply(stored: LauncherConfig, how: How)

    /** JavaScript hears of a change that it did not make itself (`florbConfigChanged`), so the sync sends it (RC5). */
    fun notifyJs()

    /** The copy of the first start of an app version failed. */
    fun copyFailed(error: IOException)
  }

  /** What a change touched. */
  sealed interface How {
    /** Anything: the launcher applies the whole layout. */
    data object Layout : How

    /** One key of the stored data of [origin]: the panes stay as they are. */
    data class Data(val origin: String, val key: String) : How
  }

  sealed interface Outcome {
    /** Written and applied. [before] and [after] are the stored JSON texts. */
    data class Stored(val config: LauncherConfig, val generation: Long, val before: String, val after: String) : Outcome

    /** The writer's base is not the stored layout any more: nothing was written. Read again and change that. */
    data class Changed(val generation: Long) : Outcome

    /** The change had nothing to write. */
    data object Skipped : Outcome

    /** No layout is stored yet, and the change needs one. */
    data object NoLayout : Outcome

    /** The result does not read: nothing was written. */
    data class Refused(val message: String) : Outcome
  }

  data class Snapshot(val generation: Long, val json: String)

  private val lock = Any()

  /** Counts the writes of this process. JavaScript runs in the same process, so a generation never outlives a reader. */
  var generation = 1L
    private set

  /** The stored layout and its generation, read together (any thread). */
  fun snapshot(): Snapshot = synchronized(lock) { Snapshot(generation, storage.read()) }

  /**
   * The one write path. [next] gets the stored JSON and answers the JSON to store, or null for nothing to write. With
   * [base], the write happens only when the stored layout is still that generation. [accept] may refuse the parsed
   * result with an [IllegalArgumentException]. [notify] is false only for a write of JavaScript, which hears its outcome.
   * [replaces] names why the whole layout goes: the old one is copied first. The writer tells its caller of the success
   * after [flush].
   */
  fun commit(how: How, base: Long? = null, notify: Boolean = true, replaces: LayoutCopies.Reason? = null, accept: (LauncherConfig) -> Unit = {}, next: (String) -> String?): Outcome {
    check(onOwnerThread()) { "The stored layout changes only on the UI thread" }
    val outcome =
      synchronized(lock) {
        if (base != null && base != generation) return Outcome.Changed(generation)
        val before = storage.read()
        val after =
          try {
            next(before) ?: return Outcome.Skipped
          } catch (error: JSONException) {
            return Outcome.Refused("The stored layout cannot be read: ${error.message}")
          }
        val parsed =
          try {
            LauncherConfig.parse(after).also(accept)
          } catch (error: IllegalArgumentException) {
            return Outcome.Refused(error.message ?: "The layout is not valid")
          }
        if (replaces != null && before != after) {
          try {
            copies.keep(before, replaces)
          } catch (error: IOException) {
            return Outcome.Refused("The layout of now could not be copied, so it did not change: ${error.message}")
          }
        }
        storage.write(after)
        generation += 1
        Outcome.Stored(parsed, generation, before, after)
      }
    // Outside the lock, so a reader on another thread never waits for the views. Still on the UI thread, so the views
    // and JavaScript hear the changes in the order of the writes.
    effects.apply(outcome.config, how)
    if (notify) effects.notifyJs()
    return outcome
  }

  /** Copies the stored layout before a [commit] with [replaces], off the UI thread: the commit then finds the copy. */
  fun prepareCopy(replaces: LayoutCopies.Reason) {
    try {
      copies.keep(snapshot().json, replaces)
    } catch (_: IOException) {
      // The commit tries again and refuses with the reason.
    }
  }

  /** Waits until every write is on the disk. Throws [IOException] when it is not. Never on the UI thread. */
  fun flush() {
    if (!storage.flush()) throw IOException("The phone could not store the layout on its disk")
  }

  /** Changes the stored layout as a JSON object. [NoLayout][Outcome.NoLayout] when none is stored. [edit] returns false for nothing to write. */
  fun edit(how: How = How.Layout, replaces: LayoutCopies.Reason? = null, accept: (LauncherConfig) -> Unit = {}, edit: (JSONObject) -> Boolean): Outcome {
    var missing = false
    val outcome =
      commit(how, replaces = replaces, accept = accept) { before ->
        if (before.isEmpty()) {
          missing = true
          null
        } else {
          val root = JSONObject(before)
          if (edit(root)) root.toString() else null
        }
      }
    return if (missing) Outcome.NoLayout else outcome
  }
}

/**
 * The phone's [LayoutOwner], and the changes that the native side makes: the add sheet (README R61) and its Undo, page
 * data, hidden apps, website panes, Android widget panes, panes that a grid adds, and the launcher data of README R86.
 */
object LayoutStore {
  private const val PREFS = "florb"
  private const val KEY = "config"

  /** The last change that Undo can take back, for [UNDO_MS] after it. */
  data class Undo(val label: String, val before: String, val after: String, val at: Long = SystemClock.elapsedRealtime()) {
    val fresh: Boolean
      get() = SystemClock.elapsedRealtime() - at < UNDO_MS
  }

  const val UNDO_MS = 8000L

  /** Set by [change] with an undo label; the launcher shows the Undo bar once and clears it. */
  @Volatile var undo: Undo? = null

  @Volatile private var owner: LayoutOwner? = null

  /** The earlier layouts of this phone (README R89). */
  @Volatile private var copies: LayoutCopies? = null

  fun copies(context: Context): LayoutCopies =
    copies
      ?: synchronized(this) {
        copies ?: LayoutCopies(File(context.applicationContext.filesDir, "layouts"), BuildConfig.VERSION_CODE, syncDir = ::syncDir).also { copies = it }
      }

  private fun syncDir(dir: File) {
    try {
      val folder = Os.open(dir.path, OsConstants.O_RDONLY, 0)
      try {
        Os.fsync(folder)
      } finally {
        Os.close(folder)
      }
    } catch (error: ErrnoException) {
      throw IOException("The folder of the earlier layouts did not reach the disk", error)
    }
  }

  fun owner(context: Context): LayoutOwner =
    owner
      ?: synchronized(this) {
        owner
          ?: run {
            val app = context.applicationContext
            val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            LayoutOwner(
                object : LayoutOwner.Storage {
                  override fun read(): String = prefs.getString(KEY, "") ?: ""

                  override fun write(json: String) = prefs.edit().putString(KEY, json).apply()

                  // Android: a commit waits for every earlier apply, and writes again what did not reach the disk.
                  override fun flush(): Boolean = prefs.edit().commit()
                },
                object : LayoutOwner.Effects {
                  override fun apply(stored: LauncherConfig, how: LayoutOwner.How) {
                    MainActivity.current?.storedChanged(stored, how)
                  }

                  override fun notifyJs() {
                    (app as ReactApplication).reactHost?.currentReactContext?.emitDeviceEvent("florbConfigChanged", Arguments.createMap())
                  }

                  override fun copyFailed(error: IOException) = Diagnostics.record(Diagnostics.Tag.PANE, "The copy of the layout at the first start of this version failed: ${error.javaClass.simpleName}")
                },
                copies(app),
                onOwnerThread = { Looper.getMainLooper().isCurrentThread },
              )
              .also { owner = it }
          }
      }

  /** The stored JSON, or '' before the first save. Any thread. */
  fun readJson(context: Context): String = owner(context).snapshot().json

  /** Changes the stored layout. Throws [IllegalArgumentException] when there is no layout or the result does not read. */
  fun change(context: Context, undoLabel: String?, change: (JSONObject) -> Unit): LauncherConfig {
    val stored =
      when (val outcome = owner(context).edit { root -> change(root).let { true } }) {
        is LayoutOwner.Outcome.Stored -> outcome
        LayoutOwner.Outcome.NoLayout -> throw IllegalArgumentException("Florb has no layout yet. Open the launcher once first.")
        is LayoutOwner.Outcome.Refused -> throw IllegalArgumentException(outcome.message)
        else -> throw IllegalStateException("Unexpected outcome $outcome")
      }
    undo = undoLabel?.let { Undo(it, stored.before, stored.after) }
    return stored.config
  }

  /** Takes [undo] back when the layout did not change since. Returns false when it did, or when nothing is to undo. */
  fun takeBack(context: Context, undo: Undo): Boolean {
    val outcome = owner(context).commit(LayoutOwner.How.Layout) { stored -> undo.before.takeIf { stored == undo.after } }
    if (outcome !is LayoutOwner.Outcome.Stored) return false
    if (this.undo == undo) this.undo = null
    return true
  }

  /**
   * Writes keys of the launcher data (README R86, `changeLauncherData` of specs/NativeFlorb.ts): `{before, after}`, each
   * by key. Writes only when each key of `before` still holds that value. Answers `stored`, `changed` (nothing written)
   * or `none` (no layout yet). It keeps [undo]. The layout with those tiles is copied first (README R89).
   */
  fun changeLauncherData(context: Context, change: JSONObject): String =
    when (
      val outcome =
        owner(context).edit(replaces = LayoutCopies.Reason.GONE) { root ->
          val all = root.getJSONObject("appData")
          val next = GoneApps.applyIfSame(all.optJSONObject(Pane.LAUNCHER_ORIGIN), change.getJSONObject("before"), change.getJSONObject("after"))
          next?.let { all.put(Pane.LAUNCHER_ORIGIN, it) } != null
        }
    ) {
      is LayoutOwner.Outcome.Stored -> "stored"
      LayoutOwner.Outcome.Skipped -> "changed"
      LayoutOwner.Outcome.NoLayout -> "none"
      is LayoutOwner.Outcome.Refused -> throw IllegalArgumentException(outcome.message)
      is LayoutOwner.Outcome.Changed -> "changed"
    }
}
