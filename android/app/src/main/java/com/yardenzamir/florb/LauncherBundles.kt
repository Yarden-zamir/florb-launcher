package com.yardenzamir.florb

import android.content.Context
import java.io.File
import java.security.MessageDigest
import kotlin.concurrent.thread
import org.json.JSONException
import org.json.JSONObject

/**
 * Signed web bundles (README R39): new launcher pages (grid, app list, search) without a new APK. A bundle is one JSON
 * file that bin/florb-bundle.mjs makes:
 *
 * `{"florbBundle": 1, "payload": "<JSON text>", "signature": "<128 hex digits>"}`, with the payload
 * `{"florbBundle": 1, "version": "<text>", "appVersionCode": <int>, "sequence": <int>, "files": {"grid.html": "<file text>", …}}`.
 *
 * The signature is Ed25519 over the UTF-8 bytes of the payload text, by the key whose public half is [PUBLIC_KEY].
 * [Bundle.check] refuses a bundle with another signature or with a lower `sequence` than the highest that this phone
 * took (docs/bundles.md RB8), so an old signed bundle cannot come back. The launcher then keeps what it loads now and
 * Settings shows why. A bundle serves only the APK that it was built for: `appVersionCode` must be the app's version
 * code (RB9). A bundle for another version code is not an error: the app's own pages serve, and Settings says so. A checked bundle goes to `filesDir/launcher-bundle/<hash>/`, and [LauncherAssets] serves
 * `/launcher/` from it instead of the APK. A new bundle takes over when the launcher leaves the screen ([takeSwap]), so
 * a page never changes while the person looks at it.
 *
 * Known limit: the files are UTF-8 text (HTML, JavaScript, CSS). Revisit when the pages need images or fonts.
 */
object LauncherBundles {
  /**
   * The raw public key of the bundle signing key, in hex: the last 32 bytes of its SubjectPublicKeyInfo
   * `MCowBQYDK2VwAyEAKM7SUOIXx6uKiWjuNcl2qCl4QhwUnYwSPxAMMWzfkP0=`. The same key as `PUBLIC_KEY` in bin/bundle-lib.mjs.
   */
  const val PUBLIC_KEY = "28ced250e217c7ab8a8968ee35c976a82978421c149d8c123f100c316cdf90fd"
  /** Characters of a bundle file. The same as `SIZE_LIMIT` in src/launcherBundle.ts. */
  const val SIZE_LIMIT = 8_000_000
  const val FILES_LIMIT = 300
  /** The pages that a bundle must have: the bundled launcher panes. */
  val REQUIRED = setOf("grid.html", "drawer.html", "search.html", "sheet.html", "canvas.html")
  private const val DIR = "launcher-bundle"
  private const val ACTIVE = "active.json"
  private const val PREFS = "florb"
  private const val REFUSED = "bundleRefused"
  /** A good bundle for another app version code (RB9): `{address, version, appVersionCode}`. */
  private const val OTHER_APP = "bundleOtherApp"
  /** The highest `sequence` that this phone took. It stays when the layout drops the bundle address. */
  private const val SEQUENCE = "bundleSequence"

  /**
   * A bundle that passed every check. [hash] is the SHA-256 of the payload, in hex. It serves only when [appVersionCode]
   * is the app's version code ([isForThisApp]).
   */
  class Bundle(val version: String, val appVersionCode: Int, val sequence: Int, val files: Map<String, String>, val hash: String) {
    companion object {
      /**
       * Checks the bundle file [text] against the raw Ed25519 key [publicKey] and the [highestSequence] that this phone
       * took (0 for none). Throws [Refused] with the reason in words. The app version code is not a refusal (RB9).
       */
      fun check(text: String, publicKey: ByteArray, highestSequence: Int): Bundle {
        if (text.length > SIZE_LIMIT) throw Refused("The bundle is larger than $SIZE_LIMIT characters")
        try {
          val envelope = JSONObject(text)
          if (envelope.optInt("florbBundle") != 1) throw Refused("This is not a Florb bundle of format 1")
          val payload = envelope.getString("payload")
          val signature = hex(envelope.getString("signature")) ?: throw Refused("The signature is not 128 hex digits")
          if (signature.size != 64 || !Ed25519.verify(publicKey, payload.toByteArray(Charsets.UTF_8), signature)) {
            throw Refused("The signature does not match Florb's key")
          }
          val body = JSONObject(payload)
          if (body.optInt("florbBundle") != 1) throw Refused("The signed part is not of format 1")
          val version = body.getString("version")
          if (version.length !in 1..40) throw Refused("The version is not 1 to 40 characters")
          val appVersionCode = wholeNumber(body, "appVersionCode")
          val sequence = wholeNumber(body, "sequence")
          if (sequence < highestSequence) {
            throw Refused("Bundle $version has sequence $sequence; this phone took sequence $highestSequence already, so it is an older release")
          }
          val list = body.getJSONObject("files")
          if (list.length() > FILES_LIMIT) throw Refused("The bundle has more than $FILES_LIMIT files")
          val files =
            list.keys().asSequence().associateWith { path ->
              if (!isPath(path)) throw Refused("The bundle has a bad file path")
              list.getString(path)
            }
          val missing = REQUIRED - files.keys
          if (missing.isNotEmpty()) throw Refused("The bundle has no ${missing.sorted().joinToString()}")
          return Bundle(version, appVersionCode, sequence, files, toHex(MessageDigest.getInstance("SHA-256").digest(payload.toByteArray(Charsets.UTF_8))))
        } catch (error: JSONException) {
          throw Refused("The bundle is not valid: ${error.message}")
        }
      }
    }
  }

  class Refused(message: String) : Exception(message)

  /** RB9: a bundle serves only the APK that it was built for, never an older or a newer one. */
  fun isForThisApp(appVersionCode: Int): Boolean = appVersionCode == BuildConfig.VERSION_CODE

  /** A JSON integer from 1 to [Int.MAX_VALUE]. Not `getInt`, which also takes "5" and 5.7. The same rule as `isWhole` in bin/bundle-lib.mjs. */
  private fun wholeNumber(body: JSONObject, key: String): Int {
    val value = body.opt(key)
    if (value !is Int || value < 1) throw Refused("$key is not a whole number from 1 to ${Int.MAX_VALUE}")
    return value
  }

  /** Path segments of ASCII letters, digits, `.`, `_` and `-`, with no `.` or `..` segment. */
  fun isPath(path: String): Boolean =
    path.length in 1..200 &&
      path.split('/').all { segment ->
        segment.isNotEmpty() && segment != "." && segment != ".." && segment.all { it in 'a'..'z' || it in 'A'..'Z' || it in '0'..'9' || it in "._-" }
      }

  /** Bytes of lower-case or upper-case hex text, or null. */
  fun hex(text: String): ByteArray? {
    if (text.length % 2 != 0) return null
    return ByteArray(text.length / 2) { index ->
      val high = Character.digit(text[index * 2], 16)
      val low = Character.digit(text[index * 2 + 1], 16)
      if (high < 0 || low < 0) return null
      (high * 16 + low).toByte()
    }
  }

  private fun toHex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }

  /** The folder that `/launcher/` comes from, or null for the pages in the APK. Read on WebView network threads. */
  @Volatile
  var serving: File? = null
    private set

  /** The folder that takes over at the next [takeSwap]: a new bundle, or null for the APK's pages. */
  @Volatile private var next: File? = null
  @Volatile private var swapPending = false

  /**
   * At start: serves the active bundle when it is for this app version code (RB9). Else the APK's pages serve and the
   * active bundle goes; the download at start (RB7) then tells Settings about it. The folders of other bundles go on another thread.
   */
  @Synchronized
  fun load(context: Context) {
    val active = readActive(context)
    // optInt: an active.json of an older app has no appVersionCode, so 0, which is never this app.
    val dir = active?.let { File(root(context), it.getString("dir")) }?.takeIf { it.isDirectory && isForThisApp(active.optInt("appVersionCode")) }
    if (active != null && dir == null) File(root(context), ACTIVE).delete()
    serving = dir
    next = serving
    swapPending = false
    thread(name = "florb-old-bundles") { Guard.run("old bundles") { deleteOthers(context) } }
  }

  @Synchronized
  private fun deleteOthers(context: Context) {
    root(context).listFiles()?.filter { it.isDirectory && it != serving && it != next }?.forEach { it.deleteRecursively() }
  }

  /**
   * Checks and stores the bundle file [text] from [address], and returns the new [status]. A refused bundle changes
   * nothing that loads; the status keeps the reason.
   */
  @Synchronized
  fun install(context: Context, address: String, text: String): JSONObject {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    try {
      val highest = prefs.getInt(SEQUENCE, 0)
      val bundle = Bundle.check(text, requireNotNull(hex(PUBLIC_KEY)), highest)
      if (!isForThisApp(bundle.appVersionCode)) {
        // Not taken: no files, no sequence. The APK's pages serve until a bundle for this app comes.
        File(root(context), ACTIVE).delete()
        val otherApp = JSONObject().put("address", address).put("version", bundle.version).put("appVersionCode", bundle.appVersionCode)
        prefs.edit().remove(REFUSED).putString(OTHER_APP, otherApp.toString()).apply()
        if (next != null) setNext(null)
        return status(context)
      }
      val dir = File(root(context), bundle.hash)
      if (!dir.isDirectory) {
        val temporary = File(root(context), "${bundle.hash}.tmp").apply { deleteRecursively() }
        for ((path, content) in bundle.files) {
          File(temporary, path).apply { parentFile?.mkdirs() }.writeText(content, Charsets.UTF_8)
        }
        check(temporary.renameTo(dir)) { "Cannot store the bundle" }
      }
      // commit, not apply: the rollback guard must be on disk before the bundle can serve (off the main thread).
      check(prefs.edit().remove(REFUSED).remove(OTHER_APP).putInt(SEQUENCE, maxOf(highest, bundle.sequence)).commit()) { "Cannot store the bundle sequence" }
      writeActive(context, JSONObject().put("dir", dir.name).put("version", bundle.version).put("appVersionCode", bundle.appVersionCode).put("address", address))
      if (next != dir) setNext(dir)
    } catch (refused: Refused) {
      prefs.edit().remove(OTHER_APP).putString(REFUSED, JSONObject().put("address", address).put("reason", refused.message).toString()).apply()
    }
    return status(context)
  }

  /** No bundle address in the layout: the APK's pages take over at the next [takeSwap]. */
  @Synchronized
  fun clear(context: Context): JSONObject {
    File(root(context), ACTIVE).delete()
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(REFUSED).remove(OTHER_APP).apply()
    if (next != null) setNext(null)
    return status(context)
  }

  /**
   * For Settings: `{active: {version, address} or null, serving: "bundle" or "apk", pending: true when a change waits
   * for the launcher to leave the screen, refused: {address, reason} or null, otherApp: {address, version,
   * appVersionCode} or null}`.
   */
  @Synchronized
  fun status(context: Context): JSONObject {
    val active = readActive(context)
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val refused = prefs.getString(REFUSED, null)
    val otherApp = prefs.getString(OTHER_APP, null)
    return JSONObject()
      .put("active", active?.let { JSONObject().put("version", it.getString("version")).put("address", it.getString("address")) } ?: JSONObject.NULL)
      .put("serving", if (serving == null) "apk" else "bundle")
      .put("pending", swapPending)
      .put("refused", refused?.let(::JSONObject) ?: JSONObject.NULL)
      .put("otherApp", otherApp?.let(::JSONObject) ?: JSONObject.NULL)
  }

  /** True once when a new bundle (or the APK's pages) waits to take over. The caller then loads the launcher pages again. */
  @Synchronized
  fun takeSwap(): Boolean {
    if (!swapPending) return false
    swapPending = false
    serving = next
    return true
  }

  private fun setNext(dir: File?) {
    next = dir
    swapPending = dir != serving
  }

  private fun root(context: Context) = File(context.filesDir, DIR).apply { mkdirs() }

  private fun readActive(context: Context): JSONObject? {
    val file = File(root(context), ACTIVE)
    return if (file.isFile) JSONObject(file.readText()) else null
  }

  private fun writeActive(context: Context, value: JSONObject) {
    val temporary = File(root(context), "$ACTIVE.tmp")
    temporary.writeText(value.toString())
    check(temporary.renameTo(File(root(context), ACTIVE))) { "Cannot store the bundle state" }
  }
}
