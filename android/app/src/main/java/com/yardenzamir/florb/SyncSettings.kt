package com.yardenzamir.florb

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import java.io.IOException

/**
 * The settings of the remote control, as the JSON text of `src/remote/runtime.ts`: the switch, the server and what is in
 * sync.
 *
 * Up to 4.5 they were in the database of the package async-storage. [read] takes them from there until the first
 * [write]. An error there is an error here, never "no settings": those would turn the remote control off. Remove
 * [readOld] when the phone has run a version after 4.5.
 */
object SyncSettings {
  private const val PREFS = "florb-sync"
  private const val KEY = "settings"

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  /** '' before the first save. */
  fun read(context: Context): String = prefs(context).getString(KEY, null) ?: readOld(context) ?: ""

  fun write(context: Context, json: String) {
    if (!prefs(context).edit().putString(KEY, json).commit()) throw IOException("The sync settings cannot be written")
  }

  private fun readOld(context: Context): String? {
    val file = context.getDatabasePath("AsyncStorage")
    if (!file.isFile) return null
    // Read and write, because the newest values can be in the write-ahead log. The handler does nothing: Android's own one
    // deletes a damaged database.
    return SQLiteDatabase.openDatabase(file.path, null, SQLiteDatabase.OPEN_READWRITE) {}.use { db ->
      val hasTable = db.rawQuery("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'Storage'", null).use { it.moveToFirst() }
      if (!hasTable) null
      else db.rawQuery("SELECT value FROM Storage WHERE `key` = 'florb.remote.v1'", null).use { if (it.moveToFirst()) it.getString(0) else null }
    }
  }
}
