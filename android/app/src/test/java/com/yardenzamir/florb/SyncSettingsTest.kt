package com.yardenzamir.florb

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.SQLiteMode

/** The remote control stays on, and keeps what is in sync, through the update from 4.5 (async-storage) to SyncSettings.kt. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
@SQLiteMode(SQLiteMode.Mode.NATIVE)
class SyncSettingsTest {
  private val context: Context = RuntimeEnvironment.getApplication()
  private val file = context.getDatabasePath("AsyncStorage")
  private val saved = """{"syncedRevision":412,"syncedKey":"1x2y3z","dirty":true,"editedAt":1797000000000,"enabled":true,"server":"https://sync.example","diagnosticsSeq":9}"""

  /** The database as async-storage 3.1.1 makes it with Room: this table, version 2 and a write-ahead log. */
  private fun oldDatabase(): SQLiteDatabase {
    file.parentFile!!.mkdirs()
    return SQLiteDatabase.openOrCreateDatabase(file, null).apply {
      enableWriteAheadLogging()
      version = 2
      execSQL("CREATE TABLE IF NOT EXISTS `Storage` (`key` TEXT NOT NULL, `value` TEXT, PRIMARY KEY(`key`))")
    }
  }

  @Test
  fun `takes the settings of 4,5 until the first save, also from the write-ahead log`() {
    // Open during the read: the row is only in the log, as after the end of a process.
    oldDatabase().use { old ->
      old.execSQL("INSERT INTO Storage VALUES ('other', 'x'), ('florb.remote.v1', ?)", arrayOf(saved))
      assertTrue(java.io.File(file.path + "-wal").length() > 0)
      assertEquals(saved, SyncSettings.read(context))
      assertEquals(saved, SyncSettings.read(context))
    }
    SyncSettings.write(context, "new")
    assertEquals("new", SyncSettings.read(context))
  }

  @Test
  fun `has no settings on a new install, or when 4,5 saved none`() {
    assertEquals("", SyncSettings.read(context))
    oldDatabase().close()
    assertEquals("", SyncSettings.read(context))
    file.delete()
    SQLiteDatabase.openOrCreateDatabase(file, null).close()
    assertEquals("", SyncSettings.read(context))
  }

  @Test
  fun `a damaged database is an error and stays, never no settings`() {
    file.parentFile!!.mkdirs()
    file.writeText("not a database ".repeat(500))
    val before = file.readBytes().toList()
    assertThrows(SQLiteException::class.java) { SyncSettings.read(context) }
    assertEquals(before, file.readBytes().toList())
  }
}
