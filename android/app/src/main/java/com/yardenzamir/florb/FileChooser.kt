package com.yardenzamir.florb

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient.FileChooserParams
import androidx.core.content.FileProvider
import java.io.File

/** The rules of [FileChooser]. No Android types, so JVM tests cover it (FileChooserTest.kt). */
object FileRules {
  /** The MIME types of the page's `accept` (types and `.extensions`). Any file when it names none, or one that the phone does not know. */
  fun mimeTypes(accept: List<String>, ofExtension: (String) -> String?): List<String> {
    val types = accept.flatMap { it.split(',') }.map { it.trim().lowercase() }.filter { it.isNotEmpty() }.map { if (it.startsWith('.')) ofExtension(it.drop(1)) else it.takeIf { '/' in it } }
    return if (types.isEmpty() || null in types) listOf("*/*") else types.filterNotNull().distinct()
  }

  fun takes(types: List<String>, kind: String): Boolean = types.any { it == "*/*" || it.startsWith("$kind/") }

  /** A page never gets a file of Florb itself, also when a picker app names one. */
  fun safe(scheme: String?, authority: String?, ownPackage: String): Boolean = scheme == "content" && authority != null && !authority.startsWith(ownPackage)
}

/**
 * The file chooser of a website pane (`<input type="file">`): Android's picker, and the camera when the page takes images
 * or videos. The camera app takes the picture, so Florb needs no camera permission. Every request gets one answer: the
 * page hears of a cancel too, else its button stays dead.
 */
class FileChooser(private val activity: Activity) {
  private class Pending(val done: ValueCallback<Array<Uri>>, val captures: Map<Uri, File>)

  private var pending: Pending? = null

  /** Opens the chooser for [params]. False when this phone has nothing that picks a file: the page then hears a cancel. */
  fun open(params: FileChooserParams, done: ValueCallback<Array<Uri>>): Boolean {
    answer(null)
    val types = FileRules.mimeTypes(params.acceptTypes.orEmpty().toList(), MimeTypeMap.getSingleton()::getMimeTypeFromExtension)
    val captures = mutableMapOf<Uri, File>()
    val cameras = buildList {
      if (FileRules.takes(types, "image")) camera(MediaStore.ACTION_IMAGE_CAPTURE, "jpg", captures)?.let(::add)
      if (FileRules.takes(types, "video")) camera(MediaStore.ACTION_VIDEO_CAPTURE, "mp4", captures)?.let(::add)
    }
    val files =
      Intent(Intent.ACTION_GET_CONTENT)
        .addCategory(Intent.CATEGORY_OPENABLE)
        .setType(types.singleOrNull() ?: "*/*")
        .putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
    // `capture` on the input: the site wants a new picture, not an old one.
    val direct = cameras.firstOrNull().takeIf { params.isCaptureEnabled }
    pending = Pending(done, captures)
    return try {
      activity.startActivityForResult(direct ?: Intent.createChooser(files, params.title).putExtra(Intent.EXTRA_INITIAL_INTENTS, cameras.toTypedArray()), REQUEST)
      true
    } catch (_: ActivityNotFoundException) {
      pending = null
      false
    }
  }

  /** A camera app that writes to a new file of Florb, or null when the phone has none. */
  private fun camera(action: String, extension: String, captures: MutableMap<Uri, File>): Intent? {
    val intent = Intent(action)
    val apps = activity.packageManager.queryIntentActivities(intent, 0).map { it.activityInfo.packageName }.distinct()
    if (apps.isEmpty()) return null
    val folder = File(activity.cacheDir, "captures").apply { mkdirs() }
    // An upload can still read a file of the last minutes.
    folder.listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > KEEP_MS }?.forEach { it.delete() }
    val file = File(folder, "${System.currentTimeMillis()}.$extension")
    val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.files", file)
    captures[uri] = file
    // The chooser starts the camera, not Florb, so the flags of the intent do not always reach it.
    for (app in apps) activity.grantUriPermission(app, uri, GRANTS)
    return intent.putExtra(MediaStore.EXTRA_OUTPUT, uri).addFlags(GRANTS)
  }

  /** The result of the chooser. False for another request. */
  fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?): Boolean {
    if (requestCode != REQUEST) return false
    val captures = pending?.captures.orEmpty()
    val clip = data?.clipData
    val picked = if (clip != null) (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri } else listOfNotNull(data?.data)
    val safe = picked.filter { FileRules.safe(it.scheme, it.authority, activity.packageName) }
    val taken = captures.filterValues { it.length() > 0 }.keys
    captures.keys.forEach { activity.revokeUriPermission(it, GRANTS) }
    answer(if (resultCode == Activity.RESULT_OK) (safe + taken).toTypedArray().takeIf { it.isNotEmpty() } else null)
    return true
  }

  private fun answer(files: Array<Uri>?) {
    pending?.done?.onReceiveValue(files)
    pending = null
  }

  private companion object {
    const val REQUEST = 0x4b1
    const val KEEP_MS = 24 * 60 * 60 * 1000L
    const val GRANTS = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
  }
}
