package com.tobietheunknown.pianoteacher.ui.learning

import android.content.Context
import android.graphics.pdf.PdfDocument
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.inset
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.font.createFontFamilyResolver
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.tobietheunknown.pianoteacher.data.model.Song
import com.tobietheunknown.pianoteacher.utils.EngravedMeasure
import com.tobietheunknown.pianoteacher.utils.KeySignature
import com.tobietheunknown.pianoteacher.utils.StaffSystem
import com.tobietheunknown.pianoteacher.utils.breakIntoSystems
import com.tobietheunknown.pianoteacher.utils.paginate
import java.io.OutputStream
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/*
 * The score on A4 pages. It is drawn by the same code as on screen, straight
 * into the PDF: everything stays sharp at any zoom, and no web page or font has
 * to be converted.
 */

// PDF lengths are in points, 1/72 inch.
private const val PAGE_WIDTH = 595
private const val PAGE_HEIGHT = 842
private const val MARGIN = 40f
private const val FOOTER = 16f
private const val SYSTEM_GAP = 12f

/** Distance between two staff lines: 1.7 mm, as in printed piano music. */
private const val STAFF_SPACE = 4.8f

// The score is drawn as on a phone, where a staff space is 9 dp, then reduced.
private val LINE_SPACING = 9.dp
private val DENSITY = Density(STAFF_SPACE / LINE_SPACING.value)

private val PAPER_INK = ScoreInk(
    staffLine = Color(0xFF555555),
    ledgerLine = Color(0xFF555555),
    symbol = Color.Black,
    bar = Color(0xFF333333),
    text = Color(0xFF666666),
    upper = Color.Black,
    lower = Color.Black,
)

/**
 * Writes [score] as a PDF. The pages are drawn on the main thread, one at a time:
 * Compose draws all text through one shared canvas, so text drawn elsewhere could
 * swap places with the text of the screen.
 */
suspend fun writeScorePdf(context: Context, song: Song, score: List<EngravedMeasure>, key: KeySignature?, output: OutputStream) {
    val meter = song.meter
    val systems = breakIntoSystems(
        score,
        width = ((PAGE_WIDTH - 2 * MARGIN) / STAFF_SPACE).toDouble(),
        firstHeader = sheetHeaderWidth(key, meter),
        header = sheetHeaderWidth(key, null),
        maxMeasures = 4,
        // Print is sharper than a screen: lines may be a little tighter.
        tightness = 1.12,
        fourAllowed = { !it.isCrowded(meter.beatsPerMeasure) },
    )
    val textMeasurer = TextMeasurer(createFontFamilyResolver(context), DENSITY, LayoutDirection.Ltr)
    val heading = withContext(Dispatchers.Main) { Heading(textMeasurer, song) }
    val pageHeight = PAGE_HEIGHT - 2 * MARGIN - FOOTER
    val pages = paginate(systems.map(::systemHeight), pageHeight - heading.height, pageHeight, SYSTEM_GAP)

    val document = PdfDocument()
    try {
        pages.forEachIndexed { index, lines ->
            withContext(Dispatchers.Main) {
                val page = document.startPage(PdfDocument.PageInfo.Builder(PAGE_WIDTH, PAGE_HEIGHT, index + 1).create())
                val pageSize = Size(PAGE_WIDTH.toFloat(), PAGE_HEIGHT.toFloat())
                CanvasDrawScope().draw(DENSITY, LayoutDirection.Ltr, Canvas(page.canvas), pageSize) {
                    var top = MARGIN
                    if (index == 0) {
                        heading.draw(this)
                        top += heading.height
                    }
                    for (line in lines) {
                        val system = systems[line]
                        var left = MARGIN
                        system.widths.forEachIndexed { position, spaces ->
                            val header = if (position == 0) sheetHeaderWidth(key, meter.takeIf { system.firstMeasure == 0 }) else 0.0
                            val width = (header + spaces).toFloat() * STAFF_SPACE
                            inset(left, top, size.width - left - width, size.height - top - systemHeight(system)) {
                                drawMeasure(score, system, position, LINE_SPACING, key, meter, showDetails = true, PAPER_INK, textMeasurer)
                            }
                            left += width
                        }
                        top += systemHeight(system) + SYSTEM_GAP
                    }
                    if (pages.size > 1) {
                        val number = textMeasurer.line("${index + 1} / ${pages.size}", 9f, align = TextAlign.Center)
                        drawText(number, PAPER_INK.text, Offset(MARGIN, PAGE_HEIGHT - MARGIN - number.size.height))
                    }
                }
                document.finishPage(page)
            }
        }
        withContext(Dispatchers.IO) { document.writeTo(output) }
    } finally {
        document.close()
    }
}

private fun systemHeight(system: StaffSystem) =
    with(DENSITY) { MEASURE_NUMBER_HEIGHT.toPx() } + system.height.toFloat() * STAFF_SPACE

/** Text as wide as the page, [points] high. */
private fun TextMeasurer.line(text: String, points: Float, weight: FontWeight = FontWeight.Normal, align: TextAlign = TextAlign.Left, lines: Int = 1) =
    measure(
        text,
        TextStyle(fontSize = with(DENSITY) { points.toSp() }, fontWeight = weight, textAlign = align),
        overflow = TextOverflow.Ellipsis,
        maxLines = lines,
        constraints = Constraints.fixedWidth((PAGE_WIDTH - 2 * MARGIN).toInt()),
    )

/** Title, tempo and artist, above the first line of music. */
private class Heading(measurer: TextMeasurer, song: Song) {
    private val title = measurer.line(song.title.ifBlank { "Sans titre" }, 20f, FontWeight.Bold, TextAlign.Center, lines = 2)
    private val tempo = measurer.line("= ${song.tempo}", 11f)
    private val artist = measurer.line(song.artist, 11f, align = TextAlign.Right)
    private val secondRow = title.size.height + 10f
    val height = secondRow + tempo.size.height + 8f

    fun draw(scope: DrawScope) = with(scope) {
        val rowTop = MARGIN + secondRow
        drawText(title, Color.Black, Offset(MARGIN, MARGIN))
        drawText(artist, Color.Black, Offset(MARGIN, rowTop))
        // The quarter note of the tempo mark, a little smaller than on the staff.
        val space = STAFF_SPACE * 0.8f
        val baseline = rowTop + tempo.firstBaseline
        val head = MusicGlyph.BlackHead
        withTransform({
            translate(MARGIN, baseline - space / 2)
            scale(space, space, Offset.Zero)
        }) { drawPath(head.path, Color.Black) }
        val stem = MARGIN + (head.width - 0.06f) * space
        drawLine(Color.Black, Offset(stem, baseline - space * 0.67f), Offset(stem, baseline - space * 3.6f), 0.12f * space)
        drawText(tempo, Color.Black, Offset(MARGIN + 2f * space, rowTop))
    }
}
