package com.yardenzamir.florb

import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** README R14: the text of a picked file, exact, or a reason. */
class LayoutFileTest {
  @get:Rule val folder = TemporaryFolder()

  private fun read(bytes: ByteArray) = LayoutFile.text(ByteArrayInputStream(bytes))

  private fun problem(bytes: ByteArray) = assertThrows(IOException::class.java) { read(bytes) }.message

  @Test
  fun `reads the file of Share backup back, exactly`() {
    val layout = "{\"name\":\"שלום 🙂\", \"id\":9007199254740993}\n" + "x".repeat(700_000)
    assertEquals(layout, LayoutShare.write(folder.root, layout).inputStream().use(LayoutFile::text))
    assertEquals("{}", read("\uFEFF{}".toByteArray()))
  }

  @Test
  fun `says why a file is no layout text`() {
    assertEquals("The file is empty", problem(ByteArray(0)))
    assertEquals("The file is not text", problem(byteArrayOf(0x89.toByte(), 'P'.code.toByte(), 'N'.code.toByte(), 'G'.code.toByte())))
    val endless = object : InputStream() {
      override fun read(): Int = 'x'.code
    }
    assertEquals("The file is too large for a layout", assertThrows(IOException::class.java) { LayoutFile.text(endless) }.message)
  }
}
