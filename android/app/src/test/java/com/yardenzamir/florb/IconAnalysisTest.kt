package com.yardenzamir.florb

import java.io.File
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.random.Random
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The figures that [IconAnalysis] finds in drawn icons, and the tile that [NeoStyle] makes of them. */
class IconAnalysisTest {
  private val analysis = IconAnalysis(SIDE)

  private fun picture(colour: (x: Int, y: Int) -> Int) = IntArray(SIDE * SIDE) { colour(it % SIDE, it / SIDE) }
  private fun solid(rgb: Long) = rgb.toInt()
  private fun ring(x: Int, y: Int) = hypot(x - 63.5f, y - 63.5f) in 16f..36f
  private fun Figure.at(x: Int, y: Int) = coverage[y * SIDE + x]

  private fun assertRing(figure: Figure?) {
    assertNotNull(figure)
    assertTrue("confidence ${figure!!.confidence}", figure.confidence > .9f)
    for (y in 0 until SIDE) for (x in 0 until SIDE) {
      val fromEdge = hypot(x - 63.5f, y - 63.5f).let { minOf(abs(it - 16), abs(it - 36)) }
      if (fromEdge > 1.5f) assertEquals("$x, $y", if (ring(x, y)) 1f else 0f, figure.at(x, y), .01f)
    }
  }

  @Test
  fun `a plain glyph on a plate is the figure, in the colour of the plate`() {
    val figure = analysis.flat(picture { x, y -> if (ring(x, y)) BLACK else solid(0xFF25D366) })
    assertRing(figure)
    assertEquals(Hue.GREEN, Hue.of(figure!!.colour))
  }

  @Test
  fun `on a white plate the figure gives the colour`() {
    val figure = analysis.flat(picture { x, y -> if (ring(x, y)) solid(0xFFE60023) else WHITE })
    assertRing(figure)
    assertEquals(Hue.RED, Hue.of(figure!!.colour))
  }

  @Test
  fun `colours that meet get a gap, and white inside a figure is a hole`() {
    val figure =
      analysis.flat(picture { x, y ->
        when {
          x !in 24 until 104 || y !in 24 until 104 || (x in 36 until 50 && y in 56 until 70) -> WHITE
          x < 64 -> solid(0xFF4285F4)
          else -> solid(0xFFEA4335)
        }
      })!!
    assertTrue("confidence ${figure.confidence}", figure.confidence > .9f)
    assertEquals("blue half", 1f, figure.at(30, 40), 0f)
    assertEquals("red half", 1f, figure.at(90, 40), 0f)
    assertEquals("gap", 0f, figure.at(64, 40), .3f)
    assertEquals("hole", 0f, figure.at(43, 63), 0f)
  }

  @Test
  fun `colours that flow into each other get no gap`() {
    val figure =
      analysis.flat(picture { x, y ->
        val part = ((x - 24) / 80f).coerceIn(0f, 1f)
        if (x in 24 until 104 && y in 24 until 104) BLACK or ((66 + 168 * part).toInt() shl 16) or (0x50 shl 8) or (244 - 190 * part).toInt() else WHITE
      })!!
    for (x in 28 until 100) assertEquals("$x", 1f, figure.at(x, 64), 0f)
  }

  @Test
  fun `a white glyph on a gradient is the figure`() {
    assertRing(analysis.flat(picture { x, y -> if (ring(x, y)) WHITE else BLACK or ((90 + y) shl 16) or (40 shl 8) or (255 - x / 2) }))
  }

  @Test
  fun `a slanted outline stays smooth`() {
    // Four samples per side and pixel, as a phone draws a vector.
    val figure =
      analysis.flat(picture { x, y ->
        val part = (0 until 16).count { val (dx, dy) = it % 4 / 4f + .125f to it / 4 / 4f + .125f; x + dx in 30f..98f && y + dy > 30 + (x + dx - 30) * .3f && y + dy < 100 } / 16f
        val level = (255 * (1 - part)).toInt()
        BLACK or (level shl 16) or (level shl 8) or level
      })!!
    for (x in 34 until 94) {
      val height = (20 until 80).sumOf { 1.0 - figure.at(x, it) }
      assertEquals("$x", 10.0 + (x + .5 - 30) * .3, height, .15)
    }
  }

  @Test
  fun `a part that the edge cuts is not the figure`() {
    val figure = analysis.flat(picture { x, y -> if (ring(x, y)) BLACK else if (x in 56 until 76 && y < 20) solid(0xFF0099CC) else solid(0xFFD9B27C) })
    assertRing(figure)
  }

  @Test
  fun `an illustration and a plate without a figure keep their own picture`() {
    val random = Random(1)
    val blocks = List(256) { BLACK or random.nextInt(0x1000000) }
    val illustration = picture { x, y -> blocks[y / 8 * 16 + x / 8] }
    assertNull(analysis.best(null, null, null, illustration))
    assertNull(analysis.best(null, null, null, picture { _, _ -> solid(0xFF0055FF) }))
    assertNull(analysis.best(null, null, null, IntArray(SIDE * SIDE)))
  }

  @Test
  fun `the monochrome layer gives the shape and the other layers the colour`() {
    val blue = picture { _, _ -> solid(0xFF0099FF) }
    val dots = picture { x, y -> if (x / 16 % 2 == 0 && y / 16 % 2 == 0) WHITE else 0 }
    val figure = analysis.best(picture { x, y -> if (ring(x, y)) BLACK else 0 }, dots, blue, blue)
    assertRing(figure)
    assertEquals(Hue.BLUE, Hue.of(figure!!.colour))
  }

  @Test
  fun `an empty or full monochrome layer gives way to the foreground layer`() {
    val foreground = picture { x, y -> if (ring(x, y)) WHITE else 0 }
    val background = picture { _, _ -> solid(0xFF6C5CE7) }
    val flat = picture { x, y -> if (ring(x, y)) WHITE else background[0] }
    for (layer in listOf(IntArray(SIDE * SIDE), picture { _, _ -> BLACK })) {
      val figure = analysis.best(layer, foreground, background, flat)
      assertRing(figure)
      assertEquals(Hue.PURPLE, Hue.of(figure!!.colour))
    }
  }

  @Test
  fun `the white body of a foreground layer is no hole`() {
    // A white camera with a blue lens.
    val foreground = picture { x, y -> if (ring(x, y)) solid(0xFF4285F4) else if (x in 14 until 114 && y in 24 until 104) solid(0xFFF5F5F5) else 0 }
    val figure = analysis.best(null, foreground, picture { _, _ -> solid(0xFF1A73E8) }, foreground)!!
    assertEquals("body", 1f, figure.at(20, 30), 0f)
    assertEquals("gap around the lens", 0f, figure.at(63, 27), .3f)
  }

  @Test
  fun `an empty foreground layer gives way to the flat picture`() {
    val background = picture { x, y -> if (ring(x, y)) WHITE else solid(0xFF0099FF) }
    assertRing(analysis.best(null, IntArray(SIDE * SIDE), background, background))
  }

  @Test
  fun `neo draws the figure on a tile of the palette, with the outline and the shadow of the pack`() {
    val icon = NeoStyle(PALETTE).draw(analysis.flat(picture { x, y -> if (ring(x, y)) WHITE else solid(0xFF5865F2) })!!)
    fun at(x: Int, y: Int) = icon[y * IconStyle.SIDE + x]
    assertEquals("outside", 0, at(2, 2))
    assertEquals("outline", BLACK, at(13, 92))
    assertEquals("shadow", BLACK, at(176, 100))
    assertEquals("tile", solid(0xFF6C5CE7), at(30, 30))
    assertEquals("hole", solid(0xFF6C5CE7), at(92, 92))
    assertEquals("figure, 104 pixels wide", WHITE, at(92, 42))
    assertEquals("above the figure", solid(0xFF6C5CE7), at(92, 37))
  }

  @Test
  fun `the light part of a gradient is no figure`() {
    assertNull(analysis.best(null, null, null, picture { x, y ->
      val light = (200 - 4 * hypot(x - 63.5f, y - 63.5f)).toInt().coerceIn(20, 200)
      if (x in 54 until 74 && y in 60 until 68) WHITE else BLACK or (light shl 8) or light
    }))
  }

  @Test
  fun `a figure that its pattern cuts to shreds keeps its own picture`() {
    assertNull(analysis.best(null, null, null, picture { x, y -> if (x in 30 until 98 && y in 24 until 104) solid(if ((x + y) / 12 % 2 == 0) 0xFF3366FF else 0xFFFF3355) else WHITE }))
  }

  @Test
  fun `a sticker and its shadow stay inside a circle, with a white rim`() {
    val full = IntArray(IconStyle.SIDE * IconStyle.SIDE) { BLACK }
    val square = analysis.flat(picture { x, y -> if (x in 30 until 98 && y in 30 until 98) solid(0xFFE60023) else WHITE })!!
    for (icon in listOf(StickerStyle.draw(square), StickerStyle.frame(full))) {
      for (at in icon.indices) {
        val far = hypot(at % IconStyle.SIDE - 95.5f, at / IconStyle.SIDE - 95.5f)
        if (far > 96) assertEquals("$at", 0, icon[at] ushr 24)
      }
      // From the left, the middle row meets the rim before the picture.
      val row = icon.slice(94 * IconStyle.SIDE until 95 * IconStyle.SIDE).filter { it ushr 24 == 255 }
      assertEquals("rim", List(5) { WHITE }, row.take(5))
    }
  }

  @Test
  fun `a framed picture keeps its colour up to its edge`() {
    val white = StickerStyle.frame(IntArray(IconStyle.SIDE * IconStyle.SIDE) { WHITE })
    for (pixel in white) if (pixel ushr 24 == 255) assertEquals(WHITE, pixel)
  }

  @Test
  fun `neon line draws the outline on a tile that fills the icon`() {
    val icon = NeonLineStyle.draw(analysis.flat(picture { x, y -> if (x in 30 until 98 && y in 30 until 98) solid(0xFFE60023) else WHITE })!!)
    fun at(x: Int, y: Int) = icon[y * IconStyle.SIDE + x]
    assertTrue(icon.all { it ushr 24 == 255 })
    assertEquals("corner", solid(0xFF14161F), at(0, 0))
    assertEquals("inside", solid(0xFF14161F), at(96, 96))
    assertEquals("line", solid(0xFFFF5277), (96 downTo 0).map { at(it, 96) }.maxBy { it and 0xFF0000 })
  }

  private fun IntArray.at(x: Int, y: Int) = this[y * IconStyle.SIDE + x]
  private val tile = 30 to 30

  @Test
  fun `neo pop shows a white figure with an ink outline, ink inside and a hard shadow`() {
    val icon = NeoPopStyle.draw(analysis.flat(picture { x, y -> if (ring(x, y)) WHITE else solid(0xFF25D366) })!!)
    assertEquals("tile", solid(0xFF7CFF8A), icon.at(tile.first, tile.second))
    assertEquals("figure", WHITE, icon.at(89, 89 - 40))
    assertEquals("inside", BLACK, icon.at(89, 89))
    assertEquals("outline above", BLACK, icon.at(89, 89 - 56))
    assertEquals("no shadow above", solid(0xFF7CFF8A), icon.at(89, 89 - 62))
    assertEquals("shadow below", BLACK, icon.at(89 + 5, 89 + 62))
  }

  @Test
  fun `neo pop keeps the colours of a colourful logo on a white tile, with an ink line between them`() {
    val icon = NeoPopStyle.draw(analysis.flat(picture { x, y -> if (x !in 24 until 104 || y !in 24 until 104) WHITE else if (x < 64) solid(0xFF4285F4) else solid(0xFFEA4335) })!!)
    assertEquals("tile", WHITE, icon.at(tile.first - 6, tile.second - 6))
    assertEquals("left", solid(0xFF00B3FF), icon.at(70, 89))
    assertEquals("right", solid(0xFFFF5277), icon.at(108, 89))
    assertEquals("line", BLACK, icon.at(89, 89))
  }

  @Test
  fun `neo pop gives a black icon a yellow tile, and two shades of one colour a white figure`() {
    assertEquals(solid(0xFFFFE14D), NeoPopStyle.draw(analysis.flat(picture { x, y -> if (ring(x, y)) BLACK else WHITE })!!).at(tile.first, tile.second))
    val shades = NeoPopStyle.draw(analysis.flat(picture { x, y -> if (x !in 24 until 104 || y !in 24 until 104) WHITE else if (x < 64) solid(0xFFE60023) else solid(0xFFFF7A1A) })!!)
    assertEquals(WHITE, shades.at(70, 89))
  }

  @Test
  fun `neo pop frames a picture on the tile of its colour, with an ink outline`() {
    val icon = NeoPopStyle.frame(IntArray(IconStyle.SIDE * IconStyle.SIDE) { solid(0xFF2244CC) })
    assertEquals("picture", solid(0xFF2244CC), icon.at(89, 89))
    assertEquals("tile", solid(0xFF6C5CE7), icon.at(22, 89))
    assertTrue("outline", (22..60).any { icon.at(it, 89) == BLACK })
  }

  @Test
  fun `the colours of a monochrome layer come from the foreground layer`() {
    val foreground = picture { x, y -> if (x !in 24 until 104 || y !in 24 until 104) 0 else if (x < 64) solid(0xFF4285F4) else solid(0xFFEA4335) }
    val figure = analysis.best(picture { x, y -> if (ring(x, y)) BLACK else 0 }, foreground, picture { _, _ -> WHITE }, foreground)!!
    assertRing(figure)
    assertEquals(setOf(Hue.BLUE, Hue.RED), figure.parts!!.shares.keys)
  }

  @Test
  fun `the other styles draw the same pixels as in 5_2`() {
    val icons = listOf(
      picture { x, y -> if (ring(x, y)) WHITE else BLACK or ((90 + y) shl 16) or (40 shl 8) or (255 - x / 2) },
      picture { x, y -> if (x !in 24 until 104 || y !in 24 until 104) WHITE else if (x < 64) solid(0xFF4285F4) else solid(0xFFEA4335) },
    ).map { analysis.flat(it)!! }
    fun hash(style: IconStyle) = icons.map { style.draw(it).contentHashCode() }
    assertEquals(listOf(-1416742143, 645725505), hash(NeoStyle(PALETTE)))
    assertEquals(listOf(-1829663581, 864190007), hash(StickerStyle))
    assertEquals(listOf(441957790, 1190770113), hash(NeonLineStyle))
  }

  companion object {
    private const val SIDE = 128
    private const val BLACK = 0xFF shl 24
    private const val WHITE = -1

    /** The palette that packs/neo-minimal/make.py wrote. */
    val PALETTE: Map<Hue, TileColours> by lazy {
      val palette = JSONObject(File("../../packs/neo-minimal/pack.json").readText()).getJSONObject("fallback").getJSONObject("generate").getJSONObject("palette")
      Hue.entries.associateWith { hue ->
        val (tile, ink) = List(2) { palette.getJSONArray(hue.name.lowercase()).getString(it).drop(1).toInt(16) }
        TileColours(tile, ink)
      }
    }
  }
}
