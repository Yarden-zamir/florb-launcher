package com.yardenzamir.florb

import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/** Draws the [Figure] of an app in the look of an icon pack (`fallback.generate`, README "Icon packs"). No Android types: JVM tests. */
fun interface IconStyle {
  /** The icon as ARGB, [SIDE] × [SIDE] pixels. */
  fun draw(figure: Figure): IntArray

  companion object {
    const val SIDE = 192
  }
}

/** A style that is a whole icon pack of its own, drawn by the phone for every app (README "Packs that the phone draws"). */
interface PackStyle : IconStyle {
  /** An app's own [picture] ([IconStyle.SIDE] pixels wide) in the frame of the style, for an icon without a clear figure. */
  fun frame(picture: IntArray): IntArray
}

/** The packs that Florb draws itself. [id] is `florb:drawn:<name>`: no stored pack can have a colon in its name. */
enum class DrawnPack(val id: String, val label: String, val style: PackStyle) {
  STICKER("florb:drawn:sticker", "Sticker", StickerStyle),
  NEON_LINE("florb:drawn:neon-line", "Neon line", NeonLineStyle),
}

/** The colours (RGB) of a tile and of the drawing on it. */
class TileColours(val tile: Int, val ink: Int)

/** "Neo minimal": a flat tile with a thick outline and a hard shadow, with the numbers of `tile_svg` in packs/neo-minimal/make.py. */
class NeoStyle(private val palette: Map<Hue, TileColours>) : IconStyle {
  override fun draw(figure: Figure): IntArray {
    val colours = palette.getValue(Hue.of(figure.colour))
    val glyph = bolder(Placed(figure, CENTRE, GLYPH).shape, LINE)
    return IntArray(glyph.size) { at ->
      val x = at % IconStyle.SIDE + .5f
      val y = at / IconStyle.SIDE + .5f
      val black = max(box(x, y, 22f, 178f, 16f), box(x, y, 10f, 174f, 20f))
      val rgb = blend(blend(0, colours.tile, box(x, y, 18f, 166f, 12f)), colours.ink, glyph[at])
      ((black * 255 + .5f).toInt() shl 24) or rgb
    }
  }

  private companion object {
    /** The centre of the tile, the box of the figure, and the thinnest line in it. */
    const val CENTRE = 92f
    const val GLYPH = 104f
    const val LINE = 8f
  }
}

/** The palette of make.py. */
private val COLOURS =
  mapOf(
    Hue.RED to 0xFF5277, Hue.ORANGE to 0xFFB347, Hue.YELLOW to 0xFFE14D, Hue.GREEN to 0x7CFF8A, Hue.BLUE to 0x00B3FF,
    Hue.PURPLE to 0x6C5CE7, Hue.PINK to 0xFF9EB0, Hue.WHITE to 0xFFFFFF, Hue.BLACK to 0x000000,
  )

/** "Sticker": the figure in its colour, cut out with a white rim and a soft shadow. It stays inside a circle, so no icon shape cuts it. */
object StickerStyle : PackStyle {
  private const val CENTRE = 94f
  private const val BOX = 140f
  private const val REACH = 78f
  private const val RIM = 7f
  /** Darker than the palette where it is too light for letters on the white rim. */
  private val DEEP = mapOf(Hue.ORANGE to 0xFF8A1F, Hue.YELLOW to 0xFFC400, Hue.GREEN to 0x22C55E, Hue.PINK to 0xFF6F91, Hue.WHITE to 0x000000)

  override fun draw(figure: Figure): IntArray {
    val hue = Hue.of(figure.colour)
    val colour = DEEP[hue] ?: COLOURS.getValue(hue)
    return sticker(Placed(figure, CENTRE, BOX, REACH).shape) { colour }
  }

  override fun frame(picture: IntArray): IntArray {
    val placed = Placed(cutOut(picture), CENTRE, BOX, REACH)
    return sticker(placed.shape, placed.colours(picture))
  }

  private fun sticker(shape: FloatArray, colour: (Int) -> Int): IntArray {
    val away = outside(shape)
    return IntArray(shape.size) { at ->
      val rim = (RIM + .5f - away[at]).coerceIn(0f, 1f)
      // The shadow lies 2 pixels to the right and 3 down, and fades over 6 pixels: it marks the rim on a white wallpaper.
      val from = at - 2 - 3 * IconStyle.SIDE
      val shadow = if (from < 0) 0f else .45f * ((RIM + 4 - away[from]) / 6).coerceIn(0f, 1f)
      val alpha = rim + shadow * (1 - rim)
      val light = if (alpha == 0f) 0f else rim / alpha
      ((alpha * 255 + .5f).toInt() shl 24) or blend(blend(0, 0xFFFFFF, light), colour(at), shape[at])
    }
  }
}

/** "Neon line": the outline of the figure as a glowing line on a dark tile. The tile fills the icon, so each icon shape cuts it like any other. */
object NeonLineStyle : PackStyle {
  private const val CENTRE = 96f
  private const val BOX = 112f
  private const val REACH = 68f
  private const val TILE = 0x14161F
  /** Half the width of the line, and how far its light reaches. */
  private const val HALF = 2.5f
  private const val GLOW = 14f
  /** A figure of thinner lines than this is a line drawing already. */
  private const val THIN = 11f

  override fun draw(figure: Figure): IntArray {
    val shape = Placed(figure, CENTRE, BOX, REACH).shape
    if (lineWidth(shape) < THIN) return tile(outside(bolder(shape, 2 * HALF)).also { for (at in it.indices) it[at] -= .5f }, lineColour(figure.colour))
    val inner = outside(FloatArray(shape.size) { 1 - shape[it] })
    val outer = outside(shape)
    return tile(FloatArray(shape.size) { max(outer[it], inner[it]) - HALF }, lineColour(figure.colour))
  }

  override fun frame(picture: IntArray): IntArray {
    val placed = Placed(cutOut(picture), CENTRE, BOX - 20, REACH - 10)
    val outer = outside(placed.shape)
    val colours = placed.colours(picture)
    val line = tile(FloatArray(outer.size) { abs(outer[it] - 8) - HALF }, lineColour(IconAnalysis.mean(picture, BooleanArray(picture.size) { picture[it] ushr 24 > 127 })))
    return IntArray(line.size) { OPAQUE or blend(line[it], colours(it), placed.shape[it]) }
  }

  /** The colour of a lit tube: black has no light, and purple needs more of it on the dark tile. */
  private fun lineColour(rgb: Int) =
    when (val hue = Hue.of(rgb)) {
      Hue.BLACK -> COLOURS.getValue(Hue.WHITE)
      Hue.PURPLE -> 0x9A8CFF
      else -> COLOURS.getValue(hue)
    }

  /** The dark tile with light where [away], the distance to the line, is small. */
  private fun tile(away: FloatArray, colour: Int) =
    IntArray(away.size) {
      val glow = 1 - (away[it] / GLOW).coerceIn(0f, 1f)
      OPAQUE or blend(blend(TILE, colour, .35f * glow * glow), colour, (.5f - away[it]).coerceIn(0f, 1f))
    }
}

private const val OPAQUE = 0xFF shl 24

/** How much of the pixel at ([x], [y]) a rounded square from [low] to [high] covers. */
private fun box(x: Float, y: Float, low: Float, high: Float, radius: Float): Float {
  val middle = (low + high) / 2
  val half = (high - low) / 2 - radius
  val dx = max(abs(x - middle) - half, 0f)
  val dy = max(abs(y - middle) - half, 0f)
  return (radius - sqrt(dx * dx + dy * dy) + .5f).coerceIn(0f, 1f)
}

private fun blend(under: Int, over: Int, part: Float): Int {
  var out = 0
  for (shift in intArrayOf(16, 8, 0)) {
    val from = under shr shift and 255
    out = out or ((from + ((over shr shift and 255) - from) * part + .5f).toInt() shl shift)
  }
  return out
}

/**
 * A figure without its margin, in an icon: its middle at [centre], its longer side [box] pixels or less, and no part
 * farther than [reach] from the middle.
 */
private class Placed(figure: Figure, private val centre: Float, box: Float, reach: Float = Float.MAX_VALUE) {
  private val side = figure.side
  private val middleX: Float
  private val middleY: Float
  private val scale: Float
  /** How much of each pixel the figure covers. */
  val shape: FloatArray

  init {
    val from = figure.coverage
    val (left, top, right, bottom) = boxOf(side) { from[it] > .5f }
    middleX = (left + right) / 2f
    middleY = (top + bottom) / 2f
    var far = 1f
    for (at in from.indices) if (from[at] > .5f) {
      val dx = at % side + .5f - middleX
      val dy = at / side + .5f - middleY
      far = max(far, dx * dx + dy * dy)
    }
    scale = min(box / max(right - left, bottom - top), reach / sqrt(far))
    // A larger picture has softer edges: this makes them one pixel wide again.
    val sharp = max(1f, scale * 1.6f)
    shape = FloatArray(IconStyle.SIDE * IconStyle.SIDE) { at -> ((sample(at) { from[it] } - .5f) * sharp + .5f).coerceIn(0f, 1f) }
  }

  /** The colours of [picture], which the figure comes from, at each pixel of the icon. Transparent pixels have no colour to add. */
  fun colours(picture: IntArray): (Int) -> Int = { at ->
    val solid = sample(at) { (picture[it] ushr 24).toFloat() }.coerceAtLeast(1f)
    var rgb = 0
    for (shift in intArrayOf(16, 8, 0)) {
      val sum = sample(at) { (picture[it] shr shift and 255) * (picture[it] ushr 24).toFloat() }
      rgb = rgb or ((sum / solid + .5f).toInt().coerceAtMost(255) shl shift)
    }
    rgb
  }

  /** The [value] of the source under the pixel [at] of the icon, between its four nearest pixels; 0 outside. */
  private inline fun sample(at: Int, value: (Int) -> Float): Float {
    val x = (at % IconStyle.SIDE + .5f - centre) / scale + middleX - .5f
    val y = (at / IconStyle.SIDE + .5f - centre) / scale + middleY - .5f
    val column = floor(x).toInt()
    val row = floor(y).toInt()
    var sum = 0f
    for (corner in 0..3) {
      val cx = column + corner % 2
      val cy = row + corner / 2
      if (cx in 0 until side && cy in 0 until side) sum += value(cy * side + cx) * (1 - abs(x - cx)) * (1 - abs(y - cy))
    }
    return sum
  }
}

/** The shape of a whole picture, with round corners. */
private fun cutOut(picture: IntArray): Figure {
  val (left, top, right, bottom) = boxOf(IconStyle.SIDE) { picture[it] ushr 24 > 127 }
  val radius = .22f * min(right - left, bottom - top)
  val coverage =
    FloatArray(picture.size) {
      val x = it % IconStyle.SIDE + .5f
      val y = it / IconStyle.SIDE + .5f
      val dx = max(max(left + radius - x, x - right + radius), 0f)
      val dy = max(max(top + radius - y, y - bottom + radius), 0f)
      (picture[it] ushr 24) / 255f * (radius - sqrt(dx * dx + dy * dy) + .5f).coerceIn(0f, 1f)
    }
  return Figure(IconStyle.SIDE, coverage, 0, 0f)
}

/** The distance of each pixel to [shape], from its edge within the pixels that it covers in part. */
private fun outside(shape: FloatArray) = spread(IconStyle.SIDE, FloatArray(shape.size) { if (shape[it] > 0) .5f - shape[it] else 1e6f }.also { for (at in it.indices) it[at] = max(it[at], 0f) })

/** About how wide the lines of a figure are: its area for the length of its outline. */
private fun lineWidth(glyph: FloatArray): Float {
  val side = IconStyle.SIDE
  var ink = 0
  var outline = 0
  // The figure never reaches the edge of the icon.
  for (at in glyph.indices) if (glyph[at] > .5f) {
    ink++
    for (next in intArrayOf(at - 1, at + 1, at - side, at + side)) if (glyph[next] <= .5f) outline++
  }
  // An outline along pixels is 4/π times as long as the real one.
  return 2 * ink / (outline * .785f).coerceAtLeast(1f)
}

/** Lines thinner than [line] grow, by about a pixel at most, so that small letters keep their holes. */
private fun bolder(glyph: FloatArray, line: Float): FloatArray {
  val grow = ((line - lineWidth(glyph)) / 2).coerceIn(0f, .6f)
  if (grow == 0f) return glyph
  val away = distances(IconStyle.SIDE) { glyph[it] > .5f }
  return FloatArray(glyph.size) { max(glyph[it], (grow + 1 - away[it]).coerceIn(0f, 1f)) }
}
