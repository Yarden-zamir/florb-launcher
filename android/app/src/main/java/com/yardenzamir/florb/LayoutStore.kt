package com.yardenzamir.florb

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.Arguments
import java.io.File
import java.io.IOException
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import java.util.concurrent.FutureTask
import org.json.JSONArray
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
 * A write that replaces the layout, not an edit of it, first puts the exact old text into [copies] (README R92). Without
 * that copy nothing is written. The first start of a new app version copies the layout on [disk]; every write waits for it
 * ([awaitUpdateCopy]), and no read does.
 *
 * The launcher shows a write at once. JavaScript and the writer hear of it after [flush]. When a write does not reach the
 * disk, the owner goes back to the last text that did, so memory and disk agree, and the person sees a message.
 *
 * [disk] runs the waits for the disk of native writes; [ownerThread] runs work on the UI thread.
 */
class LayoutOwner(
  private val storage: Storage,
  private val effects: Effects,
  val copies: LayoutCopies,
  private val disk: Executor,
  private val ownerThread: Executor,
  private val onOwnerThread: () -> Boolean = { true },
) {

  /** Where the layout JSON lives: the shared preferences on the phone, memory in tests. */
  interface Storage {
    fun read(): String

    /** Readers see [json] at once. It is on the disk after [flush]. */
    fun write(json: String)

    /** Waits until every write is on the disk. False when it is not. Never on the UI thread. */
    fun flush(): Boolean
  }

  private val lock = Any()

  /** Counts the writes of this process. JavaScript runs in the same process, so a generation never outlives a reader. */
  @Volatile
  var generation = 1L
    private set

  /**
   * The generation of the last [commit]: what its writer gives to [flush]. Not [generation], which another thread raises
   * when it goes back, also while the commit still shows the layout. Only the UI thread reads and changes it.
   */
  var committed = generation
    private set

  /** The newest generation that is on the disk, and its text. */
  private var saved = Snapshot(generation, storage.read())
  /** The generations of writes that never reached the disk. */
  private val lost = mutableListOf<LongRange>()
  /** A stored write made a copy: [LayoutCopies.prune] waits for the disk. */
  private var pruneNext = false

  /** The copy of the first start of an app version. Its text is the one from before any write. */
  private val updateCopy: FutureTask<Unit>

  init {
    val stored = saved.json
    updateCopy =
      FutureTask {
        try {
          copies.start(stored)
        } catch (error: Exception) {
          // Each replacement still makes its own copy or stops. The next start tries this one again.
          effects.copyFailed(error)
        }
      }
    disk.execute(updateCopy)
  }

  /**
   * Returns once the copy of the first start of an app version is on the disk, or failed. Every write calls it before it
   * changes anything. It makes the copy itself when [disk] did not begin yet, so it never waits for other work there.
   */
  fun awaitUpdateCopy() {
    updateCopy.run()
    updateCopy.get()
  }

  /** What follows a stored change, on the thread of the change and in the order of the changes. */
  interface Effects {
    /** The launcher shows [stored]. [how] says what changed, so a page write rebuilds no pane. */
    fun apply(stored: LauncherConfig, how: How)

    /**
     * JavaScript hears of a layout that it did not write itself (`florbConfigChanged`). The sync sends a [local] change
     * (RC5). The way back after a failed write is none: it would win over a newer layout of the server.
     */
    fun notifyJs(local: Boolean)

    /** The copy of the first start of an app version failed. */
    fun copyFailed(error: Exception)

    /** A change did not reach the disk, and the launcher shows the layout before it again. */
    fun notSaved()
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

  /** The stored layout and its generation, read together (any thread). */
  fun snapshot(): Snapshot = synchronized(lock) { Snapshot(generation, storage.read()) }

  /**
   * The one write path. [next] gets the stored JSON and answers the JSON to store, or null for nothing to write. With
   * [base], the write happens only when the stored layout is still that generation. [accept] may refuse the parsed
   * result with an [IllegalArgumentException]. [notify] is false only for a write of JavaScript, which hears its outcome.
   * [replaces] names why the whole layout goes: the old one is copied first. A caller tells others of the success after
   * [flush] of the new generation; this does so for [Effects.notifyJs].
   */
  fun commit(how: How, base: Long? = null, notify: Boolean = true, replaces: LayoutCopies.Reason? = null, accept: (LauncherConfig) -> Unit = {}, next: (String) -> String?): Outcome {
    check(onOwnerThread()) { "The stored layout changes only on the UI thread" }
    awaitUpdateCopy()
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
            pruneNext = true
          } catch (error: IOException) {
            return Outcome.Refused("The layout of now could not be copied, so it did not change: ${error.message}")
          }
        }
        storage.write(after)
        generation += 1
        committed = generation
        Outcome.Stored(parsed, generation, before, after)
      }
    // Outside the lock, so a reader on another thread never waits for the views. Still on the UI thread, so the views
    // and JavaScript hear the changes in the order of the writes.
    effects.apply(outcome.config, how)
    if (notify) {
      disk.execute {
        try {
          flush(outcome.generation)
          effects.notifyJs(local = true)
        } catch (_: IOException) {
          // The owner goes back, and tells the person and JavaScript.
        }
      }
    }
    return outcome
  }

  /** [LayoutCopies.toJson] with the copy of the update in it. Never on the UI thread. */
  fun earlierLayouts(): JSONArray {
    awaitUpdateCopy()
    return copies.toJson()
  }

  /**
   * Copies the stored layout before a [commit] with [replaces], off the UI thread: the commit then finds the copy. It makes
   * none for a write that the commit would not make: from an older generation [base], or of a [next] that changes nothing
   * or does not read.
   */
  fun prepareCopy(replaces: LayoutCopies.Reason, base: Long? = null, next: String? = null) {
    val now = snapshot()
    if (base != null && base != now.generation || next == now.json) return
    awaitUpdateCopy()
    try {
      next?.let(LauncherConfig::parse)
      copies.keep(now.json, replaces)
    } catch (_: IllegalArgumentException) {
      // The commit refuses the layout.
    } catch (_: IOException) {
      // The commit tries again and refuses with the reason.
    }
  }

  /**
   * Waits until the write of the generation [written] is on the disk. Throws [IOException] when it is not, and then goes
   * back to the text that is. Never on the UI thread.
   */
  fun flush(written: Long) {
    val now =
      synchronized(lock) {
        if (isLost(written)) throw notStored()
        if (written <= saved.generation) return
        Snapshot(generation, storage.read())
      }
    val stored = storage.flush()
    val prune =
      synchronized(lock) {
        // [goBack] ran in between: the disk has its text, not the one of [now].
        val current = stored && !isLost(now.generation)
        if (current && now.generation > saved.generation) saved = now
        (current && pruneNext).also { if (it) pruneNext = false }
      }
    if (prune) copies.prune()
    if (!stored) goBack(now.generation)
    if (!stored || synchronized(lock) { isLost(written) }) throw notStored()
  }

  private fun isLost(written: Long) = lost.any { written in it }

  private fun notStored() = IOException("The phone could not store the layout on its disk")

  /**
   * The write of the generation [failed] is not on the disk: keeps the last text that is, at once, so no reader gets the
   * lost one. Then shows the layout of that moment: a page can write before the UI thread runs this.
   */
  private fun goBack(failed: Long) {
    synchronized(lock) {
      // A later write reached the disk, with this change in it.
      if (failed <= saved.generation) return
      lost += saved.generation + 1..generation
      storage.write(saved.json)
      generation += 1
      saved = saved.copy(generation = generation)
      pruneNext = false
    }
    ownerThread.execute {
      effects.apply(LauncherConfig.forDisplay(snapshot().json), How.Layout)
      effects.notSaved()
      effects.notifyJs(local = false)
    }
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

                  override fun notifyJs(local: Boolean) {
                    val event = Arguments.createMap().apply { putBoolean("local", local) }
                    (app as ReactApplication).reactHost?.currentReactContext?.emitDeviceEvent("florbConfigChanged", event)
                  }

                  override fun notSaved() {
                    Diagnostics.record(Diagnostics.Tag.PANE, "A change of the layout did not reach the disk, so it was taken back")
                    app.toast(R.string.layout_not_saved)
                  }

                  override fun copyFailed(error: Exception) = Diagnostics.record(Diagnostics.Tag.PANE, "The copy of the layout at the first start of this version failed: ${error.javaClass.simpleName}")
                },
                LayoutCopies(File(app.filesDir, "layouts"), BuildConfig.VERSION_CODE, syncDir = ::syncDir),
                disk = Executors.newSingleThreadExecutor(),
                ownerThread = Handler(Looper.getMainLooper())::post,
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
   * or `none` (no layout yet). It keeps [undo]. The layout with those tiles is copied first (README R92).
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
