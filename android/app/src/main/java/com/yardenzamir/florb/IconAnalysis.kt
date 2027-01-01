package com.yardenzamir.florb

import kotlin.math.abs
import kotlin.math.cbrt
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sqrt

/** The colours that a person has a word for. An icon pack gives its own colours for each (`fallback.generate.palette`). */
enum class Hue {
  RED, ORANGE, YELLOW, GREEN, BLUE, PURPLE, PINK, WHITE, BLACK;

  val neutral get() = this == WHITE || this == BLACK

  companion object {
    /** The same limits as `paletteOf` in packs/neo-minimal/catalog.mjs. */
    fun of(rgb: Int): Hue {
      val r = (rgb shr 16 and 255) / 255f
      val g = (rgb shr 8 and 255) / 255f
      val b = (rgb and 255) / 255f
      val high = maxOf(r, g, b)
      val range = high - minOf(r, g, b)
      val light = high - range / 2
      if (light < .13f) return BLACK
      if (range / (1 - abs(2 * light - 1)).coerceAtLeast(.001f) < .18f || light > .95f) return if (light > .6f) WHITE else BLACK
      val hue = (60 * (if (high == r) (g - b) / range else if (high == g) 2 + (b - r) / range else 4 + (r - g) / range) + 360) % 360
      return when {
        hue < 14 -> RED
        hue < 42 -> ORANGE
        hue < 68 -> YELLOW
        hue < 170 -> GREEN
        hue < 222 -> BLUE
        hue < 285 -> PURPLE
        hue < 345 -> PINK
        else -> RED
      }
    }
  }
}

/**
 * What an icon shows: its shape, as coverage from 0 to 1 in a square of [side] pixels, and the colour that it is known by.
 * [detail] grows with the length of the outline and the number of parts.
 */
class Figure(val side: Int, val coverage: FloatArray, val colour: Int, val confidence: Float, val detail: Float = 0f, parts: () -> ColourParts? = { null }) {
  /** The figure in its own colours, or null when only its shape is known. Worked out on first use: most styles draw one colour. */
  val parts by lazy(parts)
}

/** A figure with its white parts and without gaps: its [shape], as coverage, and the colour of each pixel in it (null outside). */
class ColourParts(val side: Int, val shape: FloatArray, val hues: Array<Hue?>) {
  /** How much of the figure has each colour. */
  val shares: Map<Hue, Float> = hues.filterNotNull().let { all -> all.groupingBy { it }.eachCount().mapValues { it.value / all.size.toFloat() } }
}

/**
 * Finds the figure of an app icon, so that an [IconStyle] can draw it again. Pictures are squares of [side] × [side]
 * pixels, as ARGB without premultiplied alpha. No Android types: JVM tests.
 *
 * It groups the colours of the picture, takes the colours of the border as the background, and the rest as the figure.
 * White parts inside a coloured figure become holes, and two colours that meet get a gap, because a style draws the
 * figure in one colour. [Figure.confidence] falls with the edges of the picture that the figure does not show.
 */
class IconAnalysis(private val side: Int) {
  private val size = side * side
  /** The sizes below are for a picture of 128 pixels. */
  private val unit = side / 128f

  private fun area(pixels: Int) = (pixels * unit * unit).toInt()

  /**
   * The figure of an app, from its best source that is sure enough, or null: the app then keeps its own picture.
   * [monochrome], [foreground] and [background] are the layers of an adaptive icon; [flat] is the whole picture.
   */
  fun best(monochrome: IntArray?, foreground: IntArray?, background: IntArray?, flat: IntArray): Figure? =
    sequenceOf(
      { monochrome?.let { given(it, foreground ?: flat, background ?: flat) { best(null, foreground, background, flat)?.parts } } },
      { foreground?.let { layer(it, background) } },
      { flat(flat) },
    ).mapNotNull { it() }.firstOrNull { it.confidence >= MIN_CONFIDENCE }

  /** The shape is given; the other layers only give the colour, and the [parts]. Null when the layer is empty or a full square. */
  fun given(monochrome: IntArray, foreground: IntArray, background: IntArray, parts: () -> ColourParts?): Figure? {
    val coverage = FloatArray(size) { (monochrome[it] ushr 24) / 255f }
    if (coverage.count { it > .5f }.toFloat() / size !in MIN_COVERAGE..MAX_LAYER) return null
    val drawn = solid(foreground)
    return Figure(side, coverage, colourOf(mean(background, solid(background)), foreground, Groups(foreground, drawn), drawn), 1f, parts = parts)
  }

  /** The foreground layer of an adaptive icon: what it leaves open is the background. Null when it is empty or leaves too little open. */
  fun layer(foreground: IntArray, background: IntArray?): Figure? {
    val drawn = solid(foreground)
    if (drawn.count { it }.toFloat() / size !in MIN_COVERAGE..MAX_LAYER) return null
    return open(foreground, drawn, if (background == null) WHITE else mean(background, solid(background)))
  }

  /** A picture whose figure is all that it draws. */
  private fun open(picture: IntArray, drawn: BooleanArray, background: Int): Figure? {
    val groups = Groups(picture, drawn)
    return clearest(listOf(White.HOLE, White.PART)) { figure(picture, drawn, drawn, groups, background, it) }
  }

  /** The first drawing when it is sure, else the best: a simple figure wins over one that shows a little more. */
  private fun clearest(ways: List<White>, drawing: (White) -> Figure?): Figure? {
    val first = drawing(ways[0])
    if (first != null && first.confidence > .8f) return first
    return (listOf(first) + ways.drop(1).map(drawing)).filterNotNull().maxByOrNull { it.confidence - it.detail }
  }

  /** One flat picture. A picture with an open shape is its own figure; on a full plate the border is the background. */
  fun flat(picture: IntArray): Figure? {
    val inside = BooleanArray(size) { picture[it] ushr 24 > 229 }
    val count = inside.count { it }
    if (count < size * MIN_COVERAGE) return null
    if (count.toFloat() / boxArea(inside) < MAX_LAYER) return open(picture, inside, WHITE)
    // The edge of a plate has mixed colours.
    val depth = depths(inside)
    val core = BooleanArray(size) { inside[it] && (count > size * .97f || depth[it] > 2.5f * unit) }
    val groups = Groups(picture, core)
    val border = FloatArray(GROUPS)
    val toBorder = depths(core)
    for (at in 0 until size) if (core[at] && toBorder[at] < side * .07f) border[groups.of[at]]++
    val ring = border.sum()
    if (ring == 0f) return null
    for (group in border.indices) border[group] /= ring
    val back = border.indices.maxBy { border[it] }
    val whites = groups.ids.filter(groups::white)
    val whiteArea = whites.sumOf { groups.count[it] } / core.count { it }.toFloat()
    val whiteGlyph = !groups.white(back) && whites.sumOf { border[it].toDouble() } < .12 && whiteArea in .03f..0.6f
    fun drawing(white: White): Figure? {
      val behind =
        groups.ids.filter {
          val apart = groups.apart(it, back, light = .6f)
          if (white == White.ALL) it !in whites else apart < 22 || (border[it] > .14f && apart < 80 && !groups.white(it))
        }
      val isBehind = BooleanArray(size) { core[it] && groups.of[it] in behind }
      return figure(picture, core, BooleanArray(size) { core[it] && !isBehind[it] }, groups, mean(picture, isBehind), white)
    }
    return clearest(if (whiteGlyph) listOf(White.ALL, White.HOLE, White.PART) else listOf(White.HOLE, White.PART), ::drawing)
  }

  /** What the white parts of a picture are: the whole figure, holes in it, or parts of it like every other colour. */
  private enum class White { ALL, HOLE, PART }

  /** How deep each pixel lies in [mask], from its outline or the edge of the picture. */
  private fun depths(mask: BooleanArray): FloatArray {
    val out = distances(side) { !mask[it] }
    for (at in out.indices) out[at] = minOf(out[at], minOf(at % side, at / side) + 1f, side - maxOf(at % side, at / side).toFloat())
    return out
  }

  /** [found] with holes and gaps, its colour on [background], and how much of the picture in [core] it shows. */
  private fun figure(picture: IntArray, core: BooleanArray, found: BooleanArray, groups: Groups, background: Int, white: White): Figure? {
    val parts = withoutSpecks(found, area(15))
    val cut = cutOff(parts)
    val whole = BooleanArray(size) { parts[it] && !cut[it] }
    val edges = BooleanArray(size) { core[it] && groups.step[it] >= 18 }
    val total = whole.count { it }
    if (total < area(50)) return null
    val hole = BooleanArray(size)
    val gap = BooleanArray(size)
    if (white != White.ALL) {
      val share = IntArray(GROUPS)
      for (at in 0 until size) if (whole[at]) share[groups.of[at]]++
      val (light, bodies) = groups.ids.filter { share[it] > total * .05f }.partition { white == White.HOLE && groups.white(it) }
      if (bodies.isNotEmpty()) {
        for (at in 0 until size) hole[at] = whole[at] && groups.of[at] in light
        // A separate part that is almost all white is no hole.
        val (label, sizes) = regions(whole)
        val open = IntArray(sizes.size)
        for (at in 0 until size) if (hole[at]) open[label[at]]++
        for (at in 0 until size) if (hole[at] && open[label[at]] > sizes[label[at]] * .8f) hole[at] = false
      }
      val near = bodies.map { body ->
        val part = withoutSpecks(BooleanArray(size) { whole[it] && groups.of[it] == body }, area(22))
        distances(side) { part[it] }
      }
      // No gap in a gradient: there the colours of two groups meet without an edge.
      val depth = depths(whole)
      val toEdge = distances(side) { depth[it] > 2.5f * unit && groups.step[it] >= 45 }
      for (a in bodies.indices) for (b in a + 1 until bodies.size) {
        if (groups.apart(bodies[a], bodies[b]) <= 42) continue
        for (at in 0 until size) if (near[a][at] <= 2 * unit && near[b][at] <= 2 * unit && toEdge[at] <= 3.5f * unit) gap[at] = true
      }
    }
    val kept = withoutSpecks(BooleanArray(size) { whole[it] && !hole[it] && !gap[it] }, area(18))
    // Pinholes close.
    val open = withoutSpecks(BooleanArray(size) { !kept[it] }, area(8))
    val ink = BooleanArray(size) { !open[it] }
    if (ink.count { it } < area(38)) return null
    val busy = edges.count { it } / size.toFloat()
    // The outline of an open picture is an edge too: a figure without it lost a part.
    if (found === core) for (at in 0 until size) if (core[at] && !surrounded(at, core)) edges[at] = true
    if (cut.any { it }) {
      val toCut = distances(side) { cut[it] }
      for (at in 0 until size) if (toCut[at] <= 3 * unit) edges[at] = false
    }
    val outline = BooleanArray(size) { ink[it] && !surrounded(it, ink) }
    val away = distances(side) { outline[it] }
    // An outline or a shadow around the figure is no loss.
    val lost = edges.indices.count { edges[it] && away[it] > 5 * unit } / max(edges.count { it }, 1).toFloat()
    val length = outline.count { it }
    // An outline where the picture has no edge is the border between two shades of a gradient, not of a figure.
    val toEdge = distances(side) { edges[it] || gap[it] }
    val invented = outline.indices.count { outline[it] && toEdge[it] > 2.5f * unit } / length.toFloat()
    val rough = length * length / (4 * Math.PI.toFloat() * ink.count { it })
    val count = regions(ink).second.size
    // A pattern in the figure: the gaps between its colours cut it to shreds.
    val shreds = gap.count { it } / total.toFloat()
    // Less sure for lost edges, for a picture full of edges (an illustration), for a ragged outline and for many parts.
    val confidence = 1 - 3 * lost - 12 * max(0f, invented - .06f) - 4 * max(0f, shreds - .2f) - max(0f, (busy - .165f) / .04f) - max(0f, (rough - 28) / 40) - max(0f, (count - 9) / 12f)
    return Figure(side, soft(ink, picture, gap), colourOf(background, picture, groups, whole), confidence, rough / 50 + count / 20f) { colourParts(picture, whole, groups) }
  }

  /** The palette colour of each pixel in [whole]. The mixed pixels at an edge take the colour beside them. */
  private fun colourParts(picture: IntArray, whole: BooleanArray, groups: Groups): ColourParts {
    val byGroup = groups.ids.associateWith { group -> Hue.of(mean(picture, BooleanArray(size) { whole[it] && groups.of[it] == group })) }
    val hues = arrayOfNulls<Hue>(size)
    for (hue in byGroup.values.toSet()) {
      val part = withoutSpecks(BooleanArray(size) { whole[it] && groups.step[it] < 18 && byGroup[groups.of[it]] == hue }, area(12))
      for (at in 0 until size) if (part[at]) hues[at] = hue
    }
    val queue = IntArray(size)
    var tail = 0
    for (at in 0 until size) if (hues[at] != null) queue[tail++] = at
    var head = 0
    while (head < tail) {
      val at = queue[head++]
      fun visit(next: Int) {
        if (whole[next] && hues[next] == null) {
          hues[next] = hues[at]
          queue[tail++] = next
        }
      }
      if (at % side > 0) visit(at - 1)
      if (at % side < side - 1) visit(at + 1)
      if (at >= side) visit(at - side)
      if (at < size - side) visit(at + side)
    }
    // A part that is all edge, like a thin line.
    for (at in 0 until size) if (whole[at] && hues[at] == null) hues[at] = byGroup[groups.of[at]]
    return ColourParts(side, soft(whole, picture, BooleanArray(size)), hues)
  }

  /** The parts that the edge of the picture cuts, next to parts that are whole: decoration, like the tape on a parcel. */
  private fun cutOff(parts: BooleanArray): BooleanArray {
    val (label, sizes) = regions(parts)
    val cut = BooleanArray(sizes.size)
    for (at in 0 until size) if (parts[at] && !inner(at)) cut[label[at]] = true
    val loses = sizes.indices.sumOf { if (cut[it]) sizes[it] else 0 }
    return BooleanArray(size) { loses < sizes.sum() * .65f && parts[it] && cut[label[it]] }
  }

  private fun inner(at: Int) = at % side in 1 until side - 1 && at in side until size - side

  private fun surrounded(at: Int, mask: BooleanArray) = inner(at) && mask[at - 1] && mask[at + 1] && mask[at - side] && mask[at + side]

  /** The background, or the main colour of the figure on a white or black background. */
  private fun colourOf(background: Int, picture: IntArray, groups: Groups, figure: BooleanArray): Int {
    if (!Hue.of(background).neutral) return background
    val areas = IntArray(GROUPS)
    val sums = IntArray(GROUPS * 3)
    for (at in 0 until size) if (figure[at] && colourful(picture[at])) {
      val group = groups.of[at]
      areas[group]++
      for (c in 0..2) sums[group * 3 + c] += picture[at] shr (16 - 8 * c) and 255
    }
    val colours =
      areas.indices.filter { areas[it] > area(30) }
        .associateWith { (sums[it * 3] / areas[it] shl 16) or (sums[it * 3 + 1] / areas[it] shl 8) or (sums[it * 3 + 2] / areas[it]) }
        .filterValues { !Hue.of(it).neutral }
    if (colours.keys.sumOf { areas[it] } < figure.count { it } * .2f) return background
    // The hue with the most pixels, in the colour of its largest group.
    val main = colours.keys.groupBy { Hue.of(colours.getValue(it)) }.values.maxByOrNull { it.sumOf { group -> areas[group] } } ?: return background
    return colours.getValue(main.maxBy { areas[it] })
  }

  /**
   * The mask with the smooth outline of [picture]: a pixel at the outline is a mix of the colours on both sides, and the
   * mix says how much of it is figure. A [gap] is not in the picture, so it gets a plain soft edge.
   */
  private fun soft(mask: BooleanArray, picture: IntArray, gap: BooleanArray): FloatArray {
    // Alpha and premultiplied colour, so that a transparent side counts as a colour too.
    fun channel(at: Int, c: Int) = (picture[at] ushr 24) / 255f * if (c == 0) 255f else (picture[at] shr (24 - 8 * c) and 255).toFloat()
    val out = FloatArray(size) { if (mask[it]) 1f else 0f }
    val sides = FloatArray(8)
    for (at in 0 until size) {
      val x = at % side
      val y = at / side
      if (x < 1 || y < 1 || x >= side - 1 || y >= side - 1) continue
      if (mask[at - 1] == mask[at] && mask[at + 1] == mask[at] && mask[at - side] == mask[at] && mask[at + side] == mask[at]) continue
      sides.fill(0f)
      var figures = 0
      var others = 0
      var near = 0
      for (ny in max(y - 2, 0)..min(y + 2, side - 1)) for (nx in max(x - 2, 0)..min(x + 2, side - 1)) {
        val next = ny * side + nx
        val close = (2 - abs(nx - x)).coerceAtLeast(0) * (2 - abs(ny - y)).coerceAtLeast(0)
        if (mask[next]) near += close
        // Pixels beside the outline are mixed too.
        if (close > 0) continue
        if (mask[next]) figures++ else others++
        for (c in 0..3) sides[if (mask[next]) c else 4 + c] += channel(next, c)
      }
      var along = 0f
      var length = 0f
      if (figures > 0 && others > 0) for (c in 0..3) {
        val other = sides[4 + c] / others
        val way = sides[c] / figures - other
        along += (channel(at, c) - other) * way
        length += way * way
      }
      out[at] = if (length > 60 * 60 && !gap[at] && !gap[at - 1] && !gap[at + 1] && !gap[at - side] && !gap[at + side]) (along / length).coerceIn(0f, 1f) else near / 16f
    }
    return out
  }

  private fun boxArea(mask: BooleanArray) = boxOf(side) { mask[it] }.let { (left, top, right, bottom) -> (right - left) * (bottom - top) }

  private fun withoutSpecks(mask: BooleanArray, least: Int): BooleanArray {
    val (label, sizes) = regions(mask)
    return BooleanArray(size) { mask[it] && sizes[label[it]] >= least }
  }

  /** The connected parts of [mask]: the number of the part for each pixel (-1 outside), and the size of each part. */
  private fun regions(mask: BooleanArray): Pair<IntArray, List<Int>> {
    val label = IntArray(size) { -1 }
    val sizes = ArrayList<Int>()
    val queue = IntArray(size)
    for (start in 0 until size) {
      if (!mask[start] || label[start] >= 0) continue
      var head = 0
      var tail = 0
      fun visit(at: Int) {
        if (mask[at] && label[at] < 0) {
          label[at] = sizes.size
          queue[tail++] = at
        }
      }
      visit(start)
      while (head < tail) {
        val at = queue[head++]
        if (at % side > 0) visit(at - 1)
        if (at % side < side - 1) visit(at + 1)
        if (at >= side) visit(at - side)
        if (at < size - side) visit(at + side)
      }
      sizes.add(tail)
    }
    return label to sizes
  }

  /** The colours of the pixels in [core], in at most [GROUPS] groups (k-means in CIELAB). */
  private inner class Groups(picture: IntArray, core: BooleanArray) {
    private val lab = FloatArray(size * 3)
    private val centre = FloatArray(GROUPS * 3)
    /** The group of each pixel, -1 outside [core]. */
    val of = IntArray(size) { -1 }
    val count = IntArray(GROUPS)
    val ids get() = count.indices.filter { count[it] > 0 }

    init {
      val all = IntArray(size)
      var n = 0
      for (at in 0 until size) if (core[at]) {
        toLab(picture[at], lab, at * 3)
        all[n++] = at
      }
      val sample = IntArray((n + 4) / 5) { all[it * 5] }
      if (sample.isNotEmpty()) {
        // Start from the colours that are farthest apart.
        val far = FloatArray(sample.size) { Float.MAX_VALUE }
        var next = sample[0]
        for (group in 0 until GROUPS) {
          lab.copyInto(centre, group * 3, next * 3, next * 3 + 3)
          for (i in sample.indices) far[i] = min(far[i], toCentre(sample[i], group))
          next = sample[far.indices.maxBy { far[it] }]
        }
        repeat(10) {
          val sum = FloatArray(GROUPS * 3)
          val members = IntArray(GROUPS)
          for (at in sample) {
            val group = nearest(at)
            members[group]++
            for (c in 0..2) sum[group * 3 + c] += lab[at * 3 + c]
          }
          for (i in sum.indices) if (members[i / 3] > 0) centre[i] = sum[i] / members[i / 3]
        }
        for (i in 0 until n) of[all[i]] = nearest(all[i]).also { count[it]++ }
      }
    }

    private fun toCentre(at: Int, group: Int): Float {
      val l = lab[at * 3] - centre[group * 3]
      val a = lab[at * 3 + 1] - centre[group * 3 + 1]
      val b = lab[at * 3 + 2] - centre[group * 3 + 2]
      return l * l + a * a + b * b
    }

    private fun nearest(at: Int): Int {
      var best = 0
      var least = Float.MAX_VALUE
      for (group in 0 until GROUPS) {
        val distance = toCentre(at, group)
        if (distance < least) {
          least = distance
          best = group
        }
      }
      return best
    }

    fun white(group: Int) = centre[group * 3] > 88 && hypot(centre[group * 3 + 1], centre[group * 3 + 2]) < 14

    /** The colour distance of two groups, with [light] as the weight of the lightness. */
    fun apart(one: Int, other: Int, light: Float = 1f) = colourDistance(centre, one, other, light)

    /** How much the colour changes at each pixel, 0 at the edge of [core]. */
    val step = FloatArray(size) { if (surrounded(it, core)) max(colourDistance(lab, it - 1, it + 1, 1f), colourDistance(lab, it - side, it + side, 1f)) else 0f }
  }

  companion object {
    /** Below it, the app keeps its own picture: a damaged logo is worse than a small one. */
    const val MIN_CONFIDENCE = .35f
    private const val GROUPS = 6
    /** The part of the picture that a layer must cover. */
    private const val MIN_COVERAGE = .01f
    /** A layer that covers more than this part is a plate or a picture, not a figure. */
    private const val MAX_LAYER = .72f
    private const val WHITE = 0xffffff

    private fun solid(picture: IntArray) = BooleanArray(picture.size) { picture[it] ushr 24 > 127 }

    private fun colourful(rgb: Int): Boolean {
      val r = rgb shr 16 and 255
      val g = rgb shr 8 and 255
      val b = rgb and 255
      return maxOf(r, g, b) - minOf(r, g, b) > 71
    }

    /** The mean colour of the pixels in [mask], or white. */
    fun mean(picture: IntArray, mask: BooleanArray): Int {
      val sum = IntArray(3)
      var n = 0
      for (at in picture.indices) if (mask[at]) {
        for (c in 0..2) sum[c] += picture[at] shr (16 - 8 * c) and 255
        n++
      }
      return if (n == 0) WHITE else (sum[0] / n shl 16) or (sum[1] / n shl 8) or (sum[2] / n)
    }

    private fun colourDistance(lab: FloatArray, one: Int, other: Int, light: Float): Float {
      val l = (lab[one * 3] - lab[other * 3]) * light
      val a = lab[one * 3 + 1] - lab[other * 3 + 1]
      val b = lab[one * 3 + 2] - lab[other * 3 + 2]
      return sqrt(l * l + a * a + b * b)
    }

    private val LINEAR = FloatArray(256) { val v = it / 255f; if (v <= .04045f) v / 12.92f else ((v + .055f) / 1.055f).pow(2.4f) }
    private val CUBE = FloatArray(4097) { val v = it / 4096f; if (v > .008856f) cbrt(v) else 7.787f * v + 16f / 116 }

    private fun toLab(rgb: Int, out: FloatArray, at: Int) {
      val r = LINEAR[rgb shr 16 and 255]
      val g = LINEAR[rgb shr 8 and 255]
      val b = LINEAR[rgb and 255]
      val x = CUBE[((.4124f * r + .3576f * g + .1805f * b) / .9505f * 4096).toInt().coerceAtMost(4096)]
      val y = CUBE[((.2126f * r + .7152f * g + .0722f * b) * 4096).toInt().coerceAtMost(4096)]
      val z = CUBE[((.0193f * r + .1192f * g + .9505f * b) / 1.089f * 4096).toInt().coerceAtMost(4096)]
      out[at] = 116 * y - 16
      out[at + 1] = 500 * (x - y)
      out[at + 2] = 200 * (y - z)
    }
  }
}

/** The distance from each pixel of a square picture to the nearest [target] pixel, in pixels (at most 3 % off). */
internal inline fun distances(side: Int, target: (Int) -> Boolean): FloatArray = spread(side, FloatArray(side * side) { if (target(it)) 0f else 1e6f })

/** [out] with each pixel lowered to the least value of another pixel plus the distance to it. */
internal fun spread(side: Int, out: FloatArray): FloatArray {
  for (way in intArrayOf(-1, 1)) for (step in out.indices) {
    val at = if (way < 0) step else out.size - 1 - step
    val x = at % side
    var least = out[at]
    if (x + way in 0 until side) least = min(least, out[at + way] + 1)
    val row = at + way * side
    if (row in out.indices) {
      least = min(least, out[row] + 1)
      if (x > 0) least = min(least, out[row - 1] + 1.414f)
      if (x < side - 1) least = min(least, out[row + 1] + 1.414f)
      if (x > 1) least = min(least, out[row - 2] + 2.236f)
      if (x < side - 2) least = min(least, out[row + 2] + 2.236f)
      val next = row + way * side
      if (next in out.indices) {
        if (x > 0) least = min(least, out[next - 1] + 2.236f)
        if (x < side - 1) least = min(least, out[next + 1] + 2.236f)
      }
    }
    out[at] = least
  }
  return out
}

/** The left, top, right and bottom of the pixels that are [filled] in a square picture. */
internal inline fun boxOf(side: Int, filled: (Int) -> Boolean): IntArray {
  val box = intArrayOf(side, side, 0, 0)
  for (at in 0 until side * side) if (filled(at)) {
    box[0] = min(box[0], at % side)
    box[1] = min(box[1], at / side)
    box[2] = max(box[2], at % side + 1)
    box[3] = max(box[3], at / side + 1)
  }
  return box
}
