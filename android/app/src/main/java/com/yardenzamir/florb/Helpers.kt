package com.yardenzamir.florb

import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.view.View
import android.widget.Toast
import androidx.core.content.FileProvider
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import org.json.JSONArray
import org.json.JSONObject

/** [value] dp in pixels. */
fun View.dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

fun Context.toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()

fun Context.toast(text: Int, vararg values: Any?) = toast(getString(text, *values))

/** The name of an app, or its package name when the phone does not have it. */
fun Context.appName(packageName: String): String =
  try {
    packageManager.getApplicationLabel(packageManager.getApplicationInfo(packageName, 0)).toString()
  } catch (_: PackageManager.NameNotFoundException) {
    packageName
  }

/** The address under which another app gets [file], a file in a folder of `file_paths.xml`. */
fun Context.uriForOthers(file: File): Uri = FileProvider.getUriForFile(this, "$packageName.files", file)

/** Throws a [org.json.JSONException] for an entry that is no object. */
fun JSONArray.objects(): List<JSONObject> = (0 until length()).map(::getJSONObject)

fun JSONArray.strings(): List<String> = (0 until length()).map(::getString)

/** At most [limit] bytes. `InputStream.readNBytes` needs Android 13. */
fun InputStream.readUpTo(limit: Int): ByteArray {
  val out = ByteArrayOutputStream()
  val buffer = ByteArray(8192)
  while (out.size() < limit) {
    val read = read(buffer, 0, minOf(buffer.size, limit - out.size()))
    if (read < 0) break
    out.write(buffer, 0, read)
  }
  return out.toByteArray()
}
