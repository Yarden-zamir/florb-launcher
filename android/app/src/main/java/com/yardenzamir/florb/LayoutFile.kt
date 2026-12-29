package com.yardenzamir.florb

import android.content.Context
import android.content.Intent
import android.net.Uri
import java.io.IOException
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException

/** A layout from a file that the person picks (README R14), for example the one of [LayoutShare]. JavaScript checks the text. */
object LayoutFile {
  /** Any type: file managers and cloud apps give a .json file many types, and a type that they do not know is grey. */
  fun picker(): Intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")

  /** Far above every layout, and small enough to read into memory: a wrong pick can be a video. */
  const val LIMIT = 16 * 1024 * 1024

  fun read(context: Context, uri: Uri): String =
    (context.contentResolver.openInputStream(uri) ?: throw IOException("The file cannot be opened")).use(::text)

  fun text(input: InputStream): String {
    val bytes = input.readUpTo(LIMIT + 1)
    if (bytes.isEmpty()) throw IOException("The file is empty")
    if (bytes.size > LIMIT) throw IOException("The file is too large for a layout")
    return try {
      // Strict: a wrong byte would otherwise become a wrong name in the layout.
      Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString().removePrefix("\uFEFF")
    } catch (_: CharacterCodingException) {
      throw IOException("The file is not text")
    }
  }

  /** `readNBytes` needs Android 13. */
  private fun InputStream.readUpTo(limit: Int): ByteArray {
    val out = java.io.ByteArrayOutputStream()
    val part = ByteArray(64 * 1024)
    while (out.size() < limit) {
      val count = read(part, 0, minOf(part.size, limit - out.size()))
      if (count < 0) break
      out.write(part, 0, count)
    }
    return out.toByteArray()
  }
}
