package com.yardenzamir.florb

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FileChooserTest {
  private fun types(vararg accept: String) = FileRules.mimeTypes(accept.toList()) { mapOf("pdf" to "application/pdf", "jpg" to "image/jpeg")[it] }

  @Test
  fun `reads the accept of a file input`() {
    assertEquals(listOf("image/*"), types("image/*"))
    assertEquals(listOf("image/jpeg", "application/pdf"), types(".jpg, .PDF", "image/jpeg"))
    // WebView gives one empty text for an input without accept.
    assertEquals(listOf("*/*"), types(""))
    assertEquals(listOf("*/*"), types())
    assertEquals(listOf("*/*"), types("image/*", ".unknown"))
  }

  @Test
  fun `offers the camera only for the kinds that the page takes`() {
    assertTrue(FileRules.takes(types("image/png"), "image"))
    assertFalse(FileRules.takes(types("image/png"), "video"))
    assertFalse(FileRules.takes(types(".pdf"), "image"))
    assertTrue(FileRules.takes(types(), "video"))
  }

  @Test
  fun `a page never gets a file of Florb or a file path`() {
    val own = "com.yardenzamir.florb"
    assertTrue(FileRules.safe("content", "com.android.providers.media.documents", own))
    assertFalse(FileRules.safe("content", "$own.files", own))
    assertFalse(FileRules.safe("file", "", own))
    assertFalse(FileRules.safe(null, null, own))
  }
}
