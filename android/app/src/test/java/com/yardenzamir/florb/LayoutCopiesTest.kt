package com.yardenzamir.florb

import com.yardenzamir.florb.LayoutCopies.Reason
import java.io.File
import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** README R92: exact copies of earlier layouts, on the disk before anything replaces the layout. */
class LayoutCopiesTest {
  @get:Rule val folder = TemporaryFolder()

  private var time = 1_000L

  private fun copies(version: Int = 37, dir: File = File(folder.root, "layouts")) = LayoutCopies(dir, version, now = { time })

  private fun texts(copies: LayoutCopies) = copies.list().map { it.file.readText() }

  @Test
  fun `keeps the exact text, with its time, reason and version`() {
    val copies = copies()
    val broken = "{\"version\":1, \"id\":9007199254740993,  \"name\":\"שלום \\ud83d\" not json"
    copies.keep(broken, Reason.SERVER)
    val copy = copies.toJson().getJSONObject(0)
    assertEquals(listOf(1_000L, "server", 37), listOf(copy.getLong("at"), copy.getString("reason"), copy.getInt("version")))
    assertEquals(broken, copies.read(copy.getString("id")))
    // Another process reads the same list.
    assertEquals(listOf(broken), texts(copies()))
    assertThrows(IllegalArgumentException::class.java) { copies.read("../florb.xml") }
  }

  @Test
  fun `the first start of a version makes one copy, the next starts none`() {
    copies(36).start("4.4")
    copies(37).start("4.5 first start")
    copies(37).start("edited later")
    assertEquals(listOf("4.5 first start", "4.4"), texts(copies()))
    assertEquals(listOf(Reason.UPDATE, Reason.UPDATE), copies().list().map { it.reason })
  }

  @Test
  fun `a new install has nothing to copy, and its later layout is no update`() {
    copies().start("")
    copies().start("seed")
    assertEquals(emptyList<String>(), texts(copies()))
  }

  @Test
  fun `keeps the first copy of each version and the newest others`() {
    copies(36).start("first of 36")
    val copies = copies(37)
    copies.start("first of 37")
    for (index in 1..LayoutCopies.KEPT + 5) {
      time += 1
      copies.keep("other $index", Reason.SERVER)
    }
    assertEquals("Only prune deletes", LayoutCopies.KEPT + 7, texts(copies).size)
    copies.prune()
    val kept = texts(copies)
    assertEquals(LayoutCopies.KEPT + 2, kept.size)
    assertEquals("other ${LayoutCopies.KEPT + 5}", kept.first())
    assertEquals(listOf("other 6", "first of 37", "first of 36"), kept.takeLast(3))
  }

  @Test
  fun `the same text twice is one copy, as new as the last time`() {
    val copies = copies()
    copies.start("first")
    copies.keep("a", Reason.SERVER)
    copies.keep("b", Reason.SERVER)
    copies.keep("a", Reason.RESTORE)
    copies.keep("first", Reason.SERVER)
    assertEquals(listOf("a", "b", "first"), texts(copies))
    assertEquals(Reason.RESTORE, copies.list().first().reason)
    // The text of the first start of the next version is an ordinary copy already: it becomes the first of that version.
    val next = copies(38)
    next.start("b")
    for (index in 1..LayoutCopies.KEPT + 1) next.keep("other $index", Reason.SERVER)
    next.prune()
    assertTrue("b" in texts(next))
    assertTrue("first" in texts(next))
  }

  @Test
  fun `a clock that went back never makes the new copy the oldest`() {
    val copies = copies()
    copies.start("first")
    time = 5_000
    for (index in 1..LayoutCopies.KEPT) copies.keep("other $index", Reason.SERVER)
    time = 10
    copies.keep("now", Reason.SERVER)
    copies.prune()
    assertEquals("now", texts(copies).first())
  }

  @Test
  fun `many updates from the server never push out a layout with edits, a restore or the layout before an uninstall`() {
    val copies = copies()
    copies.start("first")
    copies.keep("my edits", Reason.CONFLICT)
    copies.keep("before a restore", Reason.RESTORE)
    copies.keep("before an uninstall", Reason.GONE)
    for (index in 1..LayoutCopies.KEPT * 3) {
      copies.keep("save $index", Reason.SERVER)
      copies.prune()
    }
    assertEquals(LayoutCopies.KEPT + 4, texts(copies).size)
    assertTrue(texts(copies).containsAll(listOf("first", "my edits", "before a restore", "before an uninstall", "save ${LayoutCopies.KEPT * 3}")))
  }

  @Test
  fun `a copy counts only after its folder is on the disk, also after a new start`() {
    var fails = true
    var syncs = 0
    val dir = File(folder.root, "layouts")
    fun open() = LayoutCopies(dir, 37, now = { time }, syncDir = { syncs += 1; if (fails) throw IOException("no space") })
    val copies = open()
    assertThrows(IOException::class.java) { copies.start("a") }
    // The file is there, but its name may not be on the disk.
    assertEquals(listOf("a"), texts(copies))
    assertThrows(IOException::class.java) { copies.keep("a", Reason.SERVER) }
    assertThrows(IOException::class.java) { open().keep("a", Reason.SERVER) }
    fails = false
    copies.keep("a", Reason.SERVER)
    val before = syncs
    copies.keep("a", Reason.SERVER)
    assertEquals("A confirmed copy needs no second sync", before, syncs)
    open().keep("a", Reason.SERVER)
    assertEquals("A new process confirms it once", before + 1, syncs)
  }

  @Test
  fun `the file to share has the exact text, also a large one, and replaces the one before`() {
    val large = "{\"a\":\"${"ש".repeat(900_000)}\"}"
    LayoutShare.write(File(folder.root, "share"), "old")
    assertEquals(large, LayoutShare.write(File(folder.root, "share"), large).readText())
  }

  @Test
  fun `a stop in the middle of a write leaves no copy and no harm`() {
    val dir = File(folder.root, "layouts").apply { mkdirs() }
    File(dir, "writing.part").writeText("{\"hal")
    val copies = copies()
    assertEquals(emptyList<LayoutCopies.Copy>(), copies.list())
    copies.keep("whole", Reason.SERVER)
    assertEquals(listOf("whole"), texts(copies))
  }

  @Test
  fun `throws when the copy cannot be on the disk, and the first start tries again`() {
    val blocked = folder.newFile("blocked")
    assertThrows(IOException::class.java) { copies(dir = blocked).keep("a", Reason.SERVER) }
    assertThrows(IOException::class.java) { copies(dir = blocked).start("a") }
    assertTrue(blocked.delete())
    copies(dir = blocked).start("a")
    assertEquals(listOf("a"), texts(copies(dir = blocked)))

    val unsynced = LayoutCopies(File(folder.root, "unsynced"), 37, syncDir = { throw IOException("no space") })
    assertThrows(IOException::class.java) { unsynced.keep("a", Reason.SERVER) }
    assertFalse(File(folder.root, "unsynced/version").exists())
  }
}
