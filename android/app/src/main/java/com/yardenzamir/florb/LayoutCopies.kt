package com.yardenzamir.florb

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import org.json.JSONArray
import org.json.JSONObject

/**
 * Copies of earlier layouts on this phone (README R89): the exact stored text, one file each in [dir], named
 * `<time>-<reason>-<version code>.json`. [LayoutOwner] makes one before it replaces the layout, and stops when that
 * fails. A copy is on the disk before [keep] returns.
 *
 * It keeps the first copy of each app [version] and the newest [KEPT] others. The same text twice is one copy.
 *
 * [syncDir] makes a rename in the folder survive a power cut; the JVM of the tests has no Android call for it.
 */
class LayoutCopies(private val dir: File, private val version: Int, private val now: () -> Long = System::currentTimeMillis, private val syncDir: (File) -> Unit = {}) {

  /** What replaced the layout of the copy. */
  enum class Reason(val key: String) {
    /** The first start of a new app version, before any other code can write. */
    UPDATE("update"),
    /** A layout from the sync server. */
    SERVER("server"),
    /** A restore or a reset in the settings. */
    RESTORE("restore"),
    /** The tiles of uninstalled apps left (README R86). */
    GONE("gone");

    companion object {
      fun of(key: String): Reason = requireNotNull(entries.find { it.key == key }) { "Unknown reason for a copy: $key" }
    }
  }

  data class Copy(val file: File, val time: Long, val reason: Reason, val version: Int)

  /** Keeps [text] as [Reason.UPDATE] once per app version. Throws [IOException] when it cannot; the next start tries again. */
  @Synchronized
  fun start(text: String) {
    val marker = File(dir, MARKER)
    if (marker.isFile && marker.readText() == version.toString()) return
    keep(text, Reason.UPDATE)
    write(marker, version.toString().toByteArray())
  }

  /** Keeps [text]; an empty one is no layout. Throws [IOException] when the copy is not on the disk. */
  @Synchronized
  fun keep(text: String, reason: Reason) {
    if (text.isEmpty()) return
    val all = list()
    val bytes = text.toByteArray()
    val same = all.find { it.file.length() == bytes.size.toLong() && it.file.readBytes().contentEquals(bytes) }
    if (same != null && same in firsts(all)) return
    // Never older than the newest copy, also after the clock went back: the newest ones stay.
    val time = maxOf(now(), (all.firstOrNull()?.time ?: 0) + 1)
    val target = File(dir, "$time-${reason.key}-$version.json")
    if (same != null) rename(same.file, target) else write(target, bytes)
    val left = list()
    left.filter { it !in firsts(left) }.drop(KEPT).forEach { it.file.delete() }
  }

  /** Newest first. */
  @Synchronized
  fun list(): List<Copy> = dir.listFiles().orEmpty().mapNotNull(::parse).sortedByDescending { it.time }

  /** `[{id, at, reason, version}]` for the settings, newest first. */
  fun toJson(): JSONArray = JSONArray(list().map { JSONObject().put("id", it.file.name).put("at", it.time).put("reason", it.reason.key).put("version", it.version) })

  /** The exact text of the copy [id] of [toJson]. */
  @Synchronized
  fun read(id: String): String = requireNotNull(list().find { it.file.name == id }) { "This earlier layout is not on the phone any more" }.file.readText()

  private fun firsts(all: List<Copy>): Set<Copy> = all.groupBy { it.version }.values.map { it.last() }.toSet()

  private fun parse(file: File): Copy? {
    val parts = file.name.removeSuffix(".json").split('-')
    if (!file.name.endsWith(".json") || parts.size != 3) return null
    return Copy(file, parts[0].toLongOrNull() ?: return null, Reason.entries.find { it.key == parts[1] } ?: return null, parts[2].toIntOrNull() ?: return null)
  }

  /** Writes a whole file or nothing: a stop in the middle leaves only [PART]. */
  private fun write(target: File, bytes: ByteArray) {
    if (!dir.isDirectory && !dir.mkdirs()) throw IOException("The folder for earlier layouts cannot be made")
    val part = File(dir, PART)
    FileOutputStream(part).use {
      it.write(bytes)
      it.fd.sync()
    }
    rename(part, target)
  }

  private fun rename(from: File, to: File) {
    if (!from.renameTo(to)) throw IOException("${to.name} cannot be written")
    syncDir(dir)
  }

  companion object {
    const val KEPT = 20
    private const val PART = "writing.part"
    /** Holds the version code whose first start made its copy. */
    private const val MARKER = "version"
  }
}
