package com.yardenzamir.florb

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element

/** The manifest of the whole app, with the parts that the libraries add. */
class MergedManifestTest {
  private val providers =
    DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File(checkNotNull(System.getProperty("florb.mergedManifest")) { "android/app/build.gradle gives the path" })).getElementsByTagName("provider").let { list ->
      (0 until list.length).map { list.item(it) as Element }
    }

  @Test
  fun `no two providers share a class, because Android makes one instance per class and refuses the second authority`() {
    val classes = providers.map { it.getAttribute("android:name") }
    assertTrue("$classes", "androidx.core.content.FileProvider" in classes)
    assertEquals(classes.distinct(), classes)
  }

  @Test
  fun `the file provider has the authority and the folders that the code uses`() {
    val files = providers.single { it.getAttribute("android:name") == "androidx.core.content.FileProvider" }
    assertEquals("com.yardenzamir.florb.files", files.getAttribute("android:authorities"))
    val paths = File("src/main/res/xml/file_paths.xml").readText()
    for (folder in listOf("share/", "captures/")) assertTrue(folder, "path=\"$folder\"" in paths)
  }
}
