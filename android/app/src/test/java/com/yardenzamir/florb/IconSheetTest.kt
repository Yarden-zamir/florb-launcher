package com.yardenzamir.florb

import java.io.File
import java.nio.ByteBuffer
import org.junit.Assume.assumeTrue
import org.junit.Test

/** Draws a folder of pictures for scripts/icon-sheet.py, which starts it. It checks nothing; other test runs skip it. */
class IconSheetTest {
  @Test
  fun `draws the sheet`() {
    val folder = System.getenv("FLORB_ICON_SHEET")?.let(::File)
    assumeTrue(folder != null)
    val style = NeoStyle(IconAnalysisTest.PALETTE)
    for (file in folder!!.listFiles { file -> file.extension == "argb" }!!) {
      val pixels = ByteBuffer.wrap(file.readBytes()).asIntBuffer()
      val picture = IntArray(pixels.remaining()).also { pixels.get(it) }
      val drawn = IconAnalysis(128).best(null, null, null, picture)?.let(style::draw) ?: continue
      File(folder, "${file.nameWithoutExtension}.neo").writeBytes(ByteBuffer.allocate(drawn.size * 4).also { it.asIntBuffer().put(drawn) }.array())
    }
  }
}
