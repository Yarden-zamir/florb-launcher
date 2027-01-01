package com.yardenzamir.florb

import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.drawable.AdaptiveIconDrawable
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.Drawable
import android.graphics.drawable.LayerDrawable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** What [IconPacks.figureOf] reads from Android's own drawables. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class IconLayersTest {
  /** A disc with [part] of the width of its bounds. */
  private class Disc(private val part: Float, colour: Int) : Drawable() {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = colour }
    override fun draw(canvas: Canvas) = canvas.drawCircle(bounds.exactCenterX(), bounds.exactCenterY(), bounds.width() * part / 2, paint)
    override fun setAlpha(alpha: Int) { paint.alpha = alpha }
    override fun setColorFilter(filter: ColorFilter?) { paint.colorFilter = filter }
    @Deprecated("Android needs it") override fun getOpacity() = PixelFormat.TRANSLUCENT
  }

  private val blue = ColorDrawable(0xFF0099FF.toInt())

  /** The width of the figure as a part of the icon. */
  private fun Figure.width() = boxOf(side) { coverage[it] > .5f }.let { (left, _, right, _) -> (right - left) / side.toFloat() }

  @Test
  fun `the icon shows the middle 72 of the 108 units of a layer`() {
    val figure = IconPacks.figureOf(AdaptiveIconDrawable(blue, Disc(36 / 108f, -1)))!!
    assertEquals(.5f, figure.width(), .02f)
    assertEquals(Hue.BLUE, Hue.of(figure.colour))
  }

  @Test
  fun `the monochrome layer comes first, and an empty one counts as none`() {
    val foreground = Disc(36 / 108f, -1)
    assertEquals(.25f, IconPacks.figureOf(AdaptiveIconDrawable(blue, foreground, Disc(18 / 108f, -1)))!!.width(), .02f)
    assertEquals(.5f, IconPacks.figureOf(AdaptiveIconDrawable(blue, foreground, ColorDrawable(0)))!!.width(), .02f)
  }

  @Test
  fun `a flat icon is read whole, and its drawable keeps its bounds`() {
    val icon = LayerDrawable(arrayOf(Disc(.9f, 0xFFE60023.toInt()), Disc(.5f, -1))).apply { setBounds(0, 0, 48, 48) }
    val figure = IconPacks.figureOf(icon)!!
    assertEquals(.5f, figure.width(), .02f)
    assertEquals(Hue.RED, Hue.of(figure.colour))
    assertEquals(48, icon.bounds.width())
    assertNull(IconPacks.figureOf(ColorDrawable(0)))
  }
}
