package com.tobietheunknown.pianoteacher.utils

import com.tobietheunknown.pianoteacher.data.model.NoteEvent
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.round

data class RepeatedMotif(val groups: List<NoteGroup>, val repetitions: Int)

// Rubato bends the spacing of a motif; a different written rhythm (a sixteenth
// or more apart) makes it another motif.
private const val RHYTHM_TOLERANCE = 0.16

private fun nearlyMultiple(value: Double, unit: Double) = abs(value / unit - round(value / unit)) * unit < 0.1

/**
 * Lossless segmentation of a hand's notes into consecutive repetitions.
 *
 * A motif is a sequence of sounding pitches (octaves included) with its rhythm.
 * It must also start where a player feels it start: "sol ré sol ré sol ré" is
 * (sol ré)×3, never sol, (ré sol)×2, ré. Motifs that follow the pulse therefore
 * have to begin on it, unless they directly continue another repetition.
 * Minimises written groups plus repetition markers; no notes are discarded.
 *
 * [pulse] is in quarter notes. Note times are relative to the measure start.
 */
fun segmentRepeatedMotifs(notes: List<NoteEvent>, pulse: Double = 1.0): List<RepeatedMotif> {
    val groups = groupNotes(notes)
    val keys = groups.map { group -> group.notes.map { it.pitch }.sorted() }
    val times = groups.map { it.startTime }
    val n = groups.size

    fun repeats(from: Int, length: Int, to: Int) = (0 until length).all { k ->
        keys[from + k] == keys[to + k] &&
            abs((times[from + k] - times[from]) - (times[to + k] - times[to])) <= RHYTHM_TOLERANCE
    }
    fun startsOnPulse(from: Int, period: Double): Boolean {
        val followsPulse = nearlyMultiple(period, pulse) || nearlyMultiple(pulse, period)
        return !followsPulse || nearlyMultiple(times[from], minOf(period, pulse))
    }

    class Choice(val cost: Int, val rows: Int, val length: Int, val reps: Int, val end: Int)
    // Cheapest writing from i on; the second list applies right after a repetition.
    val best = List(2) { arrayOfNulls<Choice>(n + 1) }
    best.forEach { it[n] = Choice(0, 0, 0, 0, n) }
    for (i in n - 1 downTo 0) {
        val rest = best[0][i + 1]!!
        best.forEach { it[i] = Choice(1 + rest.cost, 1 + rest.rows, 1, 1, i + 1) }
        for (length in 1..(n - i) / 2) {
            val period = times[i + length] - times[i]
            val aligned = startsOnPulse(i, period)
            for (reps in 2..(n - i) / length) {
                val nextStart = i + (reps - 1) * length
                val gap = times[nextStart] - times[nextStart - length]
                if (abs(gap - period) > 2 * RHYTHM_TOLERANCE || !repeats(i, length, nextStart)) break
                val end = i + length * reps
                val cost = length + 1 + best[1][end]!!.cost
                val rows = 1 + best[1][end]!!.rows
                for (chained in 0..1) {
                    if (!aligned && chained == 0) continue
                    val current = best[chained][i]!!
                    if (cost < current.cost || (cost == current.cost && rows <= current.rows)) {
                        best[chained][i] = Choice(cost, rows, length, reps, end)
                    }
                }
            }
        }
    }

    val segments = mutableListOf<RepeatedMotif>()
    var i = 0
    var chained = 0
    while (i < n) {
        val choice = best[chained][i]!!
        val previous = segments.lastOrNull()
        if (choice.reps == 1 && previous?.repetitions == 1) {
            segments[segments.lastIndex] = previous.copy(groups = previous.groups + groups[i])
        } else {
            // "Sol sol ×2" in a long-short rhythm reads better as "sol ×4".
            val sameNote = (i until i + choice.length).all { keys[it] == keys[i] }
            val shown = if (sameNote) 1 else choice.length
            segments += RepeatedMotif(groups.subList(i, i + shown).toList(), choice.reps * (choice.length / shown))
        }
        chained = if (choice.reps > 1) 1 else 0
        i = choice.end
    }
    return segments
}

/**
 * Break segments into the rows shown on a card. Repeated motifs get a row of
 * their own; other notes wrap where the ear hears a boundary: every pulse for
 * running notes, every two pulses for calmer lines.
 */
fun buildNoteRows(segments: List<RepeatedMotif>, pulse: Double = 1.0): List<RepeatedMotif> {
    val groups = segments.flatMap { it.groups }
    fun slot(group: NoteGroup, span: Double) = floor((group.startTime + 0.05) / span).toInt()
    val busiest = groups.groupingBy { slot(it, pulse) }.eachCount().values.maxOrNull() ?: 0
    val span = when {
        busiest >= 3 -> pulse
        groups.size <= 4 -> Double.POSITIVE_INFINITY
        else -> 2 * pulse
    }
    return segments.flatMap { segment ->
        if (segment.repetitions > 1) listOf(segment)
        else segment.groups.groupBy { slot(it, span) }.values.map { RepeatedMotif(it, 1) }
    }
}
