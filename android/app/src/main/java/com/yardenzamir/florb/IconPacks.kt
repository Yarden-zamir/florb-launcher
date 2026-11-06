package com.yardenzamir.florb

import android.content.Context
import android.content.Intent
import android.content.pm.LauncherActivityInfo
import android.content.pm.LauncherApps
import android.content.pm.PackageManager
import android.content.res.Resources
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.net.Uri
import android.os.Process
import android.util.Base64
import android.util.Log
import com.caverock.androidsvg.SVG
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import org.json.JSONArray
import org.json.JSONObject
import org.xmlpull.v1.XmlPullParser
import org.xmlpull.v1.XmlPullParserFactory

/**
 * Icon packs: Florb packs (JSON, format in README.md, checked by src/iconPack.ts) and Android icon pack apps (the
 * ADW / Nova convention: `appfilter.xml` maps launcher activities to drawables). Every icon renders to a PNG file
 * under `filesDir/icon-cache/<pack revision>/`, so JavaScript shows only files. A pack never breaks the launcher: an
 * icon that does not render is left out, and the app keeps its own icon.
 */
object IconPacks {
  private const val TAG = "FlorbIcons"
  private const val SIZE = 192
  private const val MAX_DOWNLOAD = 2 * 1024 * 1024

  /** Intent actions that icon pack apps answer to. The same list as Lawnchair and other open launchers. */
  private val PACK_ACTIONS =
    listOf(
      "org.adw.launcher.THEMES",
      "org.adw.launcher.icons.ACTION_PICK_ICON",
      "com.novalauncher.THEME",
      "com.teslacoilsw.launcher.THEME",
      "com.gau.go.launcherex.theme",
      "com.anddoes.launcher.THEME",
      "com.fede.launcher.THEME_ICONPACK",
      "com.dlto.atom.launcher.THEME",
    )

  // --- Packs ------------------------------------------------------------------------------------------------------

  private sealed interface Pack {
    /** Changes when the pack changes, so old icon files are never shown for a new pack. */
    val revision: String

    /** Names of all icons, for the picker. */
    fun names(): List<String>

    /** The icon name for an app, or null. */
    fun iconFor(activity: LauncherActivityInfo): String?

    fun render(name: String): Bitmap?

    /** The app's own icon in the pack's style, or null when the pack has no fallback. */
    fun fallback(own: Drawable): Bitmap?
  }

  private class FlorbPack(id: String, private val json: JSONObject, modified: Long) : Pack {
    override val revision = "florb-${safe(id)}-$modified"
    private val icons = json.optJSONObject("icons") ?: JSONObject()
    private val extras = json.optJSONObject("extras") ?: JSONObject()
    private val fallback = json.optJSONObject("fallback")
    private val fallbackLayers by lazy {
      fallback?.let { spec ->
        Triple(spec.image("background"), spec.image("mask"), spec.image("overlay"))
      }
    }

    override fun names(): List<String> = icons.keys().asSequence().toList() + extras.keys().asSequence().toList()

    override fun iconFor(activity: LauncherActivityInfo): String? =
      activity.componentName.packageName.takeIf { icons.has(it) }

    override fun render(name: String): Bitmap? {
      val address = icons.optString(name).ifEmpty { extras.optString(name) }
      return if (address.isEmpty()) null else decodeImage(address)
    }

    override fun fallback(own: Drawable): Bitmap? {
      val spec = fallback ?: return null
      val (background, mask, overlay) = fallbackLayers ?: return null
      return composite(own, background, mask, PorterDuff.Mode.DST_IN, overlay, spec.optDouble("scale", 1.0).toFloat())
    }

    private fun JSONObject.image(key: String): Bitmap? =
      if (isNull(key)) null else optString(key).takeIf { it.isNotEmpty() }?.let(::decodeImage)
  }

  private class AndroidPack(private val packageName: String, private val res: Resources, updated: Long) : Pack {
    override val revision = "android-${safe(packageName)}-$updated"
    private val byComponent = HashMap<String, String>()
    private val byPackage = HashMap<String, String>()
    private val drawables = LinkedHashSet<String>()
    private var back: String? = null
    private var mask: String? = null
    private var upon: String? = null
    private var scale = 1f

    init {
      read("appfilter") { parser ->
        when (parser.name) {
          "item" -> {
            val component = parser.getAttributeValue(null, "component")
            val drawable = parser.getAttributeValue(null, "drawable")
            val parsed = component?.let(::parseComponent)
            if (parsed != null && !drawable.isNullOrEmpty()) {
              byComponent.putIfAbsent("${parsed.first}/${parsed.second}", drawable)
              byPackage.putIfAbsent(parsed.first, drawable)
              drawables.add(drawable)
            }
          }
          "iconback" -> back = parser.getAttributeValue(null, "img1") ?: back
          "iconmask" -> mask = parser.getAttributeValue(null, "img1") ?: mask
          "iconupon" -> upon = parser.getAttributeValue(null, "img1") ?: upon
          "scale" -> scale = parser.getAttributeValue(null, "factor")?.toFloatOrNull()?.coerceIn(0.1f, 1f) ?: scale
        }
      }
      // drawable.xml lists every icon, also the ones that no app uses.
      read("drawable") { parser ->
        if (parser.name == "item") {
          parser.getAttributeValue(null, "drawable")?.takeIf { it.isNotEmpty() }?.let(drawables::add)
        }
      }
    }

    override fun names(): List<String> = drawables.filter { drawableId(it) != 0 }

    override fun iconFor(activity: LauncherActivityInfo): String? {
      val component = activity.componentName
      return (byComponent["${component.packageName}/${component.className}"] ?: byPackage[component.packageName])
        ?.takeIf { drawableId(it) != 0 }
    }

    override fun render(name: String): Bitmap? {
      val id = drawableId(name)
      return if (id == 0) null else toBitmap(res.getDrawable(id, null))
    }

    private val layers by lazy {
      Triple(back?.let(::render), mask?.let(::render), upon?.let(::render))
    }

    override fun fallback(own: Drawable): Bitmap? {
      val (backBitmap, maskBitmap, uponBitmap) = layers
      if (backBitmap == null && maskBitmap == null && uponBitmap == null) {
        return null
      }
      // ADW convention: opaque parts of the mask cut the icon away.
      return composite(own, backBitmap, maskBitmap, PorterDuff.Mode.DST_OUT, uponBitmap, scale)
    }

    private fun drawableId(name: String): Int = res.getIdentifier(name, "drawable", packageName)

    /** Reads `res/xml/<name>.xml`, else `assets/<name>.xml`, and calls [onTag] for each start tag. */
    private fun read(name: String, onTag: (XmlPullParser) -> Unit) {
      var stream: InputStream? = null
      try {
        val id = res.getIdentifier(name, "xml", packageName)
        val parser: XmlPullParser =
          if (id != 0) {
            res.getXml(id)
          } else {
            stream = res.assets.open("$name.xml")
            XmlPullParserFactory.newInstance().newPullParser().apply { setInput(stream, null) }
          }
        while (parser.next() != XmlPullParser.END_DOCUMENT) {
          if (parser.eventType == XmlPullParser.START_TAG) {
            onTag(parser)
          }
        }
      } catch (_: java.io.IOException) {
        // The pack has no such file.
      } catch (error: Exception) {
        Log.w(TAG, "Cannot read $name.xml of $packageName", error)
      } finally {
        stream?.close()
      }
    }
  }

  /** `ComponentInfo{package/class}` to package and full class name. */
  private fun parseComponent(value: String): Pair<String, String>? {
    val inner = value.substringAfter('{', "").substringBefore('}', "")
    val packageName = inner.substringBefore('/', "")
    var className = inner.substringAfter('/', "")
    if (packageName.isEmpty() || className.isEmpty()) {
      return null
    }
    if (className.startsWith('.')) {
      className = packageName + className
    }
    return packageName to className
  }

  /** Parsed packs by revision. Parsing appfilter.xml of a large pack takes a while. */
  private val packs = HashMap<String, Pack>()

  private fun packsDir(context: Context) = File(context.filesDir, "icon-packs").apply { mkdirs() }

  private fun cacheRoot(context: Context) = File(context.filesDir, "icon-cache")

  private fun open(context: Context, packId: String): Pack {
    val kind = packId.substringBefore(':')
    val name = packId.substringAfter(':')
    val pack: Pack =
      when (kind) {
        "florb" -> {
          val file = File(packsDir(context), "${safe(name)}.json")
          require(file.isFile) { "The icon pack $name is not stored" }
          val revision = "florb-${safe(name)}-${file.lastModified()}"
          synchronized(packs) { packs[revision] } ?: FlorbPack(name, JSONObject(file.readText()), file.lastModified())
        }
        "android" -> {
          val pm = context.packageManager
          val updated =
            try {
              pm.getPackageInfo(name, 0).lastUpdateTime
            } catch (_: PackageManager.NameNotFoundException) {
              throw IllegalArgumentException("The icon pack app $name is not installed")
            }
          val revision = "android-${safe(name)}-$updated"
          synchronized(packs) { packs[revision] } ?: AndroidPack(name, pm.getResourcesForApplication(name), updated)
        }
        else -> throw IllegalArgumentException("Unknown icon pack id $packId")
      }
    synchronized(packs) { packs[pack.revision] = pack }
    return pack
  }

  // --- Calls from FlorbModule -------------------------------------------------------------------------------------

  fun list(context: Context): JSONArray {
    val result = JSONArray()
    packsDir(context).listFiles { file -> file.name.endsWith(".meta.json") }?.sortedBy { it.name }?.forEach { file ->
      try {
        val meta = JSONObject(file.readText())
        result.put(
          JSONObject()
            .put("id", "florb:${meta.getString("id")}")
            .put("name", meta.getString("name"))
            .put("version", meta.getString("version"))
        )
      } catch (error: Exception) {
        Log.w(TAG, "Cannot read ${file.name}", error)
      }
    }
    val pm = context.packageManager
    PACK_ACTIONS.flatMap { action -> pm.queryIntentActivities(Intent(action), 0) }
      .map { it.activityInfo.applicationInfo }
      .distinctBy { it.packageName }
      .sortedBy { it.loadLabel(pm).toString().lowercase() }
      .forEach { info ->
        val version =
          try {
            pm.getPackageInfo(info.packageName, 0).versionName ?: ""
          } catch (_: PackageManager.NameNotFoundException) {
            ""
          }
        result.put(
          JSONObject()
            .put("id", "android:${info.packageName}")
            .put("name", info.loadLabel(pm).toString())
            .put("version", version)
        )
      }
    return result
  }

  fun save(context: Context, json: String) {
    val pack = JSONObject(json)
    val id = pack.getString("id")
    val dir = packsDir(context)
    writeAtomic(File(dir, "${safe(id)}.json"), json.toByteArray())
    val meta = JSONObject().put("id", id).put("name", pack.getString("name")).put("version", pack.getString("version"))
    writeAtomic(File(dir, "${safe(id)}.meta.json"), meta.toString().toByteArray())
  }

  fun remove(context: Context, packId: String) {
    require(packId.startsWith("florb:")) { "Only Florb packs can be removed here. Uninstall an icon pack app." }
    val id = safe(packId.removePrefix("florb:"))
    File(packsDir(context), "$id.json").delete()
    File(packsDir(context), "$id.meta.json").delete()
    cacheRoot(context).listFiles { file -> packOf(file.name) == "florb-$id" }?.forEach { it.deleteRecursively() }
  }

  fun load(context: Context, packId: String): JSONObject {
    val pack = open(context, packId)
    val dir = cacheDir(context, pack)
    val icons = JSONObject()
    val fallback = JSONObject()
    val apps = context.getSystemService(Context.LAUNCHER_APPS_SERVICE) as LauncherApps
    val pm = context.packageManager
    apps.getActivityList(null, Process.myUserHandle()).distinctBy { it.componentName.packageName }.forEach { activity ->
      val packageName = activity.componentName.packageName
      val name = pack.iconFor(activity)
      val uri = name?.let { iconFile(dir, pack, it) }
      if (uri != null) {
        icons.put(packageName, uri)
        return@forEach
      }
      // The app's own icon changes with app updates.
      val updated =
        try {
          pm.getPackageInfo(packageName, 0).lastUpdateTime
        } catch (_: PackageManager.NameNotFoundException) {
          return@forEach
        }
      val file = File(dir, "fallback-${safe(packageName)}-$updated.png")
      val rendered =
        file.isFile ||
          (try {
            pack.fallback(activity.getIcon(0))?.let { writePng(file, it) } ?: false
          } catch (error: Exception) {
            Log.w(TAG, "Cannot draw the fallback icon of $packageName", error)
            false
          })
      if (rendered) {
        fallback.put(packageName, Uri.fromFile(file).toString())
      }
    }
    return JSONObject().put("icons", icons).put("fallback", fallback)
  }

  fun names(context: Context, packId: String): JSONArray = JSONArray(open(context, packId).names())

  fun render(context: Context, packId: String, name: String): String {
    val pack = open(context, packId)
    return iconFile(cacheDir(context, pack), pack, name) ?: ""
  }

  // --- Files ------------------------------------------------------------------------------------------------------

  /** The cache folder of this pack revision. Removes the folders of older revisions of the same pack. */
  private fun cacheDir(context: Context, pack: Pack): File {
    val root = cacheRoot(context)
    val dir = File(root, pack.revision)
    if (!dir.isDirectory) {
      root.listFiles { file -> packOf(file.name) == packOf(pack.revision) }?.forEach { it.deleteRecursively() }
      dir.mkdirs()
    }
    return dir
  }

  /** `florb-<id>` or `android-<package>` of a revision folder name: the revision ends with `-<time>`. */
  private fun packOf(revision: String): String = revision.substringBeforeLast('-')

  /** The file address of a pack icon, rendered on first use. Null when it does not render. */
  private fun iconFile(dir: File, pack: Pack, name: String): String? {
    val file = File(dir, "icon-${URLEncoder.encode(name, "UTF-8")}.png")
    if (file.isFile) {
      return Uri.fromFile(file).toString()
    }
    return try {
      val bitmap = pack.render(name) ?: return null
      if (writePng(file, bitmap)) Uri.fromFile(file).toString() else null
    } catch (error: Exception) {
      Log.w(TAG, "Cannot draw icon $name", error)
      null
    }
  }

  private fun writePng(file: File, bitmap: Bitmap): Boolean {
    val bytes = ByteArrayOutputStream()
    if (!bitmap.compress(Bitmap.CompressFormat.PNG, 100, bytes)) {
      return false
    }
    writeAtomic(file, bytes.toByteArray())
    return true
  }

  /** Writes through a temporary file, so a reader never sees half a file. */
  private fun writeAtomic(file: File, bytes: ByteArray) {
    val temp = File(file.parentFile, "${file.name}.${Thread.currentThread().id}.tmp")
    temp.writeBytes(bytes)
    if (!temp.renameTo(file)) {
      temp.delete()
      throw java.io.IOException("Cannot write ${file.name}")
    }
  }

  private fun safe(name: String): String = URLEncoder.encode(name, "UTF-8")

  // --- Images -----------------------------------------------------------------------------------------------------

  /** An https address or a data: address (PNG, WebP, JPEG or SVG) as a square bitmap of [SIZE]. */
  private fun decodeImage(address: String): Bitmap? {
    val bytes: ByteArray
    val isSvg: Boolean
    if (address.startsWith("data:")) {
      val header = address.substringBefore(',')
      val payload = address.substringAfter(',', "")
      isSvg = header.startsWith("data:image/svg+xml")
      bytes = if (header.endsWith(";base64")) Base64.decode(payload, Base64.DEFAULT) else Uri.decode(payload).toByteArray()
    } else if (address.startsWith("https://")) {
      bytes = download(address) ?: return null
      val start = String(bytes, 0, minOf(bytes.size, 256)).trimStart()
      isSvg = start.startsWith("<svg") || start.startsWith("<?xml")
    } else {
      return null
    }
    return if (isSvg) renderSvg(String(bytes)) else BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.let(::square)
  }

  private fun download(address: String): ByteArray? {
    val connection = URL(address).openConnection() as HttpURLConnection
    return try {
      connection.connectTimeout = 10_000
      connection.readTimeout = 15_000
      connection.instanceFollowRedirects = true
      if (connection.responseCode != 200) {
        Log.w(TAG, "Icon download failed with ${connection.responseCode}: $address")
        return null
      }
      connection.inputStream.use { input ->
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(16 * 1024)
        while (true) {
          val read = input.read(buffer)
          if (read < 0) break
          out.write(buffer, 0, read)
          if (out.size() > MAX_DOWNLOAD) {
            Log.w(TAG, "Icon larger than $MAX_DOWNLOAD bytes: $address")
            return null
          }
        }
        out.toByteArray()
      }
    } finally {
      connection.disconnect()
    }
  }

  private fun renderSvg(text: String): Bitmap {
    val svg = SVG.getFromString(text)
    // Scale the drawing to the icon size. Without a viewBox, the width and height give the drawing size.
    if (svg.documentViewBox == null && svg.documentWidth > 0 && svg.documentHeight > 0) {
      svg.setDocumentViewBox(0f, 0f, svg.documentWidth, svg.documentHeight)
    }
    svg.setDocumentWidth("100%")
    svg.setDocumentHeight("100%")
    val bitmap = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888)
    Canvas(bitmap).drawPicture(svg.renderToPicture(SIZE, SIZE))
    return bitmap
  }

  private fun square(source: Bitmap): Bitmap = toBitmap(BitmapDrawable(Resources.getSystem(), source))

  private fun toBitmap(drawable: Drawable): Bitmap {
    val bitmap = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888)
    drawable.setBounds(0, 0, SIZE, SIZE)
    drawable.draw(Canvas(bitmap))
    return bitmap
  }

  /** The app's own icon at [scale], cut by [mask] with [maskMode], over [background] and under [overlay]. */
  private fun composite(
    own: Drawable,
    background: Bitmap?,
    mask: Bitmap?,
    maskMode: PorterDuff.Mode,
    overlay: Bitmap?,
    scale: Float,
  ): Bitmap {
    val bitmap = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val inner = (SIZE * scale).toInt()
    val offset = (SIZE - inner) / 2
    own.setBounds(offset, offset, offset + inner, offset + inner)
    own.draw(canvas)
    val full = Rect(0, 0, SIZE, SIZE)
    if (mask != null) {
      canvas.drawBitmap(mask, null, full, Paint(Paint.FILTER_BITMAP_FLAG).apply { xfermode = PorterDuffXfermode(maskMode) })
    }
    if (background != null) {
      canvas.drawBitmap(
        background,
        null,
        full,
        Paint(Paint.FILTER_BITMAP_FLAG).apply { xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_OVER) },
      )
    }
    if (overlay != null) {
      canvas.drawBitmap(overlay, null, full, Paint(Paint.FILTER_BITMAP_FLAG))
    }
    return bitmap
  }
}
