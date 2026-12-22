package com.tobietheunknown.pianoteacher.utils

import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.sqrt

/*
 * Engraving decisions, independent of Compose and pixels.
 *
 * engraveSong() decides what is written (clefs, stems, beams, ties, rests,
 * collisions) and breakIntoSystems() how measures share a line. All lengths are
 * in staff spaces, the distance between two staff lines. Heights are measured
 * from the top line (0) down to the bottom line (4).
 */

private const val EPS = 1e-6
private const val STEM = 3.25
private const val MIN_BEAMED_STEM = 2.5
/** Distance between two beams, or two flags, of the same stem. */
const val BEAM_STEP = 0.75
private val STANDARD_VALUES = listOf(4.0, 3.0, 2.0, 1.5, 1.0, 0.75, 0.5, 0.375, 0.25, 0.125, 0.0625)

enum class ClefMode { STANDARD, TREBLE_X2, AUTO }

/** Clef with the diatonic positions (C4 = 35) of its outer staff lines. */
enum class Clef(val bottomLine: Int, val topLine: Int) { TREBLE(37, 45), BASS(25, 33) }

/** How a duration looks: notehead, stem, flags (1 = eighth, 2 = sixteenth…), dot. */
data class NoteValue(val filled: Boolean, val stem: Boolean, val flags: Int, val dotted: Boolean)

/** Nearest plain or dotted note value for a duration in quarter notes. */
fun classifyDuration(durationBeats: Double): NoteValue {
    val duration = if (durationBeats > 0.0) durationBeats else 1.0
    var best = NoteValue(filled = true, stem = true, flags = 0, dotted = false)
    var bestError = Double.POSITIVE_INFINITY
    var base = 4.0
    for (power in -2..5) { // whole note to 128th
        for (dotted in listOf(false, true)) {
            val value = if (dotted) base * 1.5 else base
            val error = abs(duration - value) / value
            if (error < bestError) {
                bestError = error
                best = NoteValue(filled = power >= 0, stem = power > -2, flags = maxOf(0, power), dotted = dotted)
            }
        }
        base /= 2
    }
    return best
}

data class Meter(val numerator: Int = 4, val denominator: Int = 4) {
    val compound get() = denominator == 8 && numerator > 3 && numerator % 3 == 0
    /** Length of the felt pulse in quarter notes: a dotted quarter in 6/8. */
    val pulse get() = 4.0 / denominator * if (compound) 3 else 1
    val beatsPerMeasure get() = numerator * 4.0 / denominator
}

class StaffHead(
    val y: Double,
    val value: NoteValue,
    val tieFrom: Boolean,
    val tieTo: Boolean,
    /** "♯", "♭", "♮" or null. */
    val accidental: String?,
) {
    /** 0 is the column closest to the notes. */
    var accidentalColumn = 0; internal set
    /** Side of the stem a second is pushed to: -1, 0 or 1. */
    var side = 0; internal set
}

/** Notes sharing one stem. Heads run from bottom to top. */
class StaffStem(
    val voice: Int,
    val start: Double,
    val duration: Double,
    val value: NoteValue,
    val ternary: Boolean,
    val rolled: Boolean,
    val ornament: Ornament?,
    val heads: List<StaffHead>,
) {
    val top = heads.last().y
    val bottom = heads.first().y
    var stemUp = true; internal set
    /** Free end of the stem. */
    var tip = 0.0; internal set
    var beamed = false; internal set
    /** True when the stem steps aside for the other voice. */
    var shifted = false; internal set
    val accidentalColumns get() = if (heads.any { it.accidental != null }) heads.maxOf { it.accidentalColumn } + 1 else 0
}

/** One beam level between two members; [stub] is -1 or 1 for a lone short note. */
data class BeamSegment(val level: Int, val from: Int, val to: Int, val stub: Int = 0)
class Beam(val members: List<StaffStem>, val stemUp: Boolean, val segments: List<BeamSegment>)
class PlacedRest(val start: Double, val fullMeasure: Boolean, val y: Double, val value: NoteValue)
class Tuplet(val from: Double, val to: Double, val y: Double, val number: Int, val bracket: Boolean)

/** Everything written on one staff during one measure. */
class StaffPlan(
    val clef: Clef,
    val stems: List<StaffStem>,
    val beams: List<Beam>,
    val rests: List<PlacedRest>,
    val tuplets: List<Tuplet>,
    /** Highest and lowest points reached, for the staff spacing. */
    val top: Double,
    val bottom: Double,
)

/**
 * Horizontal positions of a measure. Short notes get more room than their share
 * of time, as in printed music. [position] maps beats to 0..1 of the note area.
 */
class MeasureSpacing internal constructor(private val beats: DoubleArray, private val offsets: DoubleArray, val lead: Double) {
    /** Comfortable width of the note area. */
    val width get() = offsets.last()

    fun position(beat: Double): Double {
        if (beat <= beats.first()) return 0.0
        for (i in 1 until beats.size) {
            if (beat > beats[i]) continue
            val share = (beat - beats[i - 1]) / (beats[i] - beats[i - 1])
            return (offsets[i - 1] + share * (offsets[i] - offsets[i - 1])) / width
        }
        return 1.0
    }
}

class EngravedMeasure(
    val upper: StaffPlan,
    val lower: StaffPlan,
    val spacing: MeasureSpacing,
    /** Clefs announced before the closing barline, null when unchanged. */
    val nextUpperClef: Clef?,
    val nextLowerClef: Clef?,
    val upperShift: Int,
    val lowerShift: Int,
) {
    /** Room before the first notes and after the last ones. */
    val leftPadding get() = 1.7 + spacing.lead
    val rightPadding get() = if (nextUpperClef != null || nextLowerClef != null) 2.6 else 0.4

    /**
     * True when single flagged notes clutter the measure, with more than one per
     * beat. Beamed notes take much less room to the eye, however many they are.
     */
    fun isCrowded(beatsPerMeasure: Double) =
        (upper.stems + lower.stems).count { it.value.flags > 0 && !it.beamed } > beatsPerMeasure
}

/** A line of measures. Widths are in staff spaces and exclude the header. */
class StaffSystem(
    val firstMeasure: Int,
    val widths: List<Double>,
    val above: Double,
    val gap: Double,
    val below: Double,
) {
    val lastMeasure get() = firstMeasure + widths.size - 1
    val height get() = above + 4 + gap + 4 + below
}

/**
 * Split a duration into tied standard values, cut at the next pulse. A long note
 * struck just before the pulse shows its main value first: 2.25 beats from 0.75
 * become a half tied to a sixteenth, so the attack does not look like a short note.
 */
fun splitDuration(start: Double, duration: Double, pulse: Double = 1.0): List<Double> {
    val standard = STANDARD_VALUES.any { abs(it - duration) < EPS }
    val onPulse = isMultiple(start, pulse)
    val toPulse = (floor(start / pulse + EPS) + 1) * pulse - start
    val crosses = duration > toPulse + EPS
    val offbeat = isMultiple(start, pulse / 2)
    // Familiar syncopations stay whole: off-beat quarters and halves, and short
    // values that do not hide the middle of the measure.
    val familiar = (offbeat && duration <= 2 * pulse + EPS) ||
        floor(start / (2 * pulse) + EPS) == floor((start + duration - 2 * EPS) / (2 * pulse))
    if (standard && (onPulse || !crosses || familiar)) return listOf(duration)
    if (!onPulse && crosses) {
        val atPulse = listOf(toPulse) + splitDuration(start + toPulse, duration - toPulse, pulse)
        val held = listOf(2 * pulse, pulse).firstOrNull { it < duration - EPS && it in STANDARD_VALUES }
        if (held == null || (offbeat && held < 2 * pulse)) return atPulse
        val heldFirst = listOf(held) + splitDuration(start + held, duration - held, pulse)
        return if (heldFirst.size < atPulse.size + (if (offbeat) 0 else 1)) heldFirst else atPulse
    }
    val largest = STANDARD_VALUES.firstOrNull { it <= duration + EPS }
    // Triplet values and expressive leftovers have no binary spelling.
    if (largest == null || duration - largest < EPS || !isMultiple(duration, 1.0 / 16)) return listOf(duration)
    return listOf(largest) + splitDuration(start + largest, duration - largest, pulse)
}

/** Eighths are beamed by half measure in 4/4 and by whole measure in 2/4 and 3/4. */
private fun beamGroups(stems: List<StaffStem>, meter: Meter): List<List<StaffStem>> {
    val items = stems.map { BeamItem(it.start, it.duration, it.value.flags, it.voice) }
    val groups = computeBeamGroups(items, meter.numerator, meter.denominator).map { group -> group.map { stems[it] } }
    if (meter.denominator != 4 || meter.numerator !in 2..4) return groups
    val span = if (meter.numerator == 3) 3.0 else 2.0
    fun joinable(group: List<StaffStem>) = group.all { it.value.flags == 1 && !it.ternary }
    val out = mutableListOf<List<StaffStem>>()
    for (voiceGroups in groups.groupBy { it.first().voice }.values) {
        var previous: List<StaffStem>? = null
        for (group in voiceGroups) {
            val joins = previous != null && joinable(previous) && joinable(group) &&
                abs(previous.last().start + previous.last().duration - group.first().start) < EPS &&
                floor(previous.first().start / span + EPS) == floor(group.first().start / span + EPS)
            if (joins) out.removeAt(out.lastIndex)
            previous = if (joins) previous!! + group else group
            out += previous
        }
    }
    return out
}

/** Give each accidental of a chord its own column when signs would touch. */
private fun placeAccidentals(heads: List<StaffHead>) {
    val columns = mutableListOf<Double>()
    for (head in heads.asReversed()) {
        if (head.accidental == null) continue
        val free = columns.indexOfFirst { head.y - it >= 3 }
        head.accidentalColumn = if (free >= 0) free else columns.size
        if (free >= 0) columns[free] = head.y else columns += head.y
    }
}

/** Notes a second apart cannot share a side of the stem. */
private fun displaceSeconds(stem: StaffStem) {
    val ordered = if (stem.stemUp) stem.heads else stem.heads.asReversed()
    for (i in 1 until ordered.size) {
        val previous = ordered[i - 1]
        if (previous.side == 0 && abs(previous.y - ordered[i].y) < 0.75) ordered[i].side = if (stem.stemUp) 1 else -1
    }
}

private fun planBeam(members: List<StaffStem>, up: Boolean, position: (Double) -> Double): Beam {
    val sign = if (up) -1 else 1
    fun headY(stem: StaffStem) = if (up) stem.top else stem.bottom
    val first = members.first()
    val last = members.last()
    // Lean with the outer notes, but stay flat when an inner note sticks out.
    val outer = if (up) minOf(headY(first), headY(last)) else maxOf(headY(first), headY(last))
    val flat = members.subList(1, members.size - 1).any { sign * (headY(it) - outer) >= 0 }
    val limit = if (members.size > 2) 1.0 else 0.5
    val slope = if (flat) 0.0 else ((headY(last) - headY(first)) * 0.5).coerceIn(-limit, limit)
    val from = position(first.start)
    val span = position(last.start) - from
    fun lean(stem: StaffStem) = slope * (position(stem.start) - from) / span
    val flags = members.maxOf { it.value.flags }
    val minimum = MIN_BEAMED_STEM + (flags - 1) * BEAM_STEP * 0.75
    val needed = members.map { headY(it) + sign * minimum - lean(it) }
    // Beams of notes on ledger lines reach the middle line.
    val reach = 2 - if (up) maxOf(0.0, slope) else minOf(0.0, slope)
    val origin = if (up) minOf(needed.min(), reach) else maxOf(needed.max(), reach)
    for (stem in members) {
        stem.beamed = true
        stem.stemUp = up
        stem.tip = origin + lean(stem)
    }
    // Lower-level beams: runs of neighbours, or a stub for an isolated note.
    val segments = mutableListOf(BeamSegment(0, 0, members.lastIndex))
    for (level in 1 until flags) {
        var i = 0
        while (i < members.size) {
            if (members[i].value.flags <= level) { i++; continue }
            var to = i
            while (to < members.lastIndex && members[to + 1].value.flags > level) to++
            // A stub points into the beat the short note completes.
            val pointsBack = i > 0 && (i == members.lastIndex || !isMultiple(members[i].start, members[i].duration * 2))
            segments += BeamSegment(level, i, to, if (to > i) 0 else if (pointsBack) -1 else 1)
            i = to + 1
        }
    }
    return Beam(members, up, segments)
}

/** Two voices striking the same spot: shift the lower one aside. */
private fun separateVoices(stems: List<StaffStem>) {
    for (stem in stems) {
        if (stem.voice == 0) continue
        val upper = stems.firstOrNull { it.voice == 0 && abs(it.start - stem.start) < EPS } ?: continue
        stem.shifted = stem.heads.any { a ->
            upper.heads.any { b ->
                val distance = abs(a.y - b.y)
                val canShare = distance == 0.0 && a.value.filled == b.value.filled && a.value.dotted == b.value.dotted
                distance < 0.75 && !canShare
            }
        }
    }
}

private fun planTuplets(stems: List<StaffStem>, meter: Meter): List<Tuplet> =
    stems.filter { it.ternary }
        .groupBy { it.voice to floor(it.start / meter.pulse + EPS) }.values
        .filter { group -> group.any { !isMultiple(it.duration, 1.0 / 16) } }
        .map { group ->
            val above = group.first().stemUp
            val y = if (above) group.minOf { minOf(it.top, it.tip) } - 1 else group.maxOf { maxOf(it.bottom, it.tip) } + 1
            Tuplet(group.first().start, group.last().start, y, if (group.size > 4) 6 else 3, group.any { !it.beamed })
        }

/** What is written on a staff, before horizontal spacing decides the beams. */
private class StaffDraft(val clef: Clef, val stems: List<StaffStem>, val rests: List<PlacedRest>, val twoVoices: Boolean)

private fun draftStaff(
    notes: List<StaffDisplayNote>, clef: Clef, meter: Meter, key: KeySignature?, octaveShift: Int,
): StaffDraft {
    val voices = buildStaffVoices(notes, meter.beatsPerMeasure)
    class Piece(val voice: Int, val start: Double, val duration: Double, val chord: StaffChord, val first: Boolean, val last: Boolean)
    val pieces = voices.flatMap { voice ->
        voice.chords.flatMap { chord ->
            var start = chord.startTime
            val lengths = splitDuration(start, chord.duration, meter.pulse)
            lengths.mapIndexed { i, length ->
                Piece(voice.index, start, length, chord, i == 0, i == lengths.lastIndex).also { start += length }
            }
        }
    }.sortedWith(compareBy<Piece> { it.start }.thenBy { it.voice })

    val accidentals = AccidentalState(key)
    val stems = pieces.map { piece ->
        // A triplet eighth lasts a third of a beat but looks like an eighth.
        val triplet = !meter.compound && !isMultiple(piece.duration, 1.0 / 16)
        val value = classifyDuration(if (triplet) piece.duration * 1.5 else piece.duration)
        val fresh = piece.chord.notes.filter { piece.first && !it.tieFromPrevious }
        StaffStem(
            voice = piece.voice, start = piece.start, duration = piece.duration, value = value,
            ternary = !meter.compound && piece.chord.notes.any { it.ternary },
            rolled = fresh.any { it.rolled },
            ornament = fresh.firstNotNullOfOrNull { it.ornament },
            heads = piece.chord.notes.map { display ->
                val spelled = spellMidiForStaff(display.note.pitch, key, key?.useFlats ?: false)
                val tieFrom = !piece.first || display.tieFromPrevious
                StaffHead(
                    y = (clef.topLine - spelled.diatonic - octaveShift) / 2.0,
                    value = value,
                    tieFrom = tieFrom,
                    tieTo = !piece.last || display.tieToNext,
                    // A tied note is not struck again: its accidental still holds.
                    accidental = if (tieFrom) null else accidentals.next(spelled),
                )
            }.sortedByDescending { it.y },
        ).also { placeAccidentals(it.heads) }
    }
    // The upper voice carries the rests; repeating them below only adds clutter.
    val rests = splitStaffRests(voices.firstOrNull()?.rests.orEmpty(), meter.numerator, meter.denominator)
        .filter { it.notatable }
        .map { PlacedRest(it.startTime, it.fullMeasure, if (voices.size > 1) 0.0 else 2.0, classifyDuration(it.duration)) }
    return StaffDraft(clef, stems, rests, voices.size > 1)
}

private fun finishStaff(draft: StaffDraft, meter: Meter, position: (Double) -> Double): StaffPlan {
    val stems = draft.stems
    // One voice: stems point toward the middle line. Two: upper up, lower down.
    fun pointsUp(members: List<StaffStem>): Boolean {
        if (draft.twoVoices) return members.first().voice == 0
        val below = members.maxOf { it.bottom } - 2
        val above = 2 - members.minOf { it.top }
        if (abs(below - above) > EPS) return below > above
        // Outer notes equally far from the middle line: the majority decides.
        return members.flatMap { it.heads }.sumOf { it.y - 2 } > EPS
    }
    val beams = beamGroups(stems.filter { it.value.flags > 0 }, meter).filter { it.size > 1 }
        .map { planBeam(it, pointsUp(it), position) }
    for (stem in stems) {
        if (!stem.beamed) {
            // Whole notes have no stem; their seconds are set as if it pointed up.
            stem.stemUp = !stem.value.stem || pointsUp(listOf(stem))
            val length = STEM + maxOf(0, stem.value.flags - 2) * BEAM_STEP
            // Stems of notes on ledger lines reach the middle line.
            stem.tip = if (stem.stemUp) minOf(stem.top - length, 2.0) else maxOf(stem.bottom + length, 2.0)
        }
        displaceSeconds(stem)
    }
    separateVoices(stems)
    val tuplets = planTuplets(stems, meter)
    var top = if (draft.twoVoices && draft.rests.isNotEmpty()) -1.5 else 0.0
    var bottom = 4.0
    for (stem in stems) {
        val ornament = if (stem.ornament != null) 1.6 else 0.0
        top = minOf(top, minOf(stem.top - 0.6, if (stem.value.stem) stem.tip else 0.0) - ornament)
        bottom = maxOf(bottom, stem.bottom + 0.6, if (stem.value.stem) stem.tip else 4.0)
    }
    for (tuplet in tuplets) {
        top = minOf(top, tuplet.y - 0.8)
        bottom = maxOf(bottom, tuplet.y + 0.8)
    }
    return StaffPlan(draft.clef, stems, beams, draft.rests, tuplets, top, bottom)
}

private fun planSpacing(drafts: List<StaffDraft>, beatsPerMeasure: Double): MeasureSpacing {
    val stems = drafts.flatMap { it.stems }
    val onsets = (listOf(0.0) + stems.map { it.start } + drafts.flatMap { it.rests }.filter { !it.fullMeasure }.map { it.start })
        .filter { it < beatsPerMeasure - EPS }.sorted()
        .fold(mutableListOf<Double>()) { out, beat -> if (out.isEmpty() || beat - out.last() > EPS) out += beat; out }
    fun at(beat: Double) = stems.filter { abs(it.start - beat) < EPS }
    fun hasSecond(stem: StaffStem) = stem.heads.zipWithNext().any { (a, b) -> a.y - b.y < 0.75 }
    /** Room taken left of the notes by accidentals, rolled chord signs and seconds. */
    fun leftReach(beat: Double) = at(beat).maxOfOrNull {
        it.accidentalColumns + (if (it.rolled) 0.9 else 0.0) + if (hasSecond(it)) 1.1 else 0.0
    } ?: 0.0
    val beats = (onsets + beatsPerMeasure).toDoubleArray()
    val offsets = DoubleArray(beats.size)
    for (i in 1 until beats.size) {
        val time = beats[i] - beats[i - 1]
        val dot = if (at(beats[i - 1]).any { it.value.dotted }) 0.3 else 0.0
        val reach = if (i < beats.lastIndex) maxOf(0.0, leftReach(beats[i])) else 0.0
        offsets[i] = offsets[i - 1] + maxOf(1.5, 2.7 * sqrt(time)) + dot + reach
    }
    return MeasureSpacing(beats, offsets, maxOf(0.0, leftReach(0.0) - 0.5))
}

/**
 * Choose treble or bass clef for every measure of a hand. A clef only changes
 * when it saves clearly more ledger lines than the reader's effort is worth.
 */
fun chooseClefs(measures: List<List<Int>>, default: Clef): List<Clef> {
    val options = listOf(default, Clef.entries.first { it != default })
    val changeCost = 8.0
    fun ledgers(diatonic: Int, clef: Clef) =
        maxOf(0, Math.floorDiv(diatonic - clef.topLine, 2), Math.floorDiv(clef.bottomLine - diatonic, 2))
    class State(val cost: Double, val clef: Int, val previous: State?)
    var states = options.indices.map { State(it * changeCost / 2, it, null) }
    for (diatonics in measures) {
        states = options.indices.map { i ->
            val own = if (diatonics.isEmpty()) 0.0 else
                diatonics.sumOf { ledgers(it, options[i]) }.toDouble() / diatonics.size * minOf(4, diatonics.size)
            val from = states.minBy { it.cost + if (it.clef == i) 0.0 else changeCost }
            State(from.cost + own + if (from.clef == i) 0.0 else changeCost, i, from)
        }
    }
    val path = generateSequence(states.minBy { it.cost }) { it.previous }.map { options[it.clef] }.toList()
    return path.dropLast(1).reversed()
}

/** Octave shift (±7 or ±14 steps) that brings the median note back onto the staff. */
private fun octaveShift(diatonics: List<Int>, clef: Clef): Int {
    if (diatonics.isEmpty()) return 0
    val surplus = diatonics.sorted()[diatonics.size / 2] - (clef.bottomLine + clef.topLine) / 2
    return when {
        surplus >= 14 -> -14
        surplus >= 7 -> -7
        surplus <= -14 -> 14
        surplus <= -7 -> 7
        else -> 0
    }
}

/** Notes of one measure per staff, as returned by [sliceNotesForStaff]. */
class MeasureNotes(val upper: List<StaffDisplayNote>, val lower: List<StaffDisplayNote>)

/** Engrave a whole song, so that clefs and octave shifts stay consistent. */
fun engraveSong(measures: List<MeasureNotes>, meter: Meter, key: KeySignature?, clefMode: ClefMode): List<EngravedMeasure> {
    val useFlats = key?.useFlats ?: false
    class Hand(val notes: List<List<StaffDisplayNote>>, default: Clef) {
        private val diatonics = notes.map { list -> list.map { spellMidiForStaff(it.note.pitch, key, useFlats).diatonic } }
        val clefs = if (clefMode == ClefMode.AUTO) chooseClefs(diatonics, default) else diatonics.map { default }
        private val shift = octaveShift(diatonics.filterIndexed { i, _ -> clefs[i] == default }.flatten(), default)
        val shifts = clefs.map { if (it == default) shift else 0 }
    }
    val upper = Hand(measures.map { it.upper }, Clef.TREBLE)
    val lower = Hand(measures.map { it.lower }, if (clefMode == ClefMode.TREBLE_X2) Clef.TREBLE else Clef.BASS)
    return measures.indices.map { i ->
        val drafts = listOf(upper, lower).map { draftStaff(it.notes[i], it.clefs[i], meter, key, it.shifts[i]) }
        val spacing = planSpacing(drafts, meter.beatsPerMeasure)
        val (upperPlan, lowerPlan) = drafts.map { finishStaff(it, meter, spacing::position) }
        fun next(hand: Hand) = hand.clefs.getOrNull(i + 1)?.takeIf { it != hand.clefs[i] }
        EngravedMeasure(upperPlan, lowerPlan, spacing, next(upper), next(lower), upper.shifts[i], lower.shifts[i])
    }
}

/**
 * Fill lines of [width] staff spaces with as many measures as read comfortably.
 * Within a line, measures with more notes get more room. The staves move apart
 * just enough that notes, stems and beams of one never reach the other.
 * With [exact], every line holds [maxMeasures] however tight.
 * Otherwise notes may stand up to [tightness] times closer than is comfortable,
 * and lines of four are only made of measures that are all [fourAllowed].
 */
fun breakIntoSystems(
    measures: List<EngravedMeasure>,
    width: Double,
    firstHeader: Double,
    header: Double,
    maxMeasures: Int,
    exact: Boolean = false,
    tightness: Double = 1.0,
    fourAllowed: (EngravedMeasure) -> Boolean = { true },
): List<StaffSystem> {
    val systems = mutableListOf<StaffSystem>()
    var from = 0
    while (from < measures.size) {
        val available = width - if (from == 0) firstHeader else header
        var count = 0
        var needed = 0.0
        while (from + count < measures.size && count < maxMeasures) {
            val next = measures[from + count]
            needed += next.leftPadding + next.spacing.width + next.rightPadding
            if (count > 0 && needed > available * tightness && !exact) break
            count++
        }
        // Lines hold 1, 2 or 4 measures: three break the four-bar phrasing.
        if (count == 3) count = 2
        if (count == 4 && !measures.subList(from, from + 4).all(fourAllowed)) count = 2
        val line = measures.subList(from, from + count)
        val padding = line.sumOf { it.leftPadding + it.rightPadding }
        var stretch = (available - padding) / line.sumOf { it.spacing.width }
        // A short last line keeps a natural spacing instead of filling the width.
        if (from + count == measures.size) stretch = minOf(stretch, 1.6)
        val shiftLabels = if (line.any { it.upperShift < 0 }) 2.4 else 1.0
        systems += StaffSystem(
            firstMeasure = from,
            widths = line.map { it.leftPadding + it.spacing.width * stretch + it.rightPadding },
            above = maxOf(shiftLabels, line.maxOf { 0.4 - it.upper.top }),
            gap = maxOf(3.5, line.maxOf { it.upper.bottom - 4 - it.lower.top + 0.6 }),
            below = maxOf(if (line.any { it.lowerShift > 0 }) 2.4 else 1.0, line.maxOf { it.lower.bottom - 4 + 0.4 }),
        )
        from += count
    }
    return systems
}

/** Staff spaces a line needs so that none of the lines of [perLine] measures gets cramped. */
fun comfortableWidth(measures: List<EngravedMeasure>, firstHeader: Double, header: Double, perLine: Int): Double =
    measures.chunked(perLine).withIndex().maxOfOrNull { (i, line) ->
        (if (i == 0) firstHeader else header) + line.sumOf { it.leftPadding + it.spacing.width + it.rightPadding }
    } ?: 0.0
