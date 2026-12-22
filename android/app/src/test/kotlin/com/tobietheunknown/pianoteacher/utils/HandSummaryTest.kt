package com.tobietheunknown.pianoteacher.utils

import com.tobietheunknown.pianoteacher.data.model.NoteEvent
import org.junit.Assert.assertEquals
import org.junit.Test

class HandSummaryTest {
    private val key = KeySignature(root = 7, isMinor = true, useFlats = true)

    private fun line(vararg pitches: Int, step: Double, from: Double = 0.0) = pitches.mapIndexed { i, pitch ->
        val start = from + i * step
        NoteGroup(start, listOf(NoteEvent("$pitch@$start", pitch = pitch, startTime = start, duration = step)))
    }

    private fun struck(vararg pitches: Int, at: Double, duration: Double = 2.0) =
        NoteGroup(at, pitches.map { NoteEvent("$it@$at", pitch = it, startTime = at, duration = duration) })

    private fun four(vararg pitches: Int) = List(4) { pitches.toList() }.flatten().toIntArray()

    private fun read(groups: List<NoteGroup>, isMelody: Boolean = false): List<Any> =
        summarizeHand(groups, key = key, isMelody = isMelody).map { part ->
            when (part) {
                is HandPart.Chord -> part.label + if (part.repetitions > 1) " ×${part.repetitions}" else ""
                is HandPart.Notes -> part.rows.sumOf { it.groups.size }
            }
        }

    @Test fun `a broken chord is named once with its repetitions, slash bass included`() {
        assertEquals(listOf("Sol/Ré ×4"), read(line(*four(62, 67, 70, 74), step = 0.25)))
        assertEquals(listOf("Sol/Do ×4"), read(line(*four(60, 67, 70, 74), step = 0.25)))
        assertEquals(listOf("RÉ/Fa# ×4"), read(line(*four(66, 69, 70, 74), step = 0.25)))
    }

    @Test fun `struck chords and root-fifth patterns are named too`() {
        assertEquals(listOf("Sol ×2"), read(listOf(struck(55, 58, 62, at = 0.0), struck(55, 58, 62, at = 2.0))))
        assertEquals(listOf("Sol 5"), read(line(43, 50, 55, 50, 55, 50, 55, 50, step = 0.5)))
        assertEquals(listOf("Sol 5"), read(listOf(struck(43, 50, 55, at = 0.0, duration = 4.0))))
    }

    @Test fun `two chords in a measure get two names`() {
        val groups = listOf(
            struck(31, 43, at = 0.0), struck(55, 58, 62, at = 0.75),
            struck(29, 41, at = 2.0), struck(53, 57, 60, at = 2.75),
        )
        assertEquals(listOf("Sol", "FA"), read(groups))
    }

    @Test fun `melody notes stay written, alone or around a chord`() {
        // Bloody Tears: a tune over a repeated ré, and a quarter-note triad.
        val tune = line(67, 62, 74, 62, 72, 62, 70, 62, 69, 62, 70, 62, 69, 62, 67, 62, step = 0.25)
        assertEquals(listOf(16), read(tune, isMelody = true))
        assertEquals(listOf(3), read(line(67, 70, 74, step = 1.0), isMelody = true))
        val chordThenTune = listOf(struck(74, 78, 81, 86, at = 0.0)) + line(84, 82, 81, 82, step = 0.5, from = 1.0)
        assertEquals(listOf("RÉ", 4), read(chordThenTune, isMelody = true))
        assertEquals(listOf("Sol"), read(line(67, 70, 74, 79, 74, 70, 67, 70, step = 0.5), isMelody = true))
    }

    @Test fun `a scale in the left hand is not a chord, and silence has no summary`() {
        assertEquals(listOf(8), read(line(43, 45, 46, 48, 50, 51, 53, 55, step = 0.5)))
        assertEquals(emptyList<Any>(), read(emptyList()))
    }
}
