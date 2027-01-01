package com.yardenzamir.florb

import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.sqrt

/** Draws the [Figure] of an app in the look of an icon pack (`fallback.generate`, README "Icon packs"). No Android types: JVM tests. */
fun interface IconStyle {
  /** The icon as ARGB, [SIDE] × [SIDE] pixels. */
  fun draw(figure: Figure): IntArray

  companion object {
    const val SIDE = 192
  }
}

/** The colours (RGB) of a tile and of the drawing on it. */
class TileColours(val tile: Int, val ink: Int)

/** "Neo minimal": a flat tile with a thick outline and a hard shadow, with the numbers of `tile_svg` in packs/neo-minimal/make.py. */
class NeoStyle(private val palette: Map<Hue, TileColours>) : IconStyle {
  override fun draw(figure: Figure): IntArray {
    val colours = palette.getValue(Hue.of(figure.colour))
    val glyph = bolder(fitted(figure, GLYPH), LINE)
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

    /** How much of the pixel at ([x], [y]) a rounded square from [low] to [high] covers. */
    fun box(x: Float, y: Float, low: Float, high: Float, radius: Float): Float {
      val middle = (low + high) / 2
      val half = (high - low) / 2 - radius
      val dx = max(abs(x - middle) - half, 0f)
      val dy = max(abs(y - middle) - half, 0f)
      return (radius - sqrt(dx * dx + dy * dy) + .5f).coerceIn(0f, 1f)
    }

    fun blend(under: Int, over: Int, part: Float): Int {
      var out = 0
      for (shift in intArrayOf(16, 8, 0)) {
        val from = under shr shift and 255
        out = out or ((from + ((over shr shift and 255) - from) * part + .5f).toInt() shl shift)
      }
      return out
    }

    /** The figure without its margin around [CENTRE], with [box] pixels for its longer side. */
    fun fitted(figure: Figure, box: Float): FloatArray {
      val side = figure.side
      val from = figure.coverage
      val (left, top, right, bottom) = boxOf(side) { from[it] > .5f }
      val scale = box / max(right - left, bottom - top)
      // A larger picture has softer edges: this makes them one pixel wide again.
      val sharp = max(1f, scale * 1.6f)
      fun value(x: Int, y: Int) = if (x in 0 until side && y in 0 until side) from[y * side + x] else 0f
      return FloatArray(IconStyle.SIDE * IconStyle.SIDE) { at ->
        val x = (at % IconStyle.SIDE + .5f - CENTRE) / scale + (left + right) / 2f - .5f
        val y = (at / IconStyle.SIDE + .5f - CENTRE) / scale + (top + bottom) / 2f - .5f
        val column = floor(x).toInt()
        val row = floor(y).toInt()
        val dx = x - column
        val dy = y - row
        val upper = value(column, row) * (1 - dx) + value(column + 1, row) * dx
        val lower = value(column, row + 1) * (1 - dx) + value(column + 1, row + 1) * dx
        ((upper * (1 - dy) + lower * dy - .5f) * sharp + .5f).coerceIn(0f, 1f)
      }
    }

    /** Lines thinner than [line] grow, by about a pixel at most, so that small letters keep their holes. */
    fun bolder(glyph: FloatArray, line: Float): FloatArray {
      val side = IconStyle.SIDE
      var ink = 0
      var outline = 0
      // The figure never reaches the edge of the icon.
      for (at in glyph.indices) if (glyph[at] > .5f) {
        ink++
        for (next in intArrayOf(at - 1, at + 1, at - side, at + side)) if (glyph[next] <= .5f) outline++
      }
      // An outline along pixels is 4/π times as long as the real one.
      val width = 2 * ink / (outline * .785f).coerceAtLeast(1f)
      val grow = ((line - width) / 2).coerceIn(0f, .6f)
      if (grow == 0f) return glyph
      val away = distances(side) { glyph[it] > .5f }
      return FloatArray(glyph.size) { max(glyph[it], (grow + 1 - away[it]).coerceIn(0f, 1f)) }
    }
  }
}
