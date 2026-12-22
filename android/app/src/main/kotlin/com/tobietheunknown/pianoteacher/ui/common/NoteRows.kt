package com.tobietheunknown.pianoteacher.ui.common

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.IntrinsicMeasurable
import androidx.compose.ui.layout.IntrinsicMeasureScope
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.MeasurePolicy
import androidx.compose.ui.layout.MeasureResult
import androidx.compose.ui.layout.MeasureScope
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.BaselineShift
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.sp
import com.tobietheunknown.pianoteacher.utils.KeySignature
import com.tobietheunknown.pianoteacher.utils.NoteGroup
import com.tobietheunknown.pianoteacher.utils.RepeatedMotif
import com.tobietheunknown.pianoteacher.utils.midiToFrench

/**
 * The notes of one hand, in playing order. One pill per gesture: a chord is a
 * single pill read from bottom to top, "≀" marks a rolled chord. A repeated
 * motif is written once, followed by ×N. [inline] puts the rows one after the
 * other, for narrow strips.
 */
@Composable
fun NoteRows(
    rows: List<RepeatedMotif>,
    tone: Color,
    keySignature: KeySignature?,
    modifier: Modifier = Modifier,
    showOctaves: Boolean = false,
    fontSize: TextUnit = 10.sp,
    inline: Boolean = false,
) {
    val ambiguous = remember(rows) { pitchesSharingAName(rows) }
    val content = @Composable { row: RepeatedMotif ->
        row.groups.forEach { group -> NotePill(group, tone, keySignature, showOctaves, ambiguous, fontSize) }
        if (row.repetitions > 1) Text("×${row.repetitions}", color = tone, fontSize = fontSize, fontWeight = FontWeight.Bold)
    }
    if (inline) {
        WrapRow(3.dp, modifier) {
            rows.forEachIndexed { i, row ->
                if (i > 0) Text("·", color = tone.copy(alpha = 0.6f), fontSize = fontSize, fontWeight = FontWeight.Bold)
                content(row)
            }
        }
    } else {
        Column(modifier, verticalArrangement = Arrangement.spacedBy(3.dp)) {
            rows.forEach { row -> WrapRow(3.dp) { content(row) } }
        }
    }
}

/** Same name on different keys, as in "sol ré sol": the octave must be shown. */
private fun pitchesSharingAName(rows: List<RepeatedMotif>): Set<Int> {
    val pitches = rows.flatMap { row -> row.groups.flatMap { group -> group.notes.map { it.pitch } } }.toSet()
    return pitches.filterTo(mutableSetOf()) { pitch -> pitches.any { it != pitch && it % 12 == pitch % 12 } }
}

@Composable
private fun NotePill(
    group: NoteGroup, tone: Color, keySignature: KeySignature?, showOctaves: Boolean, ambiguous: Set<Int>, fontSize: TextUnit,
) {
    val label = remember(group, tone, keySignature, showOctaves, ambiguous) {
        buildAnnotatedString {
            if (group.rolled) append("≀ ")
            group.notes.forEachIndexed { i, note ->
                if (i > 0) withStyle(SpanStyle(color = tone.copy(alpha = 0.55f))) { append(" + ") }
                val name = midiToFrench(note.pitch, showOctave = false, keySignature = keySignature)
                append(name)
                val octave = midiToFrench(note.pitch, showOctave = true, keySignature = keySignature).removePrefix(name)
                if (showOctaves) append(octave)
                else if (note.pitch in ambiguous) {
                    withStyle(SpanStyle(fontSize = 0.72.em, baselineShift = BaselineShift(-0.2f))) { append(octave) }
                }
            }
        }
    }
    Text(
        label, color = tone, fontSize = fontSize, fontWeight = FontWeight.Bold,
        modifier = Modifier
            .clip(RoundedCornerShape(4.dp))
            .background(tone.copy(alpha = 0.18f))
            .border(1.dp, tone.copy(alpha = 0.5f), RoundedCornerShape(4.dp))
            .then(if (group.rolled) Modifier.semantics { contentDescription = "Accord arpégé ${label.text.drop(2)}" } else Modifier)
            .padding(horizontal = 5.dp, vertical = 1.dp),
    )
}

/**
 * Left-to-right flow whose intrinsic height is exact. Cards of a row share the
 * height of the tallest one, and FlowRow underestimates it when pills wrap.
 */
@Composable
fun WrapRow(spacing: Dp, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val policy = remember(spacing) {
        object : MeasurePolicy {
            override fun MeasureScope.measure(measurables: List<Measurable>, constraints: Constraints): MeasureResult {
                val gap = spacing.roundToPx()
                val pills = measurables.map { it.measure(Constraints(maxWidth = constraints.maxWidth)) }
                val spots = flow(pills.map { it.width to it.height }, constraints.maxWidth, gap)
                val width = pills.indices.maxOfOrNull { spots[it].first + pills[it].width } ?: 0
                val height = pills.indices.maxOfOrNull { spots[it].second + pills[it].height } ?: 0
                return layout(constraints.constrainWidth(width), constraints.constrainHeight(height)) {
                    pills.forEachIndexed { i, pill -> pill.placeRelative(spots[i].first, spots[i].second) }
                }
            }

            override fun IntrinsicMeasureScope.minIntrinsicHeight(measurables: List<IntrinsicMeasurable>, width: Int): Int {
                val sizes = measurables.map {
                    val pillWidth = it.maxIntrinsicWidth(Constraints.Infinity).coerceAtMost(width)
                    pillWidth to it.maxIntrinsicHeight(pillWidth)
                }
                val spots = flow(sizes, width, spacing.roundToPx())
                return sizes.indices.maxOfOrNull { spots[it].second + sizes[it].second } ?: 0
            }

            override fun IntrinsicMeasureScope.maxIntrinsicHeight(measurables: List<IntrinsicMeasurable>, width: Int): Int =
                minIntrinsicHeight(measurables, width)
        }
    }
    Layout(content, modifier, measurePolicy = policy)
}

/** Top-left corner of each (width, height), wrapping to a new line when [maxWidth] is reached. */
private fun flow(sizes: List<Pair<Int, Int>>, maxWidth: Int, gap: Int): List<Pair<Int, Int>> {
    var x = 0
    var y = 0
    var lineHeight = 0
    return sizes.map { (width, height) ->
        if (x > 0 && x + width > maxWidth) {
            x = 0
            y += lineHeight + gap
            lineHeight = 0
        }
        (x to y).also {
            x += width + gap
            lineHeight = maxOf(lineHeight, height)
        }
    }
}
