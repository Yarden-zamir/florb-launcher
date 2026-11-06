package com.yardenzamir.florb

import android.app.WallpaperColors
import android.app.WallpaperManager
import android.content.Context
import android.graphics.Color
import android.os.Build
import androidx.core.graphics.ColorUtils
import org.json.JSONObject

/**
 * The theme of launcher panes (`LauncherState.theme` of protocol.ts): light or dark wallpaper, and the palette of the
 * wallpaper (README R33). On Android 12 and later the palette is Material You's system colours, which Android makes
 * from the wallpaper; before that, the wallpaper's own main colours. No palette before Android 8.1.
 */
object WallpaperTheme {
  data class Palette(val primary: Int, val secondary: Int, val surface: Int)

  fun read(context: Context): JSONObject {
    val colors = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) WallpaperManager.getInstance(context).getWallpaperColors(WallpaperManager.FLAG_SYSTEM) else null
    val light = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && colors != null && colors.colorHints and WallpaperColors.HINT_SUPPORTS_DARK_TEXT != 0
    val palette = palette(context, colors)
    return JSONObject().put("lightWallpaper", light).put("palette", palette?.let(::toJson) ?: JSONObject.NULL)
  }

  private fun palette(context: Context, colors: WallpaperColors?): Palette? {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      return Palette(
        primary = context.getColor(android.R.color.system_accent1_200),
        secondary = context.getColor(android.R.color.system_accent2_200),
        surface = context.getColor(android.R.color.system_neutral1_900),
      )
    }
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O_MR1 || colors == null) return null
    val primary = colors.primaryColor.toArgb()
    return fromWallpaper(primary, colors.secondaryColor?.toArgb() ?: primary)
  }

  /** Before Material You: lighten the wallpaper's colours for accents, darken the first one for panels. */
  fun fromWallpaper(primary: Int, secondary: Int): Palette =
    Palette(
      primary = ColorUtils.blendARGB(primary, Color.WHITE, 0.45f),
      secondary = ColorUtils.blendARGB(secondary, Color.WHITE, 0.45f),
      surface = ColorUtils.blendARGB(primary, Color.BLACK, 0.85f),
    )

  fun toJson(palette: Palette): JSONObject =
    JSONObject().put("primary", hex(palette.primary)).put("secondary", hex(palette.secondary)).put("surface", hex(palette.surface))

  /** `#rrggbb`, without alpha: the page mixes its own transparency. */
  fun hex(color: Int): String = "#%06x".format(color and 0xFFFFFF)
}
