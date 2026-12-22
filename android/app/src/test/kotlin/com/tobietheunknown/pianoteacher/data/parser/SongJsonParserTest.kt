package com.tobietheunknown.pianoteacher.data.parser

import com.tobietheunknown.pianoteacher.data.model.toDomain
import com.tobietheunknown.pianoteacher.data.model.toEntity
import org.junit.Assert.*
import org.junit.Test

class SongJsonParserTest {
    private val legacy = """{"id":"s","title":"Legacy","key":"F#m","timeSignature":{"numerator":6,"denominator":8},
        "phrases":[{"id":"p","name":"Phrase","length":1,
        "melody":[{"pitch":"E#4","startTime":0,"duration":0.5}],
        "chords":[{"pitch":"Cb3","startTime":0,"duration":1}],
        "handSeparators":[{"fromMeasure":0,"pitch":"C4"}]}]}"""

    @Test fun legacyExportKeepsBothHandsAndEnharmonicOctaves() {
        val song = SongJsonParser.parse(legacy).getOrThrow()
        assertEquals("F#", song.key.note)
        assertEquals("minor", song.key.mode)
        assertEquals(3.0, song.beatsPerMeasure, 0.0)
        assertEquals(65, song.phrases[0].tracks.melody[0].pitch)
        assertEquals(47, song.phrases[0].tracks.chords[0].pitch)
        assertEquals(60, song.phrases[0].handSeparators[0].pitch)
        assertTrue(song.phrases[0].tracks.melody[0].id.isNotEmpty())
    }

    @Test fun invalidNotesAndTimingFailBeforeImport() {
        assertTrue(SongJsonParser.parse(legacy.replace("E#4", "C20")).isFailure)
        assertTrue(SongJsonParser.parse(legacy.replace("\"denominator\":8", "\"denominator\":0")).isFailure)
        assertTrue(SongJsonParser.parse(legacy.replace("\"duration\":0.5", "\"duration\":-1")).isFailure)
        assertTrue(SongJsonParser.parseLibrary("[$legacy,{}]").isFailure)
    }

    @Test fun handSeparatorsDecideTheHandsUnlessTheWebAlreadyAppliedThem() {
        val crossed = legacy.replace("E#4", "C3").replace("Cb3", "C5")
        val phrase = SongJsonParser.parse(crossed).getOrThrow().phrases[0]
        assertEquals(listOf(72), phrase.tracks.melody.map { it.pitch })
        assertEquals(listOf(48), phrase.tracks.chords.map { it.pitch })
        val applied = crossed.replace("\"handSeparators\":[", "\"handSeparatorsApplied\":true,\"handSeparators\":[{\"fromMeasure\":1,\"pitch\":null},")
        val kept = SongJsonParser.parse(applied).getOrThrow()
        assertEquals(listOf(48), kept.phrases[0].tracks.melody.map { it.pitch })
        assertEquals(1, kept.phrases[0].handSeparators.size)
        assertEquals(kept, kept.toEntity().toDomain())
    }
}
