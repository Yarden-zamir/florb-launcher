package com.yardenzamir.florb

import org.junit.Assert.assertEquals
import org.junit.Test

/** The palette goes to the page as `#rrggbb` without alpha (Palette of protocol.ts). */
class WallpaperThemeTest {
  @Test
  fun `writes colours as six hex digits without alpha`() {
    assertEquals("#b4c5ff", WallpaperTheme.hex(0xFFB4C5FF.toInt()))
    assertEquals("#000a0b", WallpaperTheme.hex(0x80000A0B.toInt()))
  }
}
