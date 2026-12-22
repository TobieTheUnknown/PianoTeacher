package com.tobietheunknown.pianoteacher.utils

import com.tobietheunknown.pianoteacher.data.model.NoteEvent
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.round
import kotlin.math.sign

/*
 * Turns performed MIDI timing into written timing.
 *
 * A MIDI file stores what is played: a quarter note exported by a notation app
 * lasts 0.948 beat, chord notes may be a few ticks apart, a mordent is three
 * tiny notes. Engraving those numbers literally yields parasitic rests, false
 * voices and scattered chords. Everything here works on copies: playback keeps
 * the original events.
 */

/** Notes this close (in quarter notes) are struck together. */
const val CHORD_TOLERANCE = 0.05
private const val ROLL_MAX_GAP = 0.13
private const val ROLL_MAX_SPREAD = 0.5
private const val ORNAMENT_MAX_DURATION = 0.1
private const val LEGATO_TOLERANCE = 0.26
private const val EPS = 1e-6

/**
 * One gesture of a hand: a single note, a chord or a rolled chord. Chord notes
 * run from low to high; a rolled chord keeps the order in which it is played.
 */
data class NoteGroup(val startTime: Double, val notes: List<NoteEvent>, val rolled: Boolean = false)

enum class Ornament { UPPER_MORDENT, LOWER_MORDENT, TRILL }

/** A note with its written start and duration, plus engraving hints. */
data class WrittenNote(
    val note: NoteEvent,
    val rolled: Boolean = false,
    val ternary: Boolean = false,
    val ornament: Ornament? = null,
)

private val NoteEvent.end get() = startTime + duration

internal fun isMultiple(value: Double, unit: Double) = abs(value / unit - round(value / unit)) < 1e-4

// 960 divisions hold binary values down to 1/64 beat and triplets exactly.
private fun snap(value: Double) = round(value * 960) / 960

/** Order notes the way they are read: by onset, then from low to high. */
fun sortNotes(notes: List<NoteEvent>): List<NoteEvent> =
    notes.sortedWith(compareBy<NoteEvent> { it.startTime }.thenBy { it.pitch })

/** Length of the rolled chord starting at [from], or 0 when there is none. */
private fun rolledChordLength(sorted: List<NoteEvent>, from: Int): Int {
    var best = 0
    var direction = 0
    var shortestEnd = sorted[from].end
    for (i in from + 1 until sorted.size) {
        val note = sorted[i]
        val spread = note.startTime - sorted[from].startTime
        if (note.startTime - sorted[i - 1].startTime > ROLL_MAX_GAP || spread > ROLL_MAX_SPREAD) break
        val step = (note.pitch - sorted[i - 1].pitch).sign
        if (step == 0 || (direction != 0 && step != direction)) break
        direction = step
        shortestEnd = minOf(shortestEnd, note.end)
        // Every finger must still be down well after the last one lands; that
        // is what separates a rolled chord from a fast run.
        if (shortestEnd - note.startTime < maxOf(0.2, spread)) break
        if (i - from >= 2 && spread > CHORD_TOLERANCE) best = i - from + 1
    }
    return best
}

/** Group a hand's notes into single notes, chords (even slightly uneven) and rolled chords. */
fun groupNotes(notes: List<NoteEvent>): List<NoteGroup> {
    val sorted = sortNotes(notes)
    val groups = mutableListOf<NoteGroup>()
    var i = 0
    while (i < sorted.size) {
        val first = sorted[i]
        val rolled = rolledChordLength(sorted, i)
        var count = maxOf(1, rolled)
        if (rolled == 0) {
            while (i + count < sorted.size) {
                val next = sorted[i + count]
                val delay = next.startTime - first.startTime
                val together = delay <= EPS || (
                    delay <= CHORD_TOLERANCE &&
                        // A very fast run is not a chord: the notes must overlap.
                        delay <= minOf(first.duration, next.duration) / 2 &&
                        (i until i + count).none { sorted[it].pitch == next.pitch }
                    )
                if (!together) break
                count++
            }
        }
        val members = sorted.subList(i, i + count).toList()
        groups += NoteGroup(first.startTime, if (rolled > 0) members else members.sortedBy { it.pitch }, rolled > 0)
        i += count
    }
    return groups
}

/** A group on its way to being written; [Member.end] is the written release. */
private class Gesture(val startTime: Double, val rolled: Boolean, notes: List<NoteEvent>, val ornament: Ornament? = null) {
    class Member(val note: NoteEvent) { var end = 0.0 }
    val members = notes.map { Member(it) }
    var onset = startTime
    var ternary = false
}

/** Fold a written-out mordent or trill (very fast a-b-a-…) into its main note. */
private fun foldOrnaments(groups: List<NoteGroup>): List<Gesture> {
    fun quick(index: Int) = groups.getOrNull(index)?.notes?.singleOrNull()?.takeIf { it.duration <= ORNAMENT_MAX_DURATION }
    val out = mutableListOf<Gesture>()
    var i = 0
    while (i < groups.size) {
        val main = quick(i)
        val other = quick(i + 1)
        var count = 0
        if (main != null && other != null && main.pitch != other.pitch && abs(main.pitch - other.pitch) <= 2) {
            count = 2
            while (quick(i + count)?.pitch == (if (count % 2 == 1) other.pitch else main.pitch) &&
                groups[i + count].startTime - groups[i + count - 1].startTime <= ORNAMENT_MAX_DURATION
            ) count++
            if (count % 2 == 0) count--
        }
        if (main != null && other != null && count >= 3) {
            val ornament = when {
                count > 3 -> Ornament.TRILL
                other.pitch > main.pitch -> Ornament.UPPER_MORDENT
                else -> Ornament.LOWER_MORDENT
            }
            val held = main.copy(duration = groups[i + count - 1].notes[0].end - main.startTime)
            out += Gesture(groups[i].startTime, false, listOf(held), ornament)
            i += count
        } else {
            out += Gesture(groups[i].startTime, groups[i].rolled, groups[i].notes)
            i++
        }
    }
    return out
}

// Finer or ternary grids need stronger evidence than the plain binary ones.
private val GRIDS = listOf(
    1.0 to 0.0, 1.0 / 2 to 0.005, 1.0 / 4 to 0.01, 1.0 / 3 to 0.02,
    1.0 / 8 to 0.02, 1.0 / 6 to 0.03, 1.0 / 12 to 0.045, 1.0 / 16 to 0.045,
)

/** Snap onsets, choosing for each beat the simplest grid that explains it. */
private fun quantizeOnsets(gestures: List<Gesture>) {
    for ((beat, members) in gestures.groupBy { floor(it.startTime + 0.08) }) {
        var bestScore = Double.POSITIVE_INFINITY
        var bestGrid = 0.0
        var bestSlots: List<Double>? = null
        for ((grid, penalty) in GRIDS) {
            val slots = members.map { round((it.startTime - beat) / grid) }
            if (slots.toSet().size != slots.size) continue
            val score = penalty + members.indices.maxOf { abs(members[it].startTime - beat - slots[it] * grid) }
            if (score < bestScore - 1e-9) { bestScore = score; bestGrid = grid; bestSlots = slots }
        }
        val slots = bestSlots
        val ternary = slots != null && slots.any { !isMultiple(it * bestGrid, 1.0 / 16) }
        members.forEachIndexed { i, gesture ->
            gesture.onset = snap(if (slots != null) beat + slots[i] * bestGrid else gesture.startTime)
            gesture.ternary = ternary
        }
    }
    // Rounding up to the next beat must never swap or stack two gestures.
    for (i in 1 until gestures.size) {
        if (gestures[i].onset <= gestures[i - 1].onset) gestures[i].onset = snap(gestures[i - 1].onset + 1.0 / 16)
    }
}

/** Snap a release that is followed by genuine silence. */
private fun quantizeRelease(onset: Double, duration: Double, ternary: Boolean): Double {
    val end = onset + duration
    val slack = maxOf(0.07, duration * 0.06)
    // Players let go early far more often than late.
    val earlySlack = maxOf(slack, minOf(0.2, duration * 0.18))
    // Notation apps export notes at about 95% of their value: on a long note the
    // missing part exceeds half a beat, so aim for the next beat.
    val nextBeat = ceil(end - 0.03)
    if (duration >= 4 && nextBeat - end <= slack) return snap(nextBeat)
    val grids = if (ternary) listOf(1.0, 1.0 / 2, 1.0 / 3, 1.0 / 6, 1.0 / 4, 1.0 / 8) else listOf(1.0, 1.0 / 2, 1.0 / 4, 1.0 / 8)
    for (grid in grids) {
        val candidate = round(end / grid) * grid
        if (candidate > onset + EPS && candidate - end <= earlySlack && end - candidate <= slack) return snap(candidate)
    }
    return snap(onset + maxOf(1.0 / 16, round(duration * 16) / 16))
}

/**
 * Whether a gesture is a weak note inside an even run. Holding it down is finger
 * or pedal legato, not a second voice: the run stays in plain equal values.
 */
private fun insideRun(index: Int, gestures: List<Gesture>, pulse: Double): Boolean {
    val onset = gestures[index].onset
    val previous = gestures.getOrNull(index - 1) ?: return false
    val next = gestures.getOrNull(index + 1) ?: return false
    val gap = next.onset - onset
    return !isMultiple(onset, pulse) && gap <= pulse / 2 + EPS && abs(onset - previous.onset - gap) < EPS
}

/** Written release of one note, given the hand's later onsets. */
private fun writtenEnd(note: NoteEvent, index: Int, gestures: List<Gesture>, pulse: Double): Double {
    val gesture = gestures[index]
    val performedEnd = gesture.onset + (note.end - gesture.startTime)
    if (insideRun(index, gestures, pulse) && performedEnd > gestures[index + 1].onset) return gestures[index + 1].onset
    // First onset the note does not clearly ring through.
    var next = index + 1
    while (next < gestures.size && gestures[next].onset < performedEnd - EPS) next++
    // Legato: fingers overlapping only the very next gesture are not a voice.
    if (next == index + 2) {
        val following = gestures[index + 1]
        val followingEnd = following.members.maxOf { it.note.end } - following.startTime + following.onset
        if (performedEnd - following.onset <= LEGATO_TOLERANCE && performedEnd <= followingEnd + 0.05) return following.onset
    }
    // A long note may also just brush the last onset it reaches.
    if (next - 1 > index && performedEnd - gestures[next - 1].onset <= 0.06) return gestures[next - 1].onset
    if (next < gestures.size) {
        val available = gestures[next].onset - gesture.onset
        val played = performedEnd - gesture.onset
        val ratio = played / available
        // Performed notes are released early; write the full value unless the
        // silence is long enough to be meant as a rest.
        if (ratio >= 0.9 || (available - played < 0.26 && ratio >= 0.7) || (available <= 0.5 + EPS && ratio >= 0.4)) {
            return gestures[next].onset
        }
    }
    return quantizeRelease(gesture.onset, performedEnd - gesture.onset, gesture.ternary)
}

/**
 * Chord members released at different times still share one stem when nothing
 * else happens before the last release.
 */
private fun alignReleases(gesture: Gesture, next: Gesture?) {
    val last = gesture.members.maxOf { it.end }
    if (gesture.members.minOf { it.end } >= last) return
    if (next == null || next.onset >= last - EPS) {
        gesture.members.forEach { it.end = last }
    } else {
        val early = gesture.members.filter { it.end <= next.onset + EPS }
        val end = early.maxOfOrNull { it.end } ?: return
        early.forEach { it.end = end }
    }
}

/**
 * Keep at most two simultaneous voices per staff, as in piano notation: the
 * longest-running part stays, the others stop at the next onset. This is what
 * turns a pedalled arpeggio back into a readable line.
 */
private fun limitVoices(gestures: List<Gesture>) {
    class Sounding(val onset: Double, val end: Double, val members: List<Gesture.Member>)
    var active = listOf<Sounding>()
    for (gesture in gestures) {
        var lengths = gesture.members.map { it.end }.distinct().sorted()
        if (lengths.size > 2) {
            gesture.members.forEach { if (it.end != lengths.last()) it.end = lengths.first() }
            lengths = listOf(lengths.first(), lengths.last())
        }
        active = active.filter { it.end > gesture.onset + EPS }
        val room = 2 - lengths.size
        if (active.size > room) {
            val keep = active.sortedWith(compareBy<Sounding> { it.onset }.thenByDescending { it.end }).take(room)
            for (sounding in active) if (sounding !in keep) sounding.members.forEach { it.end = gesture.onset }
            active = keep
        }
        active = active + lengths.map { end -> Sounding(gesture.onset, end, gesture.members.filter { it.end == end }) }
    }
}

/**
 * Notation-ready copy of one hand's notes, in reading order. [pulse] is the
 * length of the felt beat, 1.5 in 6/8.
 */
fun toWrittenNotes(notes: List<NoteEvent>, pulse: Double = 1.0): List<WrittenNote> {
    val gestures = foldOrnaments(groupNotes(notes.filter { it.startTime.isFinite() && it.duration.isFinite() && it.duration > 0 }))
    quantizeOnsets(gestures)
    gestures.forEachIndexed { index, gesture ->
        gesture.members.forEach { it.end = writtenEnd(it.note, index, gestures, pulse) }
        alignReleases(gesture, gestures.getOrNull(index + 1))
    }
    limitVoices(gestures)
    return gestures.flatMap { gesture ->
        gesture.members.map { member ->
            WrittenNote(
                note = member.note.copy(startTime = gesture.onset, duration = snap(member.end - gesture.onset)),
                rolled = gesture.rolled, ternary = gesture.ternary, ornament = gesture.ornament,
            )
        }
    }
}
