package com.tobietheunknown.pianoteacher.utils

import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.roundToInt

/** A stretch of one hand in a measure: a chord known by its name, or notes. */
sealed class HandPart {
    data class Chord(val label: String, val repetitions: Int = 1) : HandPart()
    data class Notes(val rows: List<RepeatedMotif>) : HandPart()
}

// Playing a hair early must not move a note to the previous beat.
private const val EARLY = 0.05
private val ADDED_TONE = Regex("add|sus")

private fun NoteGroup.pitches() = notes.map { it.pitch }
private fun List<Int>.pitchClasses() = map { it % 12 }.toSet()
private val NoteGroup.isBlock get() = pitches().pitchClasses().size >= 3

/** [exact]: no foreign or missing tone. */
private data class NamedChord(val label: String, val quality: String, val exact: Boolean)

private fun nameChord(pitches: List<Int>, key: KeySignature?): NamedChord? {
    val sorted = pitches.sorted()
    val bass = sorted.first() % 12
    fun found(chord: ChordDetectionResult, exact: Boolean) =
        NamedChord(formatArpeggioBadge(chord, bass, key), chord.quality, exact)
    fun exactWithout(pitchClass: Int) =
        identifyChordWithTolerance(sorted.filter { it % 12 != pitchClass }, key)?.takeIf { !it.altered }?.chord

    val direct = identifyChordWithTolerance(sorted, key)
    if (direct != null && !direct.altered) return found(direct.chord, true)
    // A bass outside the chord is a slash chord: do + sol sib ré = Sol/Do.
    exactWithout(bass)?.takeIf { !ADDED_TONE.containsMatchIn(it.quality) }?.let { return found(it, true) }
    // One passing note over a plain triad.
    for (pitchClass in sorted.pitchClasses()) {
        val triad = exactWithout(pitchClass) ?: continue
        val count = sorted.count { it % 12 == pitchClass }
        if (triad.quality in listOf("Maj", "min") && count <= sorted.size / 4.0) return found(triad, false)
    }
    return direct?.let { found(it.chord, false) }
}

/** Root and fifth without a third, the root at the bottom: "Sol 5". */
private fun namePowerChord(pitches: List<Int>, key: KeySignature?): NamedChord? {
    val bass = pitches.min() % 12
    if (pitches.size < 3 || pitches.pitchClasses() != setOf(bass, (bass + 7) % 12)) return null
    return NamedChord("${noteLabelForPitchClass(bass, key)} 5", "5", true)
}

/** The chord played by these groups together, struck or broken, or null. */
private fun chordOf(groups: List<NoteGroup>, key: KeySignature?, isMelody: Boolean, pulse: Double, wide: Boolean): NamedChord? {
    val pitches = groups.flatMap { it.pitches() }
    val blocks = groups.filter { it.isBlock }
    if (blocks.isNotEmpty()) {
        // Two different chords in a row are two names, and melody notes
        // around a chord must stay visible.
        if (isMelody && blocks.size < groups.size) return null
        val lowest = pitches.min()
        val inside = blocks.first().pitches().pitchClasses()
        if (!pitches.all { it % 12 in inside || it == lowest }) return null
        return nameChord(pitches, key)
    }
    fun powerChord() = if (wide && !isMelody) namePowerChord(pitches, key) else null
    if (groups.size < 3) return if (groups.size == 1) powerChord() else null
    if (isMelody) {
        // A slow line that outlines a triad is a tune, not a broken chord.
        if (groups.any { it.notes.size > 1 }) return null
        if (groups.zipWithNext().any { (a, b) -> b.startTime - a.startTime > pulse / 2 + 0.1 }) return null
    }
    // Broken chords leap; scales and tunes mostly move by step.
    if (groups.all { it.notes.size == 1 }) {
        val leaps = pitches.zipWithNext().count { (a, b) -> abs(b - a) >= 3 }
        if (leaps.toDouble() / (pitches.size - 1) < 0.6) return null
    }
    val chord = nameChord(pitches, key) ?: powerChord()
    return chord?.takeIf { !isMelody || (it.exact && !ADDED_TONE.containsMatchIn(it.quality)) }
}

/**
 * What a hand plays in one measure, as short as possible: chord names instead
 * of their notes, whether struck or broken, and the notes of everything else.
 *
 * The longest stretch that forms one chord wins: the measure, then its halves,
 * its pulses, and last each struck chord on its own. Note times are relative to
 * the measure, [pulse] and [length] are in quarter notes.
 */
fun summarizeHand(
    groups: List<NoteGroup>,
    pulse: Double = 1.0,
    length: Double = 4.0,
    key: KeySignature? = null,
    isMelody: Boolean = false,
): List<HandPart> {
    class Item(val groups: List<NoteGroup>, val chord: NamedChord? = null, val struck: Boolean = false, val repetitions: Int = 1)
    class Stretch(val groups: List<NoteGroup>, val start: Double, val span: Double)

    fun split(stretch: Stretch): List<Stretch>? {
        val half = stretch.span / 2
        val part = when {
            stretch.span > 0 && abs(half / pulse - (half / pulse).roundToInt()) < 0.01 -> half
            stretch.span > pulse + 0.01 -> pulse
            else -> return if (stretch.groups.size > 1) stretch.groups.map { Stretch(listOf(it), stretch.start, 0.0) } else null
        }
        val last = (stretch.span / part).roundToInt() - 1
        return stretch.groups
            .groupBy { floor((it.startTime - stretch.start + EARLY) / part).toInt().coerceIn(0, last) }
            .map { (index, inside) -> Stretch(inside, stretch.start + index * part, part) }
    }

    fun read(stretch: Stretch): List<Item> {
        val members = stretch.groups
        val named = chordOf(members, key, isMelody, pulse, wide = stretch.span >= length / 2)?.let { chord ->
            val segments = segmentRepeatedMotifs(members.flatMap { it.notes }, pulse)
            listOf(Item(members, chord, members.all { it.notes.size >= 3 }, segments.singleOrNull()?.repetitions ?: 1))
        }
        if (named != null && named.single().chord!!.exact) return named
        val inner = split(stretch)?.flatMap { read(it) } ?: return named ?: listOf(Item(members))
        if (named != null && inner.any { it.chord?.exact != true }) return named
        // A named beat or two in the middle of a running line is noise.
        val isRunning = named == null && members.all { it.notes.size == 1 }
        if (isRunning && (isMelody || stretch.span <= length / 2) && inner.any { it.chord == null }) return listOf(Item(members))
        return inner
    }

    val items = mutableListOf<Item>()
    for (item in if (groups.isEmpty()) emptyList() else read(Stretch(groups, 0.0, length))) {
        val previous = items.lastOrNull()
        if (previous == null || previous.chord?.label != item.chord?.label) {
            items += item
            continue
        }
        val struck = previous.struck && item.struck
        items[items.lastIndex] = Item(
            previous.groups + item.groups, previous.chord, struck,
            if (struck) previous.repetitions + item.repetitions else 1,
        )
    }
    return items.map { item ->
        if (item.chord != null) HandPart.Chord(item.chord.label, item.repetitions)
        else HandPart.Notes(buildNoteRows(segmentRepeatedMotifs(item.groups.flatMap { it.notes }, pulse), pulse))
    }
}
