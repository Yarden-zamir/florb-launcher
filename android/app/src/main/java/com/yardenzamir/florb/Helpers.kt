package com.yardenzamir.florb

import android.content.Context
import android.view.View
import android.widget.Toast
import java.io.ByteArrayOutputStream
import java.io.InputStream

/** [value] dp in pixels. */
fun View.dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

fun Context.toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()

fun Context.toast(text: Int, vararg values: Any?) = toast(getString(text, *values))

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
