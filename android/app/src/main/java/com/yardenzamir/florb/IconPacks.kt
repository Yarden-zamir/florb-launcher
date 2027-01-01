package com.yardenzamir.florb

import android.content.Context
import android.content.Intent
import android.content.pm.LauncherActivityInfo
import android.content.pm.PackageManager
import android.content.res.Resources
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.graphics.drawable.AdaptiveIconDrawable
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.graphics.drawable.LayerDrawable
import android.graphics.drawable.RotateDrawable
import android.os.Build
import android.net.Uri
import android.util.Base64
import android.util.Log
import com.caverock.androidsvg.SVG
import com.yardenzamir.florb.apps.AppKey
import com.yardenzamir.florb.apps.AppPlatform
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
  /** The part of the icon that a monochrome layer must cover, else the own icon shows ([drawsSomething]). */
  private const val MIN_COVERAGE = 0.005
  /** The drawing rule of fallback files. Change it when the rule changes, so old files are drawn again. */
  private const val FALLBACK_RENDER = "r3"
  /** The side of the pictures that [IconAnalysis] reads. */
  private const val ANALYSIS_SIZE = 128
  /** An adaptive icon layer has 108 units, and the icon shows the middle 72. */
  private const val LAYER_BLEED = 1.5f
  /** The same for [DrawnPack]s: a number, as the time of a revision. */
  private const val DRAWN_RENDER = 1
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

    /** Part of the file name of [render]: changes when the icon changes within one revision. */
    fun iconVersion(name: String): String = ""

    /** The app's own icon of [packageName] in the pack's style, or null when the pack has no fallback. */
    fun fallback(own: Drawable, packageName: String): Bitmap?

    /**
     * The live icon of an app (`LiveIcon` of web/launcher/src/protocol.ts, README R36) with `file://` addresses, or
     * null. [dir] is the cache folder of this pack revision.
     */
    fun live(activity: LauncherActivityInfo, dir: File): JSONObject?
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

    private val style by lazy { generatedStyle(fallback?.optJSONObject("generate")) }

    override fun names(): List<String> = icons.keys().asSequence().toList() + extras.keys().asSequence().toList()

    override fun iconFor(activity: LauncherActivityInfo): String? =
      activity.componentName.packageName.takeIf { icons.has(it) }

    override fun render(name: String): Bitmap? {
      val address = icons.optString(name).ifEmpty { extras.optString(name) }
      return if (address.isEmpty()) null else decodeImage(address)
    }

    private val live = json.optJSONObject("live") ?: JSONObject()

    override fun fallback(own: Drawable, packageName: String): Bitmap? {
      val spec = fallback ?: return null
      style?.let { style -> figureOf(own)?.let { return iconBitmap(style.draw(it)) } }
      val (background, mask, overlay) = fallbackLayers ?: return null
      val scale = spec.optDouble("scale", 1.0).toFloat()
      val tint = if (spec.isNull("monochrome")) null else spec.optString("monochrome").takeIf { it.isNotEmpty() }
      val glyph =
        tint?.let { monochromeLayer(own, android.graphics.Color.parseColor(it)) }?.takeIf { layer ->
          // Some apps have a monochrome layer that draws nothing: their tile then showed as an empty box.
          drawsSomething(layer, bleed = 1.5f, scale).also { draws ->
            if (!draws) Diagnostics.record(Diagnostics.Tag.ICONS, "$packageName: the monochrome layer draws nothing, the own icon shows")
          }
        }
      // The monochrome layer is an adaptive icon layer: 108 units with the glyph in the middle 72, so it draws 1.5 times larger.
      return if (glyph != null) composite(glyph, background, mask, PorterDuff.Mode.DST_IN, overlay, scale, bleed = 1.5f)
      else composite(own, background, mask, PorterDuff.Mode.DST_IN, overlay, scale)
    }

    override fun live(activity: LauncherActivityInfo, dir: File): JSONObject? =
      live.optString(activity.componentName.packageName).takeIf { it.isNotEmpty() }?.let { JSONObject().put("kind", "svg").put("template", it) }

    private fun JSONObject.image(key: String): Bitmap? =
      if (isNull(key)) null else optString(key).takeIf { it.isNotEmpty() }?.let(::decodeImage)
  }

  /** A pack that the phone draws for every app from the app's own icon ([DrawnPack]). The names of its icons are the keys of the apps. */
  private class OwnPack(private val context: Context, private val pack: DrawnPack) : Pack {
    override val revision = "florb-${safe(pack.id.removePrefix("florb:"))}-$DRAWN_RENDER"

    private fun apps() = AppPlatform.get(context).ownScreens()

    override fun names(): List<String> = apps().map { it.first }

    /** Every app goes through [fallback]: its file follows the version of the app. */
    override fun iconFor(activity: LauncherActivityInfo): String? = null

    override fun render(name: String): Bitmap? = apps().find { it.first == name }?.let { fallback(it.second.getIcon(0), name) }

    override fun iconVersion(name: String): String = "-" + context.packageManager.getPackageInfo(AppKey.parse(name).packageName, 0).lastUpdateTime

    override fun fallback(own: Drawable, packageName: String): Bitmap =
      iconBitmap(figureOf(own)?.let(pack.style::draw) ?: pack.style.frame(toBitmap(own).let { bitmap -> IntArray(SIZE * SIZE).also { bitmap.getPixels(it, 0, SIZE, 0, 0, SIZE, SIZE) } }))

    override fun live(activity: LauncherActivityInfo, dir: File): JSONObject? = null
  }

  private fun iconBitmap(pixels: IntArray) = Bitmap.createBitmap(pixels, IconStyle.SIDE, IconStyle.SIDE, Bitmap.Config.ARGB_8888)

  private class AndroidPack(private val packageName: String, private val res: Resources, updated: Long) : Pack {
    override val revision = "android-${safe(packageName)}-$updated"
    private val byComponent = HashMap<String, String>()
    private val byPackage = HashMap<String, String>()
    private val drawables = LinkedHashSet<String>()
    private var back: String? = null
    private var mask: String? = null
    private var upon: String? = null
    private var scale = 1f
    /** Nova `<calendar component prefix>`: the drawables `<prefix>1` to `<prefix>31`, by component and by package. */
    private val calendarByComponent = HashMap<String, String>()
    private val calendarByPackage = HashMap<String, String>()
    /** Nova `<dynamic-clock>`, by drawable name. */
    private val clocks = HashMap<String, Clock>()

    private data class Clock(val hourLayer: Int, val minuteLayer: Int, val secondLayer: Int, val defaultHour: Int, val defaultMinute: Int)

    init {
      read("appfilter") { parser ->
        when (parser.name) {
          "calendar" -> {
            val parsed = parser.getAttributeValue(null, "component")?.let(::parseComponent)
            val prefix = parser.getAttributeValue(null, "prefix")
            if (parsed != null && !prefix.isNullOrEmpty()) {
              calendarByComponent.putIfAbsent("${parsed.first}/${parsed.second}", prefix)
              calendarByPackage.putIfAbsent(parsed.first, prefix)
            }
          }
          "dynamic-clock" -> {
            val drawable = parser.getAttributeValue(null, "drawable")
            fun number(name: String, default: Int) = parser.getAttributeValue(null, name)?.toIntOrNull() ?: default
            if (!drawable.isNullOrEmpty()) {
              clocks[drawable] =
                Clock(number("hourLayerIndex", -1), number("minuteLayerIndex", -1), number("secondLayerIndex", -1), number("defaultHour", 0), number("defaultMinute", 0))
            }
          }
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

    override fun fallback(own: Drawable, packageName: String): Bitmap? {
      val (backBitmap, maskBitmap, uponBitmap) = layers
      if (backBitmap == null && maskBitmap == null && uponBitmap == null) {
        return null
      }
      // ADW convention: opaque parts of the mask cut the icon away.
      return composite(own, backBitmap, maskBitmap, PorterDuff.Mode.DST_OUT, uponBitmap, scale)
    }

    private fun drawableId(name: String): Int = res.getIdentifier(name, "drawable", packageName)

    override fun live(activity: LauncherActivityInfo, dir: File): JSONObject? {
      val component = activity.componentName
      val prefix = calendarByComponent["${component.packageName}/${component.className}"] ?: calendarByPackage[component.packageName]
      if (prefix != null) {
        val days = (1..31).map { day -> iconFile(dir, this, "$prefix$day") ?: return null }
        return JSONObject().put("kind", "calendar").put("days", JSONArray(days))
      }
      val name = iconFor(activity) ?: return null
      val clock = clocks[name] ?: return null
      return renderClock(name, clock, dir)
    }

    /**
     * A dynamic clock as a face and upright hands (README R36): the face is the layer list without its hand layers,
     * each hand is the list with only that layer, at level 0. The page turns the hands. The layer list is the drawable,
     * or the foreground of an adaptive icon (Launcher3's form; the Delta pack uses it). Null when the drawable has no
     * layer list of `RotateDrawable` hands that turn around their centre: then the static icon shows.
     */
    private fun renderClock(name: String, clock: Clock, dir: File): JSONObject? {
      val id = drawableId(name)
      fun icon(): Drawable = res.getDrawable(id, null).mutate()
      fun handList(icon: Drawable): LayerDrawable? =
        icon as? LayerDrawable
          ?: (icon as? AdaptiveIconDrawable)?.foreground as? LayerDrawable
      val probe = handList(icon()) ?: return null
      val hands = listOf(clock.hourLayer, clock.minuteLayer, clock.secondLayer).filter { it in 0 until probe.numberOfLayers }
      fun rotation(index: Int): RotateDrawable? =
        (probe.getDrawable(index) as? RotateDrawable)?.takeIf { it.isPivotXRelative && it.isPivotYRelative && it.pivotX == 0.5f && it.pivotY == 0.5f }
      val hourRotation = clock.hourLayer.takeIf { it in hands }?.let { rotation(it) ?: return null }
      val minuteRotation = clock.minuteLayer.takeIf { it in hands }?.let { rotation(it) ?: return null }
      fun render(file: String, visible: Int?): String? {
        val target = File(dir, "clock-$file-${safe(name)}.png")
        if (!target.isFile) {
          val drawable = icon()
          val list = handList(drawable) ?: return null
          for (index in 0 until list.numberOfLayers) {
            val layer = list.getDrawable(index)
            if (visible == null) { if (index in hands) layer.alpha = 0 } else if (index != visible) layer.alpha = 0 else layer.level = 0
          }
          // An adaptive icon paints black under its layers, so a hand draws only the layer list, at the size of an adaptive layer.
          val bitmap = if (visible != null && drawable !== list) composite(list, null, null, PorterDuff.Mode.DST_IN, null, scale = 1f, bleed = 1.5f) else toBitmap(drawable)
          if (!writePng(target, bitmap)) return null
        }
        return Uri.fromFile(target).toString()
      }
      fun hand(index: Int, rotate: RotateDrawable?): Any {
        if (rotate == null) return JSONObject.NULL
        val image = render("hand$index", index) ?: return JSONObject.NULL
        // Drawn at level 0, so the page turns it by the part of the turn above `fromDegrees`.
        return JSONObject().put("image", image).put("from", 0).put("to", (rotate.toDegrees - rotate.fromDegrees).toDouble())
      }
      return JSONObject()
        .put("kind", "clock")
        .put("face", render("face", null) ?: return null)
        .put("hour", hand(clock.hourLayer, hourRotation))
        .put("minute", hand(clock.minuteLayer, minuteRotation))
        .put("defaultHour", clock.defaultHour)
        .put("defaultMinute", clock.defaultMinute)
    }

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
    DrawnPack.entries.find { it.id == packId }?.let { return OwnPack(context, it) }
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
    DrawnPack.entries.forEach { result.put(JSONObject().put("id", it.id).put("name", it.label).put("version", "")) }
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

  /** One call at a time: at the start JavaScript asks a few times at once, and the later calls find the files of the first. */
  @Synchronized
  fun load(context: Context, packId: String): JSONObject {
    val pack = open(context, packId)
    val dir = cacheDir(context, pack)
    val icons = JSONObject()
    val fallback = JSONObject()
    val live = JSONObject()
    val pm = context.packageManager
    // Apps of other profiles keep their own icons, with Android's badge.
    AppPlatform.get(context).ownScreens().forEach { (key, activity) ->
      try {
        pack.live(activity, dir)?.let { live.put(key, it) }
      } catch (error: Exception) {
        Log.w(TAG, "Cannot draw the live icon of $key", error)
      }
      val name = pack.iconFor(activity)
      val uri = name?.let { iconFile(dir, pack, it) }
      if (uri != null) {
        icons.put(key, uri)
        return@forEach
      }
      // The app's own icon changes with app updates.
      val updated =
        try {
          pm.getPackageInfo(activity.componentName.packageName, 0).lastUpdateTime
        } catch (_: PackageManager.NameNotFoundException) {
          return@forEach
        }
      // FALLBACK_RENDER in the name: a file of an older drawing rule is drawn again.
      val file = File(dir, "fallback-$FALLBACK_RENDER-${safe(key)}-$updated.png")
      val rendered =
        file.isFile ||
          (try {
            pack.fallback(activity.getIcon(0), key)?.let { writePng(file, it) } ?: false
          } catch (error: Exception) {
            Log.w(TAG, "Cannot draw the fallback icon of $key", error)
            false
          })
      if (rendered) {
        fallback.put(key, Uri.fromFile(file).toString())
      }
    }
    return JSONObject().put("icons", icons).put("fallback", fallback).put("live", live)
  }

  fun names(context: Context, packId: String): JSONArray = JSONArray(open(context, packId).names())

  fun render(context: Context, packId: String, name: String): String {
    val pack = open(context, packId)
    return iconFile(cacheDir(context, pack), pack, name) ?: ""
  }

  // --- Files ------------------------------------------------------------------------------------------------------

  /**
   * The cache folder of this pack revision. Keeps the folder of the revision before it, whose files the launcher pages
   * show until JavaScript sends the new app list, and removes older ones. Without that, a page that drew an icon of
   * the old revision in that time got no file.
   */
  private fun cacheDir(context: Context, pack: Pack): File {
    val root = cacheRoot(context)
    val dir = File(root, pack.revision)
    if (!dir.isDirectory) {
      val older = root.listFiles { file -> file.isDirectory && packOf(file.name) == packOf(pack.revision) }?.toList().orEmpty()
      staleRevisions(older.map { it.name }).forEach { File(root, it).deleteRecursively() }
      dir.mkdirs()
    }
    return dir
  }

  /** The revision folders to remove before a new revision of the same pack: all but the newest ([revisionTime]). */
  fun staleRevisions(names: List<String>): List<String> = names.sortedByDescending(::revisionTime).drop(1)

  /** The time at the end of a revision folder name, or 0 for a name without one. */
  private fun revisionTime(revision: String): Long = revision.substringAfterLast('-').toLongOrNull() ?: 0L

  /** `florb-<id>` or `android-<package>` of a revision folder name: the revision ends with `-<time>`. */
  private fun packOf(revision: String): String = revision.substringBeforeLast('-')

  /** The file address of a pack icon, rendered on first use. Null when it does not render. */
  private fun iconFile(dir: File, pack: Pack, name: String): String? {
    return try {
      val file = File(dir, "icon-${URLEncoder.encode(name, "UTF-8")}${pack.iconVersion(name)}.png")
      if (file.isFile) {
        return Uri.fromFile(file).toString()
      }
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

  /**
   * True when [layer], drawn at [scale] times [bleed] of the icon, covers at least [MIN_COVERAGE] of the icon with
   * pixels that are more than a quarter opaque.
   */
  private fun drawsSomething(layer: Drawable, bleed: Float, scale: Float): Boolean {
    val bitmap = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888)
    val inner = (SIZE * scale * bleed).toInt()
    val offset = (SIZE - inner) / 2
    layer.setBounds(offset, offset, offset + inner, offset + inner)
    layer.draw(Canvas(bitmap))
    val pixels = IntArray(SIZE * SIZE)
    bitmap.getPixels(pixels, 0, SIZE, 0, 0, SIZE, SIZE)
    bitmap.recycle()
    return pixels.count { (it ushr 24) > 0x40 } >= SIZE * SIZE * MIN_COVERAGE
  }

  /** The style of `fallback.generate`, or null when the pack has none or one that only a newer Florb knows. */
  private fun generatedStyle(spec: JSONObject?): IconStyle? {
    if (spec?.optString("style") != "neo") return null
    val palette = spec.getJSONObject("palette")
    fun rgb(text: String) = android.graphics.Color.parseColor(text) and 0xffffff
    return NeoStyle(Hue.entries.associateWith { hue -> palette.getJSONArray(hue.name.lowercase()).let { TileColours(rgb(it.getString(0)), rgb(it.getString(1))) } })
  }

  /** The figure of an app's own icon, or null when it is not clear enough to draw again. */
  internal fun figureOf(own: Drawable): Figure? {
    val adaptive = own as? AdaptiveIconDrawable
    val monochrome = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) adaptive?.monochrome?.mutate()?.apply { setTint(android.graphics.Color.BLACK) } else null
    val layers = listOfNotNull(adaptive?.background, adaptive?.foreground)
    return IconAnalysis(ANALYSIS_SIZE).best(
      monochrome?.let { pixels(listOf(it), LAYER_BLEED) },
      adaptive?.foreground?.let { pixels(listOf(it), LAYER_BLEED) },
      adaptive?.background?.let { pixels(listOf(it), LAYER_BLEED) },
      // The layers without the icon shape of the phone, whose edge is no part of the picture.
      if (layers.isEmpty()) pixels(listOf(own), 1f) else pixels(layers, LAYER_BLEED),
    )
  }

  /** [layers] over each other, [bleed] times larger than the picture, as the input of [IconAnalysis]. */
  private fun pixels(layers: List<Drawable>, bleed: Float): IntArray {
    val bitmap = Bitmap.createBitmap(ANALYSIS_SIZE, ANALYSIS_SIZE, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val margin = ((bleed - 1) / 2 * ANALYSIS_SIZE).toInt()
    for (layer in layers) {
      val bounds = layer.copyBounds()
      layer.setBounds(-margin, -margin, ANALYSIS_SIZE + margin, ANALYSIS_SIZE + margin)
      layer.draw(canvas)
      layer.bounds = bounds
    }
    return IntArray(ANALYSIS_SIZE * ANALYSIS_SIZE).also {
      bitmap.getPixels(it, 0, ANALYSIS_SIZE, 0, 0, ANALYSIS_SIZE, ANALYSIS_SIZE)
      bitmap.recycle()
    }
  }

  /** The monochrome layer of an adaptive icon (Android 13 and later) in [colour], or null when the app has none. */
  private fun monochromeLayer(own: Drawable, colour: Int): Drawable? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || own !is AdaptiveIconDrawable) return null
    return own.monochrome?.mutate()?.apply { setTint(colour) }
  }

  /** The app's own icon at [scale] ([bleed] times larger for an adaptive layer), cut by [mask] with [maskMode], over [background] and under [overlay]. */
  private fun composite(
    own: Drawable,
    background: Bitmap?,
    mask: Bitmap?,
    maskMode: PorterDuff.Mode,
    overlay: Bitmap?,
    scale: Float,
    bleed: Float = 1f,
  ): Bitmap {
    val bitmap = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val inner = (SIZE * scale * bleed).toInt()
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
