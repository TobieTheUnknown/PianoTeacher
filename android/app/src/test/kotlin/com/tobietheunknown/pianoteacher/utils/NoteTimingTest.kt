package com.tobietheunknown.pianoteacher.utils

import com.tobietheunknown.pianoteacher.data.model.NoteEvent
import com.tobietheunknown.pianoteacher.data.model.Phrase
import com.tobietheunknown.pianoteacher.data.model.Song
import com.tobietheunknown.pianoteacher.data.model.Tracks
import org.junit.Assert.*
import org.junit.Test

class NoteTimingTest {
    private fun note(pitch: Int, start: Double, duration: Double) = NoteEvent("$pitch-$start", pitch, start, duration)
    private fun written(vararg notes: NoteEvent) =
        toWrittenNotes(notes.toList()).map { Triple(it.note.pitch, it.note.startTime, it.note.duration) }

    @Test fun performedReleasesBecomeWrittenValues() {
        // Notation apps release a quarter after 0.948 beat and an eighth after 0.473.
        assertEquals(
            listOf(Triple(60, 0.0, 1.0), Triple(62, 1.0, 0.5), Triple(64, 1.5, 0.5), Triple(65, 2.0, 2.0)),
            written(note(60, 0.0, 0.948), note(62, 1.0, 0.473), note(64, 1.5, 0.473), note(65, 2.0, 1.898)),
        )
    }

    @Test fun realSilenceStaysARest() {
        assertEquals(listOf(Triple(60, 0.0, 1.0), Triple(62, 3.0, 1.0)), written(note(60, 0.0, 0.95), note(62, 3.0, 0.95)))
    }

    @Test fun legatoOverlapIsNotASecondVoice() {
        assertEquals(listOf(Triple(60, 0.0, 1.0), Triple(62, 1.0, 1.0)), written(note(60, 0.0, 1.1), note(62, 1.0, 1.0)))
    }

    @Test fun tripletsKeepTheirRhythm() {
        val third = 1.0 / 3
        val notes = toWrittenNotes(List(3) { note(60 + it, it * third + 0.004, 0.31) } + note(65, 1.0, 1.0))
        assertEquals(listOf(true, true, true, false), notes.map { it.ternary })
        notes.take(3).forEach { assertEquals(third, it.note.duration, 1e-9) }
    }

    @Test fun mordentIsFoldedIntoItsMainNote() {
        val folded = toWrittenNotes(listOf(note(72, 3.75, 0.079), note(74, 3.833, 0.079), note(72, 3.917, 0.079), note(70, 4.0, 1.0)))
        assertEquals(listOf(72, 70), folded.map { it.note.pitch })
        assertEquals(Ornament.UPPER_MORDENT, folded.first().ornament)
        assertEquals(0.25, folded.first().note.duration, 1e-9)
    }

    @Test fun unevenChordsAreOneGestureReadFromTheBottom() {
        val groups = groupNotes(listOf(note(67, 0.0, 1.0), note(60, 0.02, 1.0), note(64, 0.01, 1.0), note(72, 1.0, 1.0)))
        assertEquals(listOf(listOf(60, 64, 67), listOf(72)), groups.map { g -> g.notes.map { it.pitch } })
        assertFalse(groups.first().rolled)
    }

    @Test fun rolledChordIsOneGestureInPlayingOrder() {
        val roll = listOf(note(48, 0.0, 2.0), note(55, 0.08, 1.92), note(64, 0.16, 1.84), note(67, 0.24, 1.76))
        val group = groupNotes(roll).single()
        assertTrue(group.rolled)
        assertEquals(listOf(48, 55, 64, 67), group.notes.map { it.pitch })
        assertEquals(setOf(0.0), toWrittenNotes(roll).map { it.note.startTime }.toSet())
    }

    @Test fun fastRunIsNotARolledChord() {
        assertEquals(6, groupNotes(List(6) { note(60 + it * 2, it * 0.125, 0.12) }).size)
    }

    @Test fun pedalledArpeggioIsReducedToTwoVoices() {
        val pedalled = List(8) { note(48 + it * 3, it * 0.5, 4.0 - it * 0.5) }
        val voices = buildStaffVoices(sliceNotesForStaff(toWrittenNotes(pedalled), 0.0, 4.0), 4.0)
        assertTrue(voices.size <= 2)
        assertEquals(8, voices.sumOf { it.chords.sumOf { chord -> chord.notes.size } })
    }

    @Test fun playedNotesAreNeverLostOrReordered() {
        val random = java.util.Random(7)
        repeat(200) {
            val notes = List(40) { note(40 + random.nextInt(40), random.nextInt(320) / 20.0 + random.nextDouble() * 0.02, 0.05 + random.nextDouble() * 2) }
            assertEquals(notes.map { it.id }.sorted(), groupNotes(notes).flatMap { it.notes }.map { it.id }.sorted())
            val out = toWrittenNotes(notes)
            assertTrue(out.all { it.note.duration > 0 })
            assertEquals(out.map { it.note.startTime }.sorted(), out.map { it.note.startTime })
        }
    }

    @Test fun motifsStartOnTheBeat() {
        // Sol ré sol ré sol ré is (sol ré)×3, not sol, (ré sol)×2, ré.
        val notes = listOf(67, 62, 67, 62, 67, 62, 70, 72).mapIndexed { i, pitch -> note(pitch, i * 0.5, 0.45) }
        val segments = segmentRepeatedMotifs(notes)
        assertEquals(3, segments.first().repetitions)
        assertEquals(listOf(67, 62), segments.first().groups.map { it.notes.single().pitch })
    }

    @Test fun rowsFollowTheBeat() {
        val sixteenths = List(8) { note(60 + it, it * 0.25, 0.25) }
        assertEquals(listOf(4, 4), buildNoteRows(segmentRepeatedMotifs(sixteenths)).map { it.groups.size })
    }

    @Test fun aRepeatedThirdIsNotAPedal() {
        val key = KeySignature(7, isMinor = true, useFlats = true)
        val melody = listOf(note(70, 0.0, 3.0), note(72, 3.0, 0.5), note(70, 3.5, 0.5))
        assertNull(qualifyPedalMeasure(melody, 4.0, key))
        assertNotNull(qualifyPedalMeasure(listOf(note(43, 0.0, 4.0), note(55, 0.0, 4.0)), 4.0, key))
    }

    @Test fun leadingToneOfAMinorKeyIsASharp() {
        val gMinor = KeySignature(7, isMinor = true, useFlats = true)
        assertEquals("Fa#", midiToFrench(66, showOctave = false, keySignature = gMinor))
        assertEquals("F#", spellMidiForStaff(66, gMinor, true).name)
        assertEquals("Mib", midiToFrench(63, showOctave = false, keySignature = gMinor))
    }

    @Test fun repeatedNoteIsCountedOnceWhateverItsRhythm() {
        val notes = listOf(0.0, 1.0, 1.5, 2.5).map { note(67, it, 0.45) }
        val motif = segmentRepeatedMotifs(notes, pulse = 1.5).single()
        assertEquals(1 to 4, motif.groups.size to motif.repetitions)
    }

    @Test fun finalBassSeparatesAKeyFromItsRelative() {
        fun song(vararg pitches: Int) = Song(id = "s", title = "", phrases = listOf(Phrase("p", "", 4, Tracks(
            melody = pitches.mapIndexed { i, pitch -> note(pitch, i.toDouble(), 1.0) }))))
        val white = intArrayOf(60, 64, 67, 69, 72, 71, 67, 65, 64, 62)
        assertEquals("C-major", detectSongKey(song(*white, 48))!!.keyName)
        assertEquals("A-minor", detectSongKey(song(*white, 45))!!.keyName)
        assertNull(detectSongKey(Song(id = "s", title = "")))
    }

    @Test fun writtenKeyIsShownWhenTheNotesAgree() {
        fun key(note: String, mode: String, vararg pitches: Int) = songKey(Song(
            id = "s", title = "", key = com.tobietheunknown.pianoteacher.data.model.KeySignature(note, mode),
            phrases = listOf(Phrase("p", "", 4, Tracks(melody = pitches.mapIndexed { i, pitch -> note(pitch, i.toDouble(), 1.0) }))),
        ))!!.keyName
        // No fa in the notes: they suggest C major, and G major fits them just as well.
        val withoutFa = intArrayOf(60, 64, 67, 72, 71, 69, 67, 64, 62, 60, 64, 67, 48)
        assertEquals("C-major", key("C", "major", *withoutFa))
        assertEquals("G-major", key("G", "major", *withoutFa))
        // Files say "major" for every signature: the final bass finds the minor key.
        assertEquals("G-minor", key("Bb", "major", 67, 70, 74, 72, 70, 69, 67, 63, 62, 67, 70, 74, 43))
        // A default C major does not survive notes in E flat.
        assertEquals("Eb-major", key("C", "major", 63, 67, 70, 75, 74, 72, 70, 68, 67, 65, 63, 58, 51))
    }

    @Test fun lastNoteReleasedEarlyKeepsItsFullValue() {
        val written = toWrittenNotes(listOf(note(60, 0.0, 0.43), note(62, 0.5, 0.43)))
        assertEquals(0.5, written.last().note.duration, 1e-6)
    }

    @Test fun pedalledArpeggioKeepsGroupsOfFourSixteenths() {
        // The top note rings until it is struck again, the others are released.
        val played = List(16) { note(listOf(65, 69, 70, 74)[it % 4], it / 4.0, if (it % 4 == 3) 0.98 else 0.24) }
        assertEquals(List(15) { 0.25 }, toWrittenNotes(played).take(15).map { it.note.duration })
    }

    @Test fun melodyHeldOnTheBeatAboveARunStaysAVoice() {
        val run = List(8) { note(listOf(60, 64, 67, 64)[it % 4], it / 4.0, 0.24) }
        assertEquals(2.0, toWrittenNotes(run + note(79, 0.0, 2.0)).single { it.note.pitch == 79 }.note.duration, 1e-6)
    }

    @Test fun longNotesExportedAt95PercentKeepTheirFullValue() {
        for ((played, expected) in listOf(11.4 to 12.0, 7.6 to 8.0, 11.0 to 11.0)) {
            assertEquals(expected, toWrittenNotes(listOf(note(72, 0.0, played))).single().note.duration, 1e-6)
        }
    }

    @Test fun loweredFifthIsAFlatAndRaisedFourthASharp() {
        // Little Goth, measure 21: mib ré do over la si do.
        fun name(vararg melody: Int): String {
            val scale = listOf(57, 59, 60, 62, 64, 65, 67, 69, 57, 57, 57, 45).mapIndexed { i, p -> note(p, 4.0 + i, 1.0) }
            val song = Song(id = "s", title = "", phrases = listOf(Phrase("p", "", 4, Tracks(
                melody = melody.mapIndexed { i, pitch -> note(pitch, i.toDouble(), 1.0) } + scale))))
            val key = detectSongKey(song)!!
            assertEquals("A-minor", key.keyName)
            return getEnharmonicNote(3, key)
        }
        assertEquals("Mib", name(75, 74, 72))
        assertEquals("Ré#", name(75, 76, 72))
    }
}
