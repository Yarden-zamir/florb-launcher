package com.yardenzamir.florb

import java.io.File
import java.io.IOException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** README R88: one owner reads, changes, checks, writes, applies and notifies every change of the stored layout. */
class LayoutOwnerTest {
  @get:Rule val folder = TemporaryFolder()

  private fun copies(dir: String = "layouts", version: Int = 37) = LayoutCopies(File(folder.root, dir), version)

  private class Memory(var json: String) : LayoutOwner.Storage {
    var writes = 0

    override fun read(): String = json

    override fun write(json: String) {
      this.json = json
      writes += 1
    }

    override fun flush() = true
  }

  /** Records the effects in order, as `apply:<how>` and `notify`. */
  private class Log : LayoutOwner.Effects {
    val events = mutableListOf<String>()
    val applied = mutableListOf<LauncherConfig>()

    override fun apply(stored: LauncherConfig, how: LayoutOwner.How) {
      applied += stored
      events += "apply:" + (if (how is LayoutOwner.How.Data) "data ${how.key}" else "layout")
    }

    override fun notifyJs() {
      events += "notify"
    }

    override fun copyFailed(error: IOException) {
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
    val owner = LayoutOwner(storage, log, copies())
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
    val owner = LayoutOwner(storage, log, copies())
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
    val owner = LayoutOwner(storage, Log(), copies())
    val outcome = owner.edit(accept = { throw IllegalArgumentException("not an off-map pane") }) { true }
    assertEquals(LayoutOwner.Outcome.Refused("not an off-map pane"), outcome)
    assertEquals(0, storage.writes)
  }

  @Test
  fun `each change writes, applies and notifies in that order, and JavaScript's own write notifies nothing`() {
    val storage = Memory(layout("a"))
    val log = Log()
    val owner = LayoutOwner(storage, log, copies())
    pageWrite(owner, "b")
    owner.commit(LayoutOwner.How.Layout, base = owner.generation, notify = false) { layout("c") }
    owner.edit { true }
    assertEquals(listOf("apply:data pane:home", "notify", "apply:layout", "apply:layout", "notify"), log.events)
    assertEquals(listOf("b", "c", "c"), log.applied.map { it.appData.getValue(Pane.LAUNCHER_ORIGIN).getString("pane:home") })
    assertEquals(3, storage.writes)
  }

  @Test
  fun `no layout, nothing to write, and a change on another thread`() {
    val empty = Memory("")
    val owner = LayoutOwner(empty, Log(), copies())
    assertEquals(LayoutOwner.Outcome.NoLayout, owner.edit { true })
    // JavaScript's first layout (the seed) needs none.
    assertTrue(owner.commit(LayoutOwner.How.Layout, base = owner.generation, notify = false) { layout("seed") } is LayoutOwner.Outcome.Stored)
    assertEquals(LayoutOwner.Outcome.Skipped, owner.edit { false })
    val elsewhere = LayoutOwner(Memory(layout("a")), Log(), copies(), onOwnerThread = { false })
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
  fun `the first start of a new version copies the layout before anything can write (R89)`() {
    val stored = layout("from 4.4")
    val storage = Memory(stored)
    val owner = LayoutOwner(storage, Log(), copies())
    assertEquals(listOf(stored), kept())
    // The first writes of that start: tiles of uninstalled apps leave (R86), a page moves a tile.
    owner.edit(replaces = LayoutCopies.Reason.GONE) { root -> root.getJSONObject("appData").getJSONObject(Pane.LAUNCHER_ORIGIN).put("pane:home", "pruned").let { true } }
    pageWrite(owner, "moved")
    // The text of the first start is one copy, and an ordinary edit makes none.
    assertEquals(listOf(stored), kept())
    // The next start of the same version copies nothing.
    LayoutOwner(storage, Log(), copies())
    assertEquals(listOf(stored), kept())
  }

  @Test
  fun `a replacement copies the exact old text first, also one that does not read`() {
    val storage = Memory("{\"version\":1, \"id\":9007199254740993}")
    val old = storage.json
    val owner = LayoutOwner(storage, Log(), copies(version = 36))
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
    val owner = LayoutOwner(storage, log, copies("blocked"))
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
  fun `a write that is not on the disk is no success`() {
    val storage = object : LayoutOwner.Storage by Memory(layout("a")) {
      override fun flush() = false
    }
    assertThrows(IOException::class.java) { LayoutOwner(storage, Log(), copies()).flush() }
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
