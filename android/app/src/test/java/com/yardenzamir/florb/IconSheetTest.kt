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
    val drawn = DrawnPack.entries.find { it.id.endsWith(":" + System.getenv("FLORB_ICON_STYLE")) }?.style
    val style = drawn ?: NeoStyle(IconAnalysisTest.PALETTE)
    for (file in folder!!.listFiles { file -> file.extension == "argb" }!!) {
      val figure = IconAnalysis(128).best(null, null, null, pixels(file))
      val icon = if (figure != null) style.draw(figure) else drawn?.frame(pixels(File(folder, "${file.nameWithoutExtension}.full"))) ?: continue
      File(folder, "${file.nameWithoutExtension}.${if (figure != null) "drawn" else "framed"}")
        .writeBytes(ByteBuffer.allocate(icon.size * 4).also { it.asIntBuffer().put(icon) }.array())
    }
  }

  private fun pixels(file: File) = ByteBuffer.wrap(file.readBytes()).asIntBuffer().let { buffer -> IntArray(buffer.remaining()).also { buffer.get(it) } }
}
