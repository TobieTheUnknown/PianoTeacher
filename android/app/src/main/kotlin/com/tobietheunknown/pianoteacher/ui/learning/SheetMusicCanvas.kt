package com.tobietheunknown.pianoteacher.ui.learning

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tobietheunknown.pianoteacher.ui.theme.CyanMelody
import com.tobietheunknown.pianoteacher.ui.theme.IndigoAccent
import com.tobietheunknown.pianoteacher.ui.theme.PinkChords
import com.tobietheunknown.pianoteacher.ui.theme.TextPrimary
import com.tobietheunknown.pianoteacher.ui.theme.TextTertiary
import com.tobietheunknown.pianoteacher.utils.BEAM_STEP
import com.tobietheunknown.pianoteacher.utils.Clef
import com.tobietheunknown.pianoteacher.utils.EngravedMeasure
import com.tobietheunknown.pianoteacher.utils.KeySignature
import com.tobietheunknown.pianoteacher.utils.Meter
import com.tobietheunknown.pianoteacher.utils.Ornament
import com.tobietheunknown.pianoteacher.utils.PlacedRest
import com.tobietheunknown.pianoteacher.utils.StaffPlan
import com.tobietheunknown.pianoteacher.utils.StaffStem
import com.tobietheunknown.pianoteacher.utils.StaffSystem
import com.tobietheunknown.pianoteacher.utils.keySignatureAccidentalCount
import kotlin.math.abs

/*
 * Paints what utils/Engraving.kt decided. Every length below is in staff spaces
 * unless its name ends in Px.
 */

private const val CLEF_WIDTH = 3.9
private const val ACCIDENTAL_STEP = 1.0
private const val HEAD_WIDTH = 1.18f
private const val STEM_WIDTH = 0.12f
private const val BEAM_THICKNESS = 0.5f
internal val MEASURE_NUMBER_HEIGHT = 14.dp

// Diatonic positions of the key signature on the treble staff; the bass staff
// reads the same shape two octaves lower.
private val SHARP_POSITIONS = intArrayOf(45, 42, 46, 43, 40, 44, 41)
private val FLAT_POSITIONS = intArrayOf(41, 44, 40, 43, 39, 42, 38)

/** Width, in staff spaces, of the clef, key signature and (first line only) meter. */
fun sheetHeaderWidth(key: KeySignature?, meter: Meter?): Double {
    val accidentals = keySignatureAccidentalCount(key)
    return CLEF_WIDTH + (if (accidentals > 0) accidentals * ACCIDENTAL_STEP + 0.3 else 0.0) + if (meter != null) 2.6 else 0.0
}

/**
 * One line of the score. [playbackBeat] is read while drawing only, so that the
 * moving playhead repaints a thin overlay and never the notes.
 */
@Composable
fun SheetSystemRow(
    system: StaffSystem,
    measures: List<EngravedMeasure>,
    lineSpacing: Dp,
    key: KeySignature?,
    meter: Meter,
    showDetails: Boolean,
    playingMeasure: Int,
    focusedMeasure: Int,
    playbackBeat: State<Double>,
    onMeasureClick: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val first = system.firstMeasure == 0
    val header = sheetHeaderWidth(key, meter.takeIf { first })
    val height = lineSpacing * system.height.toFloat() + MEASURE_NUMBER_HEIGHT
    Row(modifier.fillMaxWidth()) {
        system.widths.forEachIndexed { position, width ->
            val index = system.firstMeasure + position
            val measure = measures[index]
            val ownHeader = if (position == 0) header else 0.0
            Box(
                Modifier
                    .width(lineSpacing * (ownHeader + width).toFloat())
                    .height(height)
                    .clickable(role = Role.Button, onClickLabel = "Jouer la mesure ${index + 1}") { onMeasureClick(index) },
            ) {
                MeasureHighlight(index == playingMeasure, index == focusedMeasure, lineSpacing * ownHeader.toFloat())
                MeasureCanvas(measures, system, position, lineSpacing, key, meter, showDetails)
                if (index == playingMeasure) {
                    val start = index * meter.beatsPerMeasure
                    Playhead(measure, lineSpacing, ownHeader) { playbackBeat.value - start }
                }
            }
        }
    }
}

@Composable
private fun MeasureHighlight(playing: Boolean, focused: Boolean, header: Dp) {
    val color = when {
        playing -> IndigoAccent.copy(alpha = 0.10f)
        focused -> TextPrimary.copy(alpha = 0.04f)
        else -> return
    }
    // The clef and key signature belong to the line, not to the measure.
    Canvas(Modifier.fillMaxSize()) {
        drawRect(color, Offset(header.toPx(), 0f), Size(size.width - header.toPx(), size.height))
    }
}

@Composable
private fun Playhead(measure: EngravedMeasure, lineSpacing: Dp, header: Double, beat: () -> Double) {
    val accent = IndigoAccent
    Canvas(Modifier.fillMaxSize().graphicsLayer()) {
        val x = NoteArea(measure, header.toFloat(), lineSpacing.toPx(), size.width).xPx(beat())
        drawRect(accent.copy(alpha = 0.10f), Offset(x - 8.dp.toPx(), 0f), Size(16.dp.toPx(), size.height))
        drawRect(accent.copy(alpha = 0.95f), Offset(x - 1.dp.toPx(), 0f), Size(2.dp.toPx(), size.height))
    }
}

/** Maps beats to pixels; shared by the notes and the playhead. */
private class NoteArea(private val measure: EngravedMeasure, header: Float, spacePx: Float, val widthPx: Float) {
    val headerPx = header * spacePx
    private val startPx = headerPx + measure.leftPadding.toFloat() * spacePx
    private val endPx = widthPx - measure.rightPadding.toFloat() * spacePx
    val centerPx = (headerPx + widthPx) / 2
    fun xPx(beat: Double) = startPx + measure.spacing.position(beat).toFloat() * (endPx - startPx)
}

@Composable
private fun MeasureCanvas(
    measures: List<EngravedMeasure>,
    system: StaffSystem,
    position: Int,
    lineSpacing: Dp,
    key: KeySignature?,
    meter: Meter,
    showDetails: Boolean,
) {
    val textMeasurer = rememberTextMeasurer()
    val ink = ScoreInk(
        staffLine = TextPrimary.copy(alpha = 0.22f),
        ledgerLine = TextPrimary.copy(alpha = 0.5f),
        symbol = TextPrimary.copy(alpha = 0.62f),
        bar = TextPrimary.copy(alpha = 0.34f),
        text = TextTertiary,
        upper = CyanMelody,
        lower = PinkChords,
    )
    // Its own layer: highlights and the playhead do not repaint the notes.
    Canvas(Modifier.fillMaxSize().graphicsLayer()) {
        drawMeasure(measures, system, position, lineSpacing, key, meter, showDetails, ink, textMeasurer)
    }
}

/** Colours of the score: the theme's on screen, black on paper. */
internal class ScoreInk(
    val staffLine: Color,
    val ledgerLine: Color,
    val symbol: Color,
    val bar: Color,
    val text: Color,
    val upper: Color,
    val lower: Color,
)

/** Draws the measure at [position] of [system], filling the whole scope. */
internal fun DrawScope.drawMeasure(
    measures: List<EngravedMeasure>,
    system: StaffSystem,
    position: Int,
    lineSpacing: Dp,
    key: KeySignature?,
    meter: Meter,
    showDetails: Boolean,
    ink: ScoreInk,
    textMeasurer: TextMeasurer,
) {
    val index = system.firstMeasure + position
    val measure = measures[index]
    val previous = measures.getOrNull(index - 1).takeIf { position > 0 }
    val next = measures.getOrNull(index + 1).takeIf { position < system.widths.lastIndex }
    val finalBar = index == measures.lastIndex
    val shownMeter = meter.takeIf { system.firstMeasure == 0 }
    val header = if (position == 0) sheetHeaderWidth(key, shownMeter) else 0.0

    val spacePx = lineSpacing.toPx()
    val area = NoteArea(measure, header.toFloat(), spacePx, size.width)
    // Where a note tied over the barline lands, on the same line of music.
    val nextStartPx = next?.let { size.width + it.leftPadding.toFloat() * spacePx }
    val upperPx = MEASURE_NUMBER_HEIGHT.toPx() + system.above.toFloat() * spacePx
    val lowerPx = upperPx + (4 + system.gap.toFloat()) * spacePx
    val bottomPx = lowerPx + 4 * spacePx
    val numberStyle = TextStyle(color = ink.text, fontSize = 10.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold)
    drawText(textMeasurer, "${index + 1}", Offset(area.headerPx + 3.dp.toPx(), 0f), numberStyle)

    listOf(measure.upper, measure.lower).forEachIndexed { staff, plan ->
        val topPx = if (staff == 0) upperPx else lowerPx
        for (line in 0..4) {
            val y = topPx + line * spacePx
            drawLine(ink.staffLine, Offset(0f, y), Offset(size.width, y), 1.dp.toPx())
        }
        val color = if (staff == 0) ink.upper else ink.lower
        val painter = StaffPainter(this, plan, area, topPx, spacePx, color, ink.ledgerLine, nextStartPx)
        if (header > 0) painter.drawHeader(key, shownMeter, ink.symbol)
        val nextClef = if (staff == 0) measure.nextUpperClef else measure.nextLowerClef
        if (nextClef != null) painter.drawClef(nextClef, size.width - 2.2f * spacePx, ink.symbol, 0.7f)
        val shift = if (staff == 0) measure.upperShift else measure.lowerShift
        val previousShift = if (staff == 0) previous?.upperShift else previous?.lowerShift
        if (shift != 0 && shift != previousShift) {
            val y = if (shift < 0) topPx - 1.2f * spacePx - 12.sp.toPx() else topPx + 5.2f * spacePx
            drawText(textMeasurer, octaveLabel(shift), Offset(3.dp.toPx(), y), numberStyle.copy(color = ink.symbol, fontFamily = null))
        }
        painter.drawNotes(showDetails)
    }

    // Barlines run through both staves; a line of music opens with a bracket.
    if (header > 0) drawRect(ink.symbol, Offset(0f, upperPx), Size(2.5.dp.toPx(), bottomPx - upperPx))
    val barPx = if (finalBar) 4.dp.toPx() else 1.dp.toPx()
    drawRect(ink.bar, Offset(size.width - barPx, upperPx), Size(barPx, bottomPx - upperPx))
    if (finalBar) drawRect(ink.bar, Offset(size.width - barPx * 2, upperPx), Size(1.dp.toPx(), bottomPx - upperPx))
}

private fun octaveLabel(shift: Int) = when {
    shift >= 14 -> "15mb"
    shift > 0 -> "8vb"
    shift <= -14 -> "15ma"
    else -> "8va"
}

/** Draws one staff of one measure. */
private class StaffPainter(
    private val scope: DrawScope,
    private val plan: StaffPlan,
    private val area: NoteArea,
    private val topPx: Float,
    private val spacePx: Float,
    private val color: Color,
    private val ledgerColor: Color,
    private val nextStartPx: Float?,
) {
    private val twoVoices = plan.stems.any { it.voice > 0 }

    private fun yPx(y: Double) = topPx + y.toFloat() * spacePx
    private fun stemCenterPx(stem: StaffStem) = area.xPx(stem.start) + if (stem.shifted) HEAD_WIDTH * 1.1f * spacePx else 0f
    private fun stemPx(stem: StaffStem) =
        stemCenterPx(stem) + (if (stem.stemUp) 1 else -1) * (HEAD_WIDTH - STEM_WIDTH) / 2 * spacePx

    private fun glyph(glyph: MusicGlyph, x: Float, y: Float, tint: Color = color, scale: Float = 1f) {
        scope.withTransform({
            translate(x, y)
            scale(spacePx * scale, spacePx * scale, Offset.Zero)
        }) { drawPath(glyph.path, tint) }
    }

    fun drawClef(clef: Clef, x: Float, tint: Color, scale: Float = 1f) {
        if (clef == Clef.TREBLE) glyph(MusicGlyph.TrebleClef, x, yPx(3.0), tint, scale)
        else glyph(MusicGlyph.BassClef, x, yPx(1.0), tint, scale)
    }

    fun drawHeader(key: KeySignature?, meter: Meter?, tint: Color) {
        drawClef(plan.clef, 0.7f * spacePx, tint)
        val count = keySignatureAccidentalCount(key)
        val flats = key?.useFlats == true
        val octaves = if (plan.clef == Clef.BASS) 14 else 0
        for (i in 0 until count) {
            val diatonic = (if (flats) FLAT_POSITIONS else SHARP_POSITIONS)[i] - octaves
            val x = (CLEF_WIDTH + i * ACCIDENTAL_STEP).toFloat() * spacePx
            glyph(if (flats) MusicGlyph.Flat else MusicGlyph.Sharp, x, yPx((plan.clef.topLine - diatonic) / 2.0), tint)
        }
        if (meter == null) return
        val centerPx = area.headerPx - 1.2f * spacePx
        for ((number, y) in listOf(meter.numerator to 1.0, meter.denominator to 3.0)) {
            val digits = MusicGlyph.digits(number)
            var x = centerPx - digits.sumOf { it.width.toDouble() }.toFloat() * spacePx / 2
            for (digit in digits) {
                glyph(digit, x, yPx(y), tint)
                x += digit.width * spacePx
            }
        }
    }

    fun drawNotes(showDetails: Boolean) {
        plan.stems.forEach { drawLedgerLines(it) }
        plan.stems.forEachIndexed { index, stem -> drawHeads(index, stem, showDetails) }
        if (!showDetails) return
        plan.stems.filter { it.value.stem }.forEach { drawStem(it) }
        drawBeams()
        plan.rests.forEach { drawRest(it) }
        drawTuplets()
    }

    private fun drawLedgerLines(stem: StaffStem) {
        val lines = sortedMapOf<Int, ClosedFloatingPointRange<Float>>()
        for (head in stem.heads) {
            val x = stemCenterPx(stem) + head.side * HEAD_WIDTH * spacePx
            val needed = if (head.y < 0) (-1 downTo kotlin.math.ceil(head.y).toInt()) else (5..kotlin.math.floor(head.y).toInt())
            for (line in needed) lines[line] = minOf(lines[line]?.start ?: x, x)..maxOf(lines[line]?.endInclusive ?: x, x)
        }
        for ((line, reach) in lines) {
            val overhang = HEAD_WIDTH * 0.85f * spacePx
            scope.drawLine(
                ledgerColor, Offset(reach.start - overhang, yPx(line.toDouble())),
                Offset(reach.endInclusive + overhang, yPx(line.toDouble())), spacePx * 0.13f,
            )
        }
    }

    private fun drawHeads(index: Int, stem: StaffStem, showDetails: Boolean) {
        val centerPx = stemCenterPx(stem)
        val head = when {
            !stem.value.stem -> MusicGlyph.WholeHead
            stem.value.filled -> MusicGlyph.BlackHead
            else -> MusicGlyph.HalfHead
        }
        val halfHead = head.width / 2 * spacePx
        val leftPx = centerPx + stem.heads.minOf { it.side } * HEAD_WIDTH * spacePx - halfHead
        val rightPx = centerPx + stem.heads.maxOf { it.side } * HEAD_WIDTH * spacePx + halfHead
        val dots = mutableSetOf<Double>()
        stem.heads.forEachIndexed { position, note ->
            val x = centerPx + note.side * HEAD_WIDTH * spacePx
            glyph(head, x - halfHead, yPx(note.y))
            val sign = when (note.accidental) {
                "♯" -> MusicGlyph.Sharp
                "♭" -> MusicGlyph.Flat
                "♮" -> MusicGlyph.Natural
                else -> null
            }
            if (sign != null) glyph(sign, leftPx - (0.25f + note.accidentalColumn + sign.width) * spacePx, yPx(note.y))
            if (showDetails && note.value.dotted) {
                // Dots live in spaces, one per space.
                var dotY = if (note.y % 1.0 == 0.0) note.y - 0.5 else note.y
                if (!dots.add(dotY)) { dotY += 1; dots.add(dotY) }
                scope.drawCircle(color, spacePx * 0.2f, Offset(rightPx + 0.55f * spacePx, yPx(dotY)))
            }
            // Ties of a chord fan outwards; others follow the voice, or curve away
            // from the middle line so that both halves meet at a barline.
            val above = when {
                stem.heads.size > 1 -> position >= stem.heads.size / 2
                twoVoices -> stem.voice == 0
                else -> note.y <= 2
            }
            if (note.tieTo) {
                val next = plan.stems.drop(index + 1).firstOrNull { other ->
                    other.voice == stem.voice && other.heads.any { it.tieFrom && it.y == note.y }
                }
                val end = next?.let(::stemCenterPx) ?: nextStartPx
                if (end != null) drawTie(x + halfHead * 0.7f, end - halfHead * 0.7f, note.y, above)
                else drawOpenTie(x + halfHead * 0.7f, area.widthPx, note.y, above)
            }
            // Rest of a tie begun on the previous line of music.
            if (note.tieFrom && stem.start < 1e-6 && area.headerPx > 0) {
                drawOpenTie(x - halfHead * 0.7f, x - 2.2f * spacePx, note.y, above)
            }
        }
        if (stem.rolled) drawRoll(leftPx - (0.5f + stem.accidentalColumns) * spacePx, stem.top - 0.5, stem.bottom + 0.5)
        stem.ornament?.let { ornament ->
            val sign = when (ornament) {
                Ornament.TRILL -> MusicGlyph.Trill
                Ornament.UPPER_MORDENT -> MusicGlyph.UpperMordent
                Ornament.LOWER_MORDENT -> MusicGlyph.LowerMordent
            }
            val y = minOf(stem.top - 0.9, if (stem.stemUp && showDetails) stem.tip - 0.4 else 0.0, -0.5)
            glyph(sign, centerPx - sign.width / 2 * spacePx, yPx(y))
        }
    }

    private fun tieY(y: Double, above: Boolean) = yPx(y) + (if (above) -0.65f else 0.65f) * spacePx

    private fun drawTie(fromPx: Float, toPx: Float, y: Double, above: Boolean) {
        val base = tieY(y, above)
        val bend = (if (above) -1 else 1) * spacePx * (0.8f + ((toPx - fromPx) / spacePx * 0.05f).coerceAtMost(0.6f))
        val middle = (fromPx + toPx) / 2
        scope.drawPath(Path().apply {
            moveTo(fromPx, base)
            quadraticTo(middle, base + bend * 1.25f, toPx, base)
            quadraticTo(middle, base + bend * 0.8f, fromPx, base)
        }, color)
    }

    /** Half of a tie broken by a line change: from the notehead to its highest point. */
    private fun drawOpenTie(headPx: Float, edgePx: Float, y: Double, above: Boolean) {
        val base = tieY(y, above)
        val bend = (if (above) -1 else 1) * spacePx * 0.55f
        val control = headPx + (edgePx - headPx) * 0.5f
        val thickness = bend * 0.32f
        scope.drawPath(Path().apply {
            moveTo(headPx, base)
            quadraticTo(control, base + bend, edgePx, base + bend)
            lineTo(edgePx, base + bend - thickness)
            quadraticTo(control, base + bend - thickness, headPx, base)
        }, color)
    }

    /** Wavy line in front of a rolled chord. */
    private fun drawRoll(x: Float, top: Double, bottom: Double) {
        val path = Path().apply {
            moveTo(x, yPx(top))
            var y = top
            var side = 1
            while (y < bottom) {
                quadraticTo(x + side * 0.45f * spacePx, yPx(y + 0.25), x, yPx(y + 0.5))
                y += 0.5
                side = -side
            }
        }
        scope.drawPath(path, color, style = Stroke(spacePx * 0.16f, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }

    private fun drawStem(stem: StaffStem) {
        val x = stemPx(stem)
        val attach = if (stem.stemUp) stem.bottom - 0.17 else stem.top + 0.17
        scope.drawLine(color, Offset(x, yPx(attach)), Offset(x, yPx(stem.tip)), STEM_WIDTH * spacePx)
        if (stem.beamed) return
        val flag = when (stem.value.flags) {
            0 -> return
            1 -> if (stem.stemUp) MusicGlyph.EighthFlagUp else MusicGlyph.EighthFlagDown
            2 -> if (stem.stemUp) MusicGlyph.SixteenthFlagUp else MusicGlyph.SixteenthFlagDown
            3 -> if (stem.stemUp) MusicGlyph.ThirtySecondFlagUp else MusicGlyph.ThirtySecondFlagDown
            else -> if (stem.stemUp) MusicGlyph.SixtyFourthFlagUp else MusicGlyph.SixtyFourthFlagDown
        }
        glyph(flag, x - STEM_WIDTH / 2 * spacePx, yPx(stem.tip))
    }

    private fun drawBeams() {
        for (beam in plan.beams) {
            val inward = if (beam.stemUp) 1 else -1
            val first = beam.members.first()
            val last = beam.members.last()
            val slope = (yPx(last.tip) - yPx(first.tip)) / (stemPx(last) - stemPx(first))
            fun beamPx(x: Float) = yPx(first.tip) + (x - stemPx(first)) * slope
            val halfStem = STEM_WIDTH / 2 * spacePx
            for (segment in beam.segments) {
                val from = stemPx(beam.members[segment.from]) - if (segment.stub < 0) spacePx else halfStem
                val to = stemPx(beam.members[segment.to]) + if (segment.stub > 0) spacePx else halfStem
                val offset = inward * segment.level * BEAM_STEP.toFloat() * spacePx
                val thickness = inward * BEAM_THICKNESS * spacePx
                scope.drawPath(Path().apply {
                    moveTo(from, beamPx(from) + offset)
                    lineTo(to, beamPx(to) + offset)
                    lineTo(to, beamPx(to) + offset + thickness)
                    lineTo(from, beamPx(from) + offset + thickness)
                    close()
                }, color)
            }
        }
    }

    private fun drawRest(rest: PlacedRest) {
        val whole = rest.fullMeasure || !rest.value.stem
        val sign = when {
            whole -> MusicGlyph.WholeRest
            !rest.value.filled -> MusicGlyph.HalfRest
            rest.value.flags == 0 -> MusicGlyph.QuarterRest
            rest.value.flags == 1 -> MusicGlyph.EighthRest
            rest.value.flags == 2 -> MusicGlyph.SixteenthRest
            rest.value.flags == 3 -> MusicGlyph.ThirtySecondRest
            else -> MusicGlyph.SixtyFourthRest
        }
        val centerPx = if (rest.fullMeasure) area.centerPx else area.xPx(rest.start)
        // Whole rests hang from the line above the middle one.
        val y = yPx(if (whole) rest.y - 1 else rest.y)
        glyph(sign, centerPx - sign.width / 2 * spacePx, y, color.copy(alpha = 0.8f))
        if (rest.value.dotted && !rest.fullMeasure) {
            scope.drawCircle(color.copy(alpha = 0.8f), spacePx * 0.2f, Offset(centerPx + (sign.width / 2 + 0.4f) * spacePx, yPx(rest.y - 0.5)))
        }
    }

    private fun drawTuplets() {
        for (tuplet in plan.tuplets) {
            val from = area.xPx(tuplet.from)
            val to = area.xPx(tuplet.to)
            val center = (from + to) / 2
            val y = yPx(tuplet.y)
            val digit = if (tuplet.number == 6) MusicGlyph.TupletSix else MusicGlyph.TupletThree
            glyph(digit, center - digit.width / 2 * spacePx, y + 0.7f * spacePx)
            if (!tuplet.bracket || abs(to - from) < 2.5f * spacePx) continue
            val hook = (if (tuplet.y < 2) 0.6f else -0.6f) * spacePx
            val halfHead = HEAD_WIDTH / 2 * spacePx
            val hole = 0.9f * spacePx
            scope.drawPath(Path().apply {
                moveTo(from - halfHead, y + hook)
                lineTo(from - halfHead, y)
                lineTo(center - hole, y)
                moveTo(center + hole, y)
                lineTo(to + halfHead, y)
                lineTo(to + halfHead, y + hook)
            }, color, style = Stroke(STEM_WIDTH * spacePx))
        }
    }
}
