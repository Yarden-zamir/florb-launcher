package com.yardenzamir.florb

import java.io.File
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** README R88: one owner reads, changes, checks, writes, applies and notifies every change of the stored layout. */
class LayoutOwnerTest {
  @get:Rule val folder = TemporaryFolder()

  /** The work for the other threads: a test runs it in its order. */
  private val diskWork = ArrayDeque<Runnable>()
  private val uiWork = ArrayDeque<Runnable>()

  private fun run(work: ArrayDeque<Runnable>) {
    while (work.isNotEmpty()) work.removeFirst().run()
  }

  private fun owner(storage: LayoutOwner.Storage, effects: LayoutOwner.Effects = Log(), copies: LayoutCopies = copies(), onOwnerThread: () -> Boolean = { true }) =
    LayoutOwner(storage, effects, copies, disk = diskWork::addLast, ownerThread = uiWork::addLast, onOwnerThread).also { run(diskWork) }

  private fun copies(dir: String = "layouts", version: Int = 37) = LayoutCopies(File(folder.root, dir), version)

  /** `disk` is what a new start of the process reads. */
  private class Memory(var json: String) : LayoutOwner.Storage {
    var writes = 0
    var full = false
    var disk = json

    override fun read(): String = json

    override fun write(json: String) {
      this.json = json
      writes += 1
    }

    override fun flush(): Boolean {
      if (!full) disk = json
      return !full
    }
  }

  /** Records the effects in order, as `apply:<how>`, `notify` for a local change and `refresh` for the way back. */
  private class Log : LayoutOwner.Effects {
    val events = mutableListOf<String>()
    val applied = mutableListOf<LauncherConfig>()

    override fun apply(stored: LauncherConfig, how: LayoutOwner.How) {
      applied += stored
      events += "apply:" + (if (how is LayoutOwner.How.Data) "data ${how.key}" else "layout")
    }

    override fun notifyJs(local: Boolean) {
      events += if (local) "notify" else "refresh"
    }

    override fun notSaved() {
      events += "not saved"
    }

    override fun copyFailed(error: Exception) {
      events += "copy failed"
    }
  }

  private fun home() =
    JSONObject().put("id", "home").put("at", JSONObject().put("x", 0).put("y", 0)).put("label", "Home")
      .put("url", "${Pane.LAUNCHER_ORIGIN}/launcher/grid.html").put("appHosts", listOf(Pane.LAUNCHER_HOST)).put("signInHosts", emptyList<String>())
      .put("desktopMode", false).put("hiddenElements", emptyList<String>()).put("launcher", true)

  private fun layout(tile: String) =
    JSONObject().put("version", 2).put("panes", listOf(home())).put("settings", JSONObject())
      .put("appData", JSONObject().put(Pane.LAUNCHER_ORIGIN, JSONObject().put("pane:home", tile)))
      .toString()

  private fun tileOf(json: String) = JSONObject(json).getJSONObject("appData").getJSONObject(Pane.LAUNCHER_ORIGIN).getString("pane:home")

  private fun pageWrite(owner: LayoutOwner, tile: String) =
    owner.edit(LayoutOwner.How.Data(Pane.LAUNCHER_ORIGIN, "pane:home")) { root ->
      root.getJSONObject("appData").getJSONObject(Pane.LAUNCHER_ORIGIN).put("pane:home", tile)
      true
    }

  @Test
  fun `a write from an older generation is refused, so a page write between a read and a write stays`() {
    val storage = Memory(layout("a"))
    val log = Log()
    val owner = owner(storage, log)
    // JavaScript reads the layout (setConfig of FlorbModule, src/store.ts).
    val read = owner.snapshot()
    // A page moves a tile before JavaScript writes.
    assertTrue(pageWrite(owner, "moved") is LayoutOwner.Outcome.Stored)
    val stale = owner.commit(LayoutOwner.How.Layout, base = read.generation, notify = false) { layout("settings change") }
    assertEquals(LayoutOwner.Outcome.Changed(read.generation + 1), stale)
    assertEquals("moved", tileOf(storage.json))
    // JavaScript reads again and changes the new layout: both changes are there.
    val again = owner.snapshot()
    val stored = owner.commit(LayoutOwner.How.Layout, base = again.generation, notify = false) { JSONObject(it).put("settings", JSONObject().put("x", 1)).toString() }
    assertTrue(stored is LayoutOwner.Outcome.Stored)
    assertEquals("moved", tileOf(storage.json))
    assertEquals(1, JSONObject(storage.json).getJSONObject("settings").getInt("x"))
    assertEquals(again.generation + 1, owner.snapshot().generation)
  }

  @Test
  fun `a change that does not read is never stored, and the caller hears why`() {
    val storage = Memory(layout("a"))
    val log = Log()
    val owner = owner(storage, log)
    val generation = owner.generation
    // A pane change whose result has no Home (MainActivity changePane before R88 stored it).
    val outcome = owner.edit { root -> root.getJSONArray("panes").getJSONObject(0).put("at", JSONObject().put("x", 1).put("y", 0)).let { true } }
    assertTrue(outcome is LayoutOwner.Outcome.Refused)
    assertTrue((outcome as LayoutOwner.Outcome.Refused).message.contains("no Home pane"))
    val text = owner.commit(LayoutOwner.How.Layout, base = generation, notify = false) { "{" }
    assertTrue(text is LayoutOwner.Outcome.Refused)
    assertEquals(layout("a"), storage.json)
    assertEquals(0, storage.writes)
    assertEquals(generation, owner.generation)
    assertEquals(emptyList<String>(), log.events)
  }

  @Test
  fun `a refusal of the caller's own check stores nothing`() {
    val storage = Memory(layout("a"))
    val owner = owner(storage)
    val outcome = owner.edit(accept = { throw IllegalArgumentException("not an off-map pane") }) { true }
    assertEquals(LayoutOwner.Outcome.Refused("not an off-map pane"), outcome)
    assertEquals(0, storage.writes)
  }

  @Test
  fun `each change writes and applies at once, and JavaScript hears of a native one after the disk has it`() {
    val storage = Memory(layout("a"))
    val log = Log()
    val owner = owner(storage, log)
    pageWrite(owner, "b")
    owner.commit(LayoutOwner.How.Layout, base = owner.generation, notify = false) { layout("c") }
    owner.edit { true }
    assertEquals(listOf("apply:data pane:home", "apply:layout", "apply:layout"), log.events)
    run(diskWork)
    assertEquals(listOf("notify", "notify"), log.events.drop(3))
    assertEquals(storage.json, storage.disk)
    assertEquals(listOf("b", "c", "c"), log.applied.map { it.appData.getValue(Pane.LAUNCHER_ORIGIN).getString("pane:home") })
    assertEquals(3, storage.writes)
  }

  @Test
  fun `no layout, nothing to write, and a change on another thread`() {
    val empty = Memory("")
    val owner = owner(empty)
    assertEquals(LayoutOwner.Outcome.NoLayout, owner.edit { true })
    // JavaScript's first layout (the seed) needs none.
    assertTrue(owner.commit(LayoutOwner.How.Layout, base = owner.generation, notify = false) { layout("seed") } is LayoutOwner.Outcome.Stored)
    assertEquals(LayoutOwner.Outcome.Skipped, owner.edit { false })
    val elsewhere = owner(Memory(layout("a")), onOwnerThread = { false })
    try {
      elsewhere.edit { true }
      throw AssertionError("A change off the UI thread must fail")
    } catch (expected: IllegalStateException) {
      assertTrue(expected.message!!.contains("UI thread"))
    }
  }

  /** The texts of the copies, newest first, after a new start of the process. */
  private fun kept() = copies().list().map { it.file.readText() }

  @Test
  fun `the first start of a new version copies the layout before anything can write (R92)`() {
    val stored = layout("from 4.4")
    val storage = Memory(stored)
    val owner = owner(storage)
    assertEquals(listOf(stored), kept())
    // The first writes of that start: tiles of uninstalled apps leave (R86), a page moves a tile.
    owner.edit(replaces = LayoutCopies.Reason.GONE) { root -> root.getJSONObject("appData").getJSONObject(Pane.LAUNCHER_ORIGIN).put("pane:home", "pruned").let { true } }
    pageWrite(owner, "moved")
    // The text of the first start is one copy, and an ordinary edit makes none.
    assertEquals(listOf(stored), kept())
    // The next start of the same version copies nothing.
    owner(storage)
    assertEquals(listOf(stored), kept())
  }

  @Test
  fun `a write before the copy of the update is on the disk makes the copy first, and a read waits for nothing (R92)`() {
    val order = mutableListOf<String>()
    val copies = LayoutCopies(File(folder.root, "layouts"), 37, syncDir = { order += "copy" })
    val memory = Memory(layout("from 4.4"))
    val storage =
      object : LayoutOwner.Storage by memory {
        override fun write(json: String) {
          order += "write"
          memory.write(json)
        }
      }
    val owner = LayoutOwner(storage, Log(), copies, disk = diskWork::addLast, ownerThread = uiWork::addLast)
    assertEquals(layout("from 4.4"), owner.snapshot().json)
    assertEquals("The disk thread did not begin", emptyList<String>(), order)
    pageWrite(owner, "moved")
    // The copy and its marker, each with its folder sync, then the write.
    assertEquals(listOf("copy", "copy", "write"), order)
    run(diskWork)
    assertEquals(listOf(layout("from 4.4")), kept())
  }

  @Test
  fun `the list of earlier layouts has the copy of the update, also before the disk thread began`() {
    val owner = LayoutOwner(Memory(layout("from 4.4")), Log(), copies(), disk = diskWork::addLast, ownerThread = uiWork::addLast)
    assertEquals("update", owner.earlierLayouts().getJSONObject(0).getString("reason"))
  }

  @Test
  fun `while the copy of the update is on its way to the disk, reads go on and a write waits`() {
    val slowDisk = CountDownLatch(1)
    val begun = CountDownLatch(1)
    val copies = LayoutCopies(File(folder.root, "layouts"), 37, syncDir = { begun.countDown(); slowDisk.await() })
    val storage = Memory(layout("from 4.4"))
    val owner = LayoutOwner(storage, Log(), copies, disk = { thread(block = it::run) }, ownerThread = uiWork::addLast)
    assertTrue(begun.await(10, TimeUnit.SECONDS))
    val writer = thread { pageWrite(owner, "moved") }
    writer.join(200)
    assertTrue("The write did not wait", writer.isAlive)
    assertEquals(0, storage.writes)
    assertEquals(layout("from 4.4"), owner.snapshot().json)
    slowDisk.countDown()
    writer.join(10_000)
    assertEquals("moved", tileOf(storage.json))
    assertEquals(listOf(layout("from 4.4")), kept())
  }

  @Test
  fun `a replacement copies the exact old text first, also one that does not read`() {
    val storage = Memory("{\"version\":1, \"id\":9007199254740993}")
    val old = storage.json
    val owner = owner(storage, copies = copies(version = 36))
    pageWrite(owner, "x")
    val outcome = owner.commit(LayoutOwner.How.Layout, base = owner.generation, notify = false, replaces = LayoutCopies.Reason.SERVER) { layout("server") }
    assertTrue(outcome is LayoutOwner.Outcome.Stored)
    assertEquals(listOf(old), kept())
    owner.commit(LayoutOwner.How.Layout, base = owner.generation, notify = false, replaces = LayoutCopies.Reason.RESTORE) { old.replace("1,", "2,") }
    assertEquals("A refused layout needs no copy", listOf(old), kept())
    pageWrite(owner, "edited")
    owner.commit(LayoutOwner.How.Layout, base = owner.generation, notify = false, replaces = LayoutCopies.Reason.RESTORE) { layout("restored") }
    assertEquals(listOf("edited"), kept().dropLast(1).map(::tileOf))
  }

  @Test
  fun `without a copy the replacement does not happen, and an edit still does`() {
    folder.newFile("blocked")
    val storage = Memory(layout("mine"))
    val log = Log()
    val owner = owner(storage, log, copies("blocked"))
    assertEquals(listOf("copy failed"), log.events)
    owner.prepareCopy(LayoutCopies.Reason.SERVER)
    for (reason in LayoutCopies.Reason.entries) {
      val outcome = owner.commit(LayoutOwner.How.Layout, replaces = reason) { layout("server") }
      assertTrue(outcome is LayoutOwner.Outcome.Refused && outcome.message.contains("could not be copied"))
    }
    assertEquals(layout("mine"), storage.json)
    assertEquals(0, storage.writes)
    assertTrue(pageWrite(owner, "edited") is LayoutOwner.Outcome.Stored)
  }

  @Test
  fun `a change that does not reach the disk is taken back, the person sees it, and nobody hears of a success`() {
    val storage = Memory(layout("on disk"))
    val log = Log()
    val owner = owner(storage, log)
    storage.full = true
    pageWrite(owner, "a")
    pageWrite(owner, "b")
    val lost = owner.generation
    run(diskWork)
    assertThrows(IOException::class.java) { owner.flush(lost) }
    assertFalse("notify" in log.events)
    run(uiWork)
    assertEquals(layout("on disk"), storage.json)
    assertEquals(listOf("apply:layout", "not saved", "refresh"), log.events.drop(2))
    // Room again. The lost writes stay lost, also after the next one is stored.
    storage.full = false
    pageWrite(owner, "c")
    run(diskWork)
    owner.flush(owner.generation)
    assertThrows(IOException::class.java) { owner.flush(lost) }
    assertEquals("c", tileOf(storage.disk))
    assertEquals(1, log.events.count { it == "not saved" })
  }

  @Test
  fun `a write after a failed one starts from the layout on the disk, and stays when the launcher shows the way back`() {
    val storage = Memory(layout("on disk"))
    val log = Log()
    val owner = owner(storage, log)
    storage.full = true
    pageWrite(owner, "a")
    run(diskWork)
    // Before the UI thread shows it, a reader gets the text on the disk, and another page writes.
    assertEquals(layout("on disk"), owner.snapshot().json)
    storage.full = false
    pageWrite(owner, "b")
    run(uiWork)
    run(diskWork)
    assertEquals("b", tileOf(storage.disk))
    assertEquals(layout("b"), storage.json)
    assertEquals(listOf("not saved", "refresh", "notify"), log.events.takeLast(3))
  }

  @Test
  fun `a write that an earlier failure takes back while the launcher shows it is lost for its writer too`() {
    val storage = Memory(layout("on disk"))
    val log = Log()
    val slowViews =
      object : LayoutOwner.Effects by log {
        override fun apply(stored: LauncherConfig, how: LayoutOwner.How) = run(diskWork)
      }
    val owner = owner(storage, slowViews)
    storage.full = true
    pageWrite(owner, "a")
    val before = owner.committed
    owner.commit(LayoutOwner.How.Layout, notify = false) { layout("server") }
    assertEquals(before + 1, owner.committed)
    assertEquals(layout("on disk"), storage.json)
    assertThrows(IOException::class.java) { owner.flush(owner.committed) }
  }

  @Test
  fun `a refused write makes no copy, and an old copy leaves only after the new layout is on the disk`() {
    val storage = Memory(layout("start"))
    val owner = owner(storage)
    fun replace(tile: String, base: Long = owner.generation): LayoutOwner.Outcome {
      owner.prepareCopy(LayoutCopies.Reason.SERVER, base, layout(tile))
      return owner.commit(LayoutOwner.How.Layout, base = base, notify = false, replaces = LayoutCopies.Reason.SERVER) { layout(tile) }
    }
    for (index in 0..LayoutCopies.KEPT) {
      replace("server $index")
      owner.flush(owner.generation)
    }
    val before = kept()
    assertEquals(LayoutCopies.KEPT + 1, before.size)
    // An older generation, a layout that does not read, and the same layout.
    assertTrue(replace("late", base = 1) is LayoutOwner.Outcome.Changed)
    owner.prepareCopy(LayoutCopies.Reason.SERVER, owner.generation, "{")
    owner.prepareCopy(LayoutCopies.Reason.SERVER, owner.generation, storage.json)
    assertEquals(before, kept())
    // Stored in memory only: the oldest copy stays until the disk has the new layout.
    storage.full = true
    replace("not on the disk")
    assertThrows(IOException::class.java) { owner.flush(owner.generation) }
    assertTrue(kept().containsAll(before))
  }

  @Test
  fun `the commit uses the copy of prepareCopy, with no disk work on the UI thread`() {
    var syncs = 0
    val copies = LayoutCopies(File(folder.root, "layouts"), 37, syncDir = { syncs += 1 })
    val owner = owner(Memory(layout("a")), copies = copies)
    pageWrite(owner, "edited")
    owner.prepareCopy(LayoutCopies.Reason.CONFLICT, owner.generation, layout("server"))
    val prepared = syncs
    assertTrue(owner.commit(LayoutOwner.How.Layout, replaces = LayoutCopies.Reason.CONFLICT) { layout("server") } is LayoutOwner.Outcome.Stored)
    assertEquals(prepared, syncs)
  }

  @Test
  fun `a copy that its folder sync did not confirm never lets the layout go`() {
    var fails = true
    val copies = LayoutCopies(File(folder.root, "layouts"), 37, syncDir = { if (fails) throw IOException("no space") })
    val storage = Memory(layout("4.4"))
    // The copy of the first start writes its file, and fails after the rename.
    val owner = owner(storage, copies = copies)
    owner.prepareCopy(LayoutCopies.Reason.SERVER)
    val replace = { owner.commit(LayoutOwner.How.Layout, replaces = LayoutCopies.Reason.SERVER) { layout("server") } }
    assertTrue(replace() is LayoutOwner.Outcome.Refused)
    assertEquals(layout("4.4"), storage.json)
    fails = false
    assertTrue(replace() is LayoutOwner.Outcome.Stored)
    assertEquals(listOf(layout("4.4")), kept())
  }

  @Test
  fun `only LayoutStore writes the stored layout`() {
    val sources = File("src/main/java/com/yardenzamir/florb").listFiles { file -> file.extension == "kt" }.orEmpty()
    assertTrue("The test runs in android/app", sources.size > 10)
    val writers = Regex("""writeJson|putString\(\s*"config"|const val \w+ = "config"""")
    val found = sources.filter { it.name != "LayoutStore.kt" && writers.containsMatchIn(it.readText()) }.map { it.name }
    assertEquals(emptyList<String>(), found)
  }
}
