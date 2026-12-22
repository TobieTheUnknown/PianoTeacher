package com.tobietheunknown.pianoteacher.utils

import com.tobietheunknown.pianoteacher.data.model.NoteEvent
import org.junit.Assert.*
import org.junit.Test

/** Passages of Bloody Tears as a notation app exports them to MIDI. */
class EngravingTest {
    private val gMinor = KeySignature(7, isMinor = true, useFlats = true)

    private fun hand(step: Double, pitches: List<Int>, from: Double = 0.0) =
        pitches.mapIndexed { i, pitch -> NoteEvent("$from-$i", pitch, from + i * step, step * 0.948) }

    private fun chord(start: Double, length: Double, vararg pitches: Int) =
        pitches.map { NoteEvent("$start-$it", it, start, length * 0.948) }

    private fun engrave(right: List<NoteEvent>, left: List<NoteEvent>, measures: Int = 1, mode: ClefMode = ClefMode.AUTO): List<EngravedMeasure> {
        val upper = toWrittenNotes(right)
        val lower = toWrittenNotes(left)
        return engraveSong(List(measures) {
            MeasureNotes(sliceNotesForStaff(upper, it * 4.0, it * 4.0 + 4), sliceNotesForStaff(lower, it * 4.0, it * 4.0 + 4))
        }, Meter(), gMinor, mode)
    }

    @Test fun durations() {
        assertEquals(NoteValue(filled = false, stem = false, flags = 0, dotted = false), classifyDuration(4.0))
        assertEquals(NoteValue(filled = false, stem = true, flags = 0, dotted = true), classifyDuration(3.0))
        assertEquals(NoteValue(filled = true, stem = true, flags = 1, dotted = true), classifyDuration(0.75))
        assertEquals(NoteValue(filled = true, stem = true, flags = 2, dotted = false), classifyDuration(0.25))
    }

    @Test fun durationsAreSplitWhereThePulseWouldBeHidden() {
        assertEquals(listOf(2.0, 0.25), splitDuration(0.75, 2.25))
        assertEquals(listOf(1.0, 0.25), splitDuration(2.75, 1.25))
        assertEquals(listOf(0.5, 2.0), splitDuration(1.5, 2.5))
        assertEquals(listOf(1.0), splitDuration(0.5, 1.0))
        assertEquals(listOf(4.0), splitDuration(0.0, 4.0))
        assertEquals(listOf(2.0, 0.5), splitDuration(0.0, 2.5))
    }

    @Test fun runningSixteenthsOverEighthsStayApart() {
        // Measure 29: the right-hand beams used to cross the left-hand notes.
        val measure = engrave(
            hand(0.25, listOf(67, 62, 74, 62, 72, 62, 70, 62, 69, 62, 70, 62, 69, 62, 67, 62)),
            hand(0.5, listOf(43, 50, 55, 50, 55, 50, 55, 50)),
        ).single()
        assertEquals(listOf(4, 4, 4, 4), measure.upper.beams.map { it.members.size })
        assertEquals(listOf(4, 4), measure.lower.beams.map { it.members.size })
        assertTrue(measure.upper.rests.isEmpty() && measure.lower.rests.isEmpty())
        val system = breakIntoSystems(listOf(measure), 40.0, 6.0, 4.0, 2).single()
        val lowestOfUpper = measure.upper.bottom
        val highestOfLower = 4 + system.gap + measure.lower.top
        assertTrue("staves overlap", lowestOfUpper < highestOfLower)
    }

    @Test fun everyStemIsLongEnoughAndOnTheSideOfItsBeam() {
        val random = java.util.Random(3)
        repeat(100) {
            val right = hand(0.25, List(16) { 60 + random.nextInt(24) })
            val left = hand(0.5, List(8) { 36 + random.nextInt(24) })
            val measure = engrave(right, left).single()
            for (plan in listOf(measure.upper, measure.lower)) for (stem in plan.stems) {
                val length = if (stem.stemUp) stem.top - stem.tip else stem.tip - stem.bottom
                assertTrue("stem of $length", length >= 2.4)
            }
        }
    }

    @Test fun octavesReleasedUnevenlyShareAStem() {
        val octave = listOf(NoteEvent("a", 72, 0.0, 0.9), NoteEvent("b", 84, 0.0, 0.97), NoteEvent("c", 74, 1.0, 1.0))
        val plan = engrave(octave, emptyList()).single().upper
        assertEquals(listOf(2, 1), plan.stems.map { it.heads.size })
        assertTrue(plan.stems.all { it.voice == 0 })
    }

    @Test fun leftHandInTheTrebleRangeChangesClef() {
        // Measures 1 to 5: held treble chords, then the bass comes in.
        val left = (0..2).flatMap { chord(it * 4.0, 4.0, 67, 70, 72) } +
            (3..6).flatMap { hand(0.5, listOf(43, 50, 55, 50, 55, 50, 55, 50), it * 4.0) }
        val measures = engrave(hand(1.0, List(28) { 72 }), left, 7)
        assertEquals(List(3) { Clef.TREBLE } + List(4) { Clef.BASS }, measures.map { it.lower.clef })
        assertEquals(Clef.BASS, measures[2].nextLowerClef)
        assertTrue(engrave(hand(1.0, List(28) { 72 }), left, 7, ClefMode.STANDARD).all { it.lower.clef == Clef.BASS })
    }

    @Test fun tiedNotesRepeatNoAccidental() {
        val held = listOf(NoteEvent("f", 66, 0.75, 2.2), NoteEvent("g", 67, 3.0, 1.0))
        val heads = engrave(held, emptyList()).single().upper.stems.flatMap { it.heads }
        assertEquals(listOf("♯", null, null), heads.map { it.accidental })
        assertEquals(listOf(true, false, false), heads.map { it.tieTo })
    }

    @Test fun secondsAndAccidentalsDoNotCollide() {
        val cluster = engrave(chord(0.0, 4.0, 66, 67, 68, 70), emptyList()).single().upper.stems.single()
        assertEquals(setOf(0, 1), cluster.heads.map { it.side }.toSet())
        val signs = cluster.heads.filter { it.accidental != null }
        assertEquals(signs.size, signs.map { it.accidentalColumn }.toSet().size)
    }

    @Test fun systemsContainEveryMeasureOnceAndFitTheWidth() {
        val right = (0 until 9).flatMap { hand(if (it % 3 == 0) 0.25 else 1.0, List(if (it % 3 == 0) 16 else 4) { i -> 67 + i % 5 }, it * 4.0) }
        val measures = engrave(right, emptyList(), 9)
        for (width in listOf(20.0, 40.0, 60.0, 75.0, 90.0, 200.0)) {
            val systems = breakIntoSystems(measures, width, 8.0, 5.0, 4)
            assertEquals((0..8).toList(), systems.flatMap { it.firstMeasure..it.lastMeasure })
            assertTrue(systems.none { it.widths.size == 3 })
            systems.forEachIndexed { i, system ->
                assertTrue(system.widths.sum() <= width - (if (i == 0) 8 else 5) + 1e-6)
            }
        }
    }

    @Test fun aChosenNumberOfMeasuresIsKeptOnEveryLine() {
        val measures = engrave((0 until 7).flatMap { hand(0.25, List(16) { i -> 67 + i % 5 }, it * 4.0) }, emptyList(), 7)
        fun lines(perLine: Int) = breakIntoSystems(measures, 40.0, 8.0, 5.0, perLine, exact = true).map { it.widths.size }
        assertEquals(List(7) { 1 }, lines(1))
        assertEquals(listOf(2, 2, 2, 1), lines(2))
        assertEquals(listOf(4, 2, 1), lines(4))
    }

    @Test fun singleFlaggedNotesCrowdALineButBeamedOnesDoNot() {
        // Measure 45: dotted eighths and tied sixteenths in both hands.
        fun dotted(from: Double, pitch: Int) = listOf(0.0, 2.0).flatMap { chord(from + it, 0.75, pitch) + chord(from + it + 0.75, 1.25, pitch - 2) }
        val beamed = hand(0.25, List(64) { 67 + it % 5 })
        val measures = engrave(beamed + dotted(16.0, 81) + hand(1.0, List(12) { 67 }, 20.0), dotted(16.0, 43), 8)
        assertEquals(listOf(4), measures.indices.filter { measures[it].isCrowded(4.0) })
        val lines = breakIntoSystems(measures, 200.0, 8.0, 5.0, 4, fourAllowed = { !it.isCrowded(4.0) })
        assertEquals(listOf(4, 2, 2), lines.map { it.widths.size })
    }

    @Test fun positionsFollowTime() {
        val spacing = engrave(hand(0.25, List(8) { 67 + it }) + chord(2.0, 2.0, 74), emptyList()).single().spacing
        val positions = (0..80).map { spacing.position(it / 20.0) }
        assertEquals(0.0, positions.first(), 1e-9)
        assertEquals(1.0, positions.last(), 1e-9)
        assertTrue(positions.zipWithNext().all { (a, b) -> b > a })
    }

    @Test fun balancedGroupFollowsTheMajorityOfItsNotes() {
        // Sol la sib ré: outer notes equally far from the middle line, most of them below.
        val lower = engrave(emptyList(), hand(0.25, listOf(67, 69, 70, 74))).single().lower
        assertTrue(lower.stems.filter { it.beamed }.all { it.stemUp })
    }
}
