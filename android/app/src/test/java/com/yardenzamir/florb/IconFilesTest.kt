package com.yardenzamir.florb

import java.net.URI
import java.net.URLEncoder
import org.junit.Assert.assertEquals
import org.junit.Test

/** Icon files as the launcher pages load them: every file that the phone writes gets an address that finds it again. */
class IconFilesTest {
  private val app = "/data/user/0/com.yardenzamir.florb/cache/icons"
  private val pack = "/data/user/0/com.yardenzamir.florb/files/icon-cache"

  /** The file that the asset handler opens for an address: WebView gives it the decoded path. */
  private fun fileOf(address: String): String {
    val path = URI(address).path
    return when {
      path.startsWith(LauncherAssets.APP_ICONS) -> "$app/${path.removePrefix(LauncherAssets.APP_ICONS)}"
      path.startsWith(LauncherAssets.PACK_ICONS) -> "$pack/${path.removePrefix(LauncherAssets.PACK_ICONS)}"
      else -> ""
    }
  }

  /** A `file://` address as `Uri.fromFile` writes it: each path segment encoded, `/` kept. */
  private fun fileAddress(path: String): String =
    "file://" + path.split('/').joinToString("/") { URLEncoder.encode(it, "UTF-8").replace("+", "%20") }

  @Test
  fun `package names with capitals and the load tag of each JavaScript runtime keep their file`() {
    for (name in listOf("com.Shufersal", "com.Slack", "il.co.Bit")) {
      val address = LauncherAssets.iconAddress("file://$app/$name.png?load=1794093000000n2", app, pack)
      assertEquals("https://appassets.androidplatform.net/icons/app/$name.png?load=1794093000000n2", address)
      assertEquals("$app/$name.png", fileOf(address))
    }
  }

  @Test
  fun `pack files with any icon name find their file`() {
    for (name in listOf("com.Slack", "a:b", "a b+c", "50%", "שופרסל")) {
      // IconPacks.iconFile: the file name holds the URL-encoded icon name.
      val file = "$pack/florb-neo-minimal-1794090000000/icon-${URLEncoder.encode(name, "UTF-8")}.png"
      val address = LauncherAssets.iconAddress(fileAddress(file), app, pack)
      assertEquals(name, file, fileOf(address))
    }
    val fallback = "$pack/florb-neo-minimal-1794090000000/fallback-com.Shufersal-1793000000000.png"
    assertEquals(fallback, fileOf(LauncherAssets.iconAddress(fileAddress(fallback), app, pack)))
  }

  @Test
  fun `a query other than the load tag does not reach the page`() {
    assertEquals(
      "https://appassets.androidplatform.net/icons/app/com.Slack.png",
      LauncherAssets.iconAddress("file://$app/com.Slack.png?load=1;x", app, pack),
    )
  }

  @Test
  fun `a new pack revision keeps the folder of the revision before it`() {
    val folders = listOf("florb-neo-minimal-100", "florb-neo-minimal-300", "florb-neo-minimal-200")
    assertEquals(listOf("florb-neo-minimal-200", "florb-neo-minimal-100"), IconPacks.staleRevisions(folders))
    assertEquals(emptyList<String>(), IconPacks.staleRevisions(listOf("florb-neo-minimal-100")))
  }
}
