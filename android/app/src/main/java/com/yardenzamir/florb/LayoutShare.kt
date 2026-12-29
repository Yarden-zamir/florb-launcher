package com.yardenzamir.florb

import android.content.ClipData
import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import java.io.File
import java.io.IOException

/**
 * Shares a layout as a .json file. Android refuses a shared text of about 500 000 characters, and a layout with much
 * site data is larger. One file at a time in the cache folder that `share_paths.xml` names.
 */
object LayoutShare {
  const val NAME = "florb-layout.json"

  fun start(context: Context, layout: String) {
    if (layout.isEmpty()) throw IOException("There is no layout to share yet")
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.share", write(File(context.cacheDir, "share"), layout))
    val send =
      Intent(Intent.ACTION_SEND).setType("application/json").putExtra(Intent.EXTRA_STREAM, uri).putExtra(Intent.EXTRA_TITLE, NAME)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    // The share sheet reads the file through the clip data of its own intent.
    send.clipData = ClipData.newRawUri(NAME, uri)
    context.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }

  fun write(folder: File, layout: String): File {
    if (!folder.isDirectory && !folder.mkdirs()) throw IOException("The file to share cannot be made")
    return File(folder, NAME).apply { writeText(layout) }
  }
}
