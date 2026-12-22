package com.tobietheunknown.pianoteacher.utils

import com.tobietheunknown.pianoteacher.data.model.Song
import kotlin.math.floor
// Floating-point noise tolerance. It must stay far below a real MIDI tick.
const val MEASURE_EPSILON = 1e-9

// ─── Note names ───────────────────────────────────────────────────────────────

private val SHARP_NAMES_FR = arrayOf(
    "Do", "Do#", "Ré", "Ré#", "Mi", "Fa", "Fa#", "Sol", "Sol#", "La", "La#", "Si"
)

private val FLAT_NAMES_FR = arrayOf(
    "Do", "Réb", "Ré", "Mib", "Mi", "Fa", "Solb", "Sol", "Lab", "La", "Sib", "Si"
)

// English note names (for key lookup)
private val SHARP_NAMES_EN = arrayOf("C","C#","D","D#","E","F","F#","G","G#","A","A#","B")

private val EN_NOTE_TO_PITCH_CLASS = mapOf(
    "C" to 0, "C#" to 1, "Db" to 1,
    "D" to 2, "D#" to 3, "Eb" to 3,
    "E" to 4, "E#" to 5, "Fb" to 4,
    "F" to 5, "F#" to 6, "Gb" to 6,
    "G" to 7, "G#" to 8, "Ab" to 8,
    "A" to 9, "A#" to 10, "Bb" to 10,
    "B" to 11, "B#" to 0, "Cb" to 11,
)

// French names mapping from English
private val EN_TO_FR = mapOf(
    "C" to "Do", "C#" to "Do#", "Db" to "Réb",
    "D" to "Ré", "D#" to "Ré#", "Eb" to "Mib",
    "E" to "Mi", "F" to "Fa", "F#" to "Fa#", "Gb" to "Solb",
    "G" to "Sol", "G#" to "Sol#", "Ab" to "Lab",
    "A" to "La", "A#" to "La#", "Bb" to "Sib",
    "B" to "Si",
    "E#" to "Mi#", "Fb" to "Fab", "B#" to "Si#", "Cb" to "Dob"
)

val KEY_SCALE_NOTES = mapOf(
    // Major keys
    "C-major" to listOf("C","D","E","F","G","A","B"),
    "G-major" to listOf("G","A","B","C","D","E","F#"),
    "D-major" to listOf("D","E","F#","G","A","B","C#"),
    "A-major" to listOf("A","B","C#","D","E","F#","G#"),
    "E-major" to listOf("E","F#","G#","A","B","C#","D#"),
    "B-major" to listOf("B","C#","D#","E","F#","G#","A#"),
    "F#-major" to listOf("F#","G#","A#","B","C#","D#","E#"),
    "C#-major" to listOf("C#","D#","E#","F#","G#","A#","B#"),
    "F-major" to listOf("F","G","A","Bb","C","D","E"),
    "Bb-major" to listOf("Bb","C","D","Eb","F","G","A"),
    "Eb-major" to listOf("Eb","F","G","Ab","Bb","C","D"),
    "Ab-major" to listOf("Ab","Bb","C","Db","Eb","F","G"),
    "Db-major" to listOf("Db","Eb","F","Gb","Ab","Bb","C"),
    "Gb-major" to listOf("Gb","Ab","Bb","Cb","Db","Eb","F"),
    "Cb-major" to listOf("Cb","Db","Eb","Fb","Gb","Ab","Bb"),
    // Minor keys
    "A-minor" to listOf("A","B","C","D","E","F","G"),
    "E-minor" to listOf("E","F#","G","A","B","C","D"),
    "B-minor" to listOf("B","C#","D","E","F#","G","A"),
    "F#-minor" to listOf("F#","G#","A","B","C#","D","E"),
    "C#-minor" to listOf("C#","D#","E","F#","G#","A","B"),
    "G#-minor" to listOf("G#","A#","B","C#","D#","E","F#"),
    "D#-minor" to listOf("D#","E#","F#","G#","A#","B","C#"),
    "A#-minor" to listOf("A#","B#","C#","D#","E#","F#","G#"),
    "D-minor" to listOf("D","E","F","G","A","Bb","C"),
    "G-minor" to listOf("G","A","Bb","C","D","Eb","F"),
    "C-minor" to listOf("C","D","Eb","F","G","Ab","Bb"),
    "F-minor" to listOf("F","G","Ab","Bb","C","Db","Eb"),
    "Bb-minor" to listOf("Bb","C","Db","Eb","F","Gb","Ab"),
    "Eb-minor" to listOf("Eb","F","Gb","Ab","Bb","Cb","Db"),
    "Ab-minor" to listOf("Ab","Bb","Cb","Db","Eb","Fb","Gb"),
)

private val FLAT_NAMES_EN = arrayOf("C","Db","D","Eb","E","F","Gb","G","Ab","A","Bb","B")

private val SHARP_POSITIONS = mapOf(6 to 6, 1 to 7, 8 to 8, 3 to 9, 10 to 10)

/**
 * Spelling of a note outside the key: the one closest to the key on the circle
 * of fifths, so that G minor gets the F# of its dominant and not a Gb.
 */
fun chromaticSpelling(pitchClass: Int, keySignature: KeySignature): String {
    val sharpPosition = SHARP_POSITIONS[pitchClass] ?: return SHARP_NAMES_EN[pitchClass]
    val scale = KEY_SCALE_NOTES[keySignature.keyName]
        ?: return if (keySignature.useFlats) FLAT_NAMES_EN[pitchClass] else SHARP_NAMES_EN[pitchClass]
    val signature = scale.count { '#' in it } - scale.count { 'b' in it }
    if (keySignature.flatFifth && pitchClass == (keySignature.root + 6) % 12) return FLAT_NAMES_EN[pitchClass]
    // Minor keys raise their sixth and seventh, one step further sharpwards.
    val highest = signature + if (keySignature.isMinor) 9 else 8
    return if (sharpPosition <= highest) SHARP_NAMES_EN[pitchClass] else FLAT_NAMES_EN[pitchClass]
}

/** Returns the correct enharmonic note name for a pitch class given the key signature. */
fun getEnharmonicNote(pitchClass: Int, keySignature: KeySignature): String {
    val rawName = SHARP_NAMES_EN[pitchClass]
    val keyName = keySignature.keyName
    val scaleNotes = KEY_SCALE_NOTES[keyName]

    if (scaleNotes != null) {
        val spelling = scaleNotes.firstOrNull { EN_NOTE_TO_PITCH_CLASS[it] == pitchClass }
        if (spelling != null) return EN_TO_FR[spelling] ?: spelling
        val chromatic = chromaticSpelling(pitchClass, keySignature)
        return EN_TO_FR[chromatic] ?: chromatic
    }

    // Fallback
    return if (keySignature.useFlats) FLAT_NAMES_FR[pitchClass] else SHARP_NAMES_FR[pitchClass]
}

/** Returns French note name, e.g. "Do#4", "Sib3" */
fun midiToFrench(midi: Int, showOctave: Boolean = true, useFlats: Boolean = false, keySignature: KeySignature? = null): String {
    val name = if (keySignature != null) {
        getEnharmonicNote(midi % 12, keySignature)
    } else {
        val names = if (useFlats) FLAT_NAMES_FR else SHARP_NAMES_FR
        names[midi % 12]
    }
    val octave = midi / 12 - 1 + when {
        name == "Dob" && midi % 12 == 11 -> 1
        name == "Si#" && midi % 12 == 0 -> -1
        else -> 0
    }
    return if (showOctave) "$name$octave" else name
}

/** Returns French note name for a pitch class (0-11) given useFlats flag. */
fun getNoteNameForKey(pitchClass: Int, useFlats: Boolean): String {
    return if (useFlats) FLAT_NAMES_FR[pitchClass] else SHARP_NAMES_FR[pitchClass]
}

// ─── Key detection (Krumhansl-Schmuckler) ────────────────────────────────────

private val MAJOR_PROFILE = doubleArrayOf(6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88)
private val MINOR_PROFILE = doubleArrayOf(6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17)

data class KeySignature(
    val root: Int,
    val isMinor: Boolean,
    val useFlats: Boolean,
    val spelling: String? = null,
    /** The song lowers its fifth degree instead of raising the fourth: Mib rather than Ré# in A minor. */
    val flatFifth: Boolean = false,
) {
    /** Key name for scale lookup, e.g. "Bb-major", "C#-minor" */
    val keyName: String get() {
        val enName = spelling ?: if (useFlats) FLAT_NAMES_EN[root] else SHARP_NAMES_EN[root]
        return "$enName-${if (isMinor) "minor" else "major"}"
    }
    val name: String get() {
        val names = if (useFlats) FLAT_NAMES_FR else SHARP_NAMES_FR
        return "${names[root]} ${if (isMinor) "mineur" else "majeur"}"
    }
}

/**
 * Convert the persisted cross-platform `{ note, mode }` key into the analysis
 * shape used by the native renderers. The stored spelling is authoritative:
 * a user-selected Bb must not be silently redetected as A# on screen load.
 */
fun musicKeySignatureFromStored(
    stored: com.tobietheunknown.pianoteacher.data.model.KeySignature,
): KeySignature? {
    val note = stored.note.trim().replaceFirstChar { it.uppercaseChar() }
    val root = EN_NOTE_TO_PITCH_CLASS[note] ?: return null
    val isMinor = stored.mode.equals("minor", ignoreCase = true)
    val flatMajorKeys = setOf("F", "Bb", "Eb", "Ab", "Db", "Gb", "Cb")
    val flatMinorKeys = setOf("D", "G", "C", "F", "Bb", "Eb", "Ab")
    val useFlats = when {
        note.contains('b') -> true
        note.contains('#') -> false
        isMinor -> note in flatMinorKeys
        else -> note in flatMajorKeys
    }
    return KeySignature(root = root, isMinor = isMinor, useFlats = useFlats, spelling = note)
}

fun detectKeySignature(pitches: List<Int>, durations: List<Double>): KeySignature {
    val distribution = DoubleArray(12)
    for (i in pitches.indices) {
        distribution[pitches[i] % 12] += durations.getOrElse(i) { 1.0 }
    }
    val sum = distribution.sum()
    if (sum > 0) for (i in 0..11) distribution[i] /= sum

    var bestCorr = -2.0
    var bestRoot = 0
    var bestMinor = false

    for (root in 0..11) {
        val rotated = DoubleArray(12) { distribution[(it + root) % 12] }
        val majorCorr = pearsonCorrelation(rotated, MAJOR_PROFILE)
        val minorCorr = pearsonCorrelation(rotated, MINOR_PROFILE)
        if (majorCorr > bestCorr) { bestCorr = majorCorr; bestRoot = root; bestMinor = false }
        if (minorCorr > bestCorr) { bestCorr = minorCorr; bestRoot = root; bestMinor = true }
    }

    // Use flats for flat keys (F, Bb, Eb, Ab, Db, Gb and their relative minors)
    val flatRoots = setOf(5, 10, 3, 8, 1, 6) // F, Bb, Eb, Ab, Db, Gb
    val useFlats = if (bestMinor) {
        // Minor spelling follows the relative major. Looking at the minor tonic
        // itself incorrectly turned C# minor / F# minor into Db minor / Gb minor.
        (bestRoot + 3) % 12 in flatRoots
    } else {
        bestRoot in flatRoots
    }

    return KeySignature(bestRoot, bestMinor, useFlats)
}

/**
 * Key of a whole song. A major key and its relative minor share their notes, so
 * statistics alone often confuse them; the bass of the final chord decides.
 */
fun detectSongKey(song: Song): KeySignature? {
    val notes = song.phrases.flatMap { it.tracks.melody + it.tracks.chords }
    if (notes.isEmpty()) return null
    val detected = detectKeySignature(notes.map { it.pitch }, notes.map { it.duration })
    val lastPhrase = song.phrases.last { it.tracks.melody.isNotEmpty() || it.tracks.chords.isNotEmpty() }
    val ending = groupNotes(lastPhrase.tracks.melody + lastPhrase.tracks.chords).last()
    val relative = (detected.root + if (detected.isMinor) 3 else 9) % 12
    val key = if (ending.notes.minOf { it.pitch } % 12 == relative) {
        KeySignature(relative, !detected.isMinor, detected.useFlats)
    } else detected
    return key.copy(flatFifth = hasFlatFifth(song, key.root))
}

/**
 * Key shown for a song: the one written in the file when the notes agree with
 * it, otherwise the one they suggest. Many programs write C major for lack of
 * an answer, and older imports stored a rough guess. Files also tend to say
 * "major" for every signature, so the notes choose between relative keys.
 */
fun songKey(song: Song): KeySignature? {
    val written = musicKeySignatureFromStored(song.key)
    val detected = detectSongKey(song) ?: return written
    if (written == null || (written.root == detected.root && written.isMinor == detected.isMinor)) {
        return (written ?: detected).copy(flatFifth = detected.flatFifth)
    }
    fun relativeMajor(key: KeySignature) = if (key.isMinor) (key.root + 3) % 12 else key.root
    if (relativeMajor(written) == relativeMajor(detected)) return detected.copy(useFlats = written.useFlats)

    val notes = song.phrases.flatMap { it.tracks.melody + it.tracks.chords }
    fun outside(key: KeySignature) =
        notes.filter { (it.pitch - relativeMajor(key)).mod(12) !in MAJOR_SCALE }.sumOf { it.duration } / notes.sumOf { it.duration }
    if (outside(written) > outside(detected) + 0.03) return detected
    return written.copy(flatFifth = hasFlatFifth(song, written.root))
}

private val MAJOR_SCALE = setOf(0, 2, 4, 5, 7, 9, 11)

/**
 * The note between the fourth and fifth degrees has two names. A measure that
 * also holds the fourth but not the fifth resolves it downwards (a flat); the
 * opposite, upwards (a sharp). Any sign of the usual sharp wins.
 */
private fun hasFlatFifth(song: Song, root: Int): Boolean {
    val measures = song.phrases.flatMap { phrase ->
        (phrase.tracks.melody + phrase.tracks.chords)
            .groupBy({ floor((it.startTime + MEASURE_EPSILON) / song.beatsPerMeasure).toInt() }, { (it.pitch - root).mod(12) })
            .values
    }.filter { 6 in it }
    return measures.any { 5 in it && 7 !in it } && measures.none { 7 in it && 5 !in it }
}

private fun pearsonCorrelation(a: DoubleArray, b: DoubleArray): Double {
    val n = a.size
    val meanA = a.average()
    val meanB = b.average()
    var num = 0.0; var denA = 0.0; var denB = 0.0
    for (i in 0 until n) {
        val da = a[i] - meanA; val db = b[i] - meanB
        num += da * db; denA += da * da; denB += db * db
    }
    val den = kotlin.math.sqrt(denA * denB)
    return if (den == 0.0) 0.0 else num / den
}

// ─── Chord detection (template-based, ported from web app) ───────────────────

data class ChordTemplate(val intervals: List<Int>, val quality: String)

val CHORD_TEMPLATES = listOf(
    // 4-note chords first (more specific = higher priority)
    ChordTemplate(listOf(0,4,5,11), "Maj7add11"),
    ChordTemplate(listOf(0,4,7,11), "Maj7"),
    ChordTemplate(listOf(0,4,7,10), "7"),
    ChordTemplate(listOf(0,3,7,10), "min7"),
    ChordTemplate(listOf(0,3,6,10), "min7b5"),
    ChordTemplate(listOf(0,3,6,9), "dim7"),
    ChordTemplate(listOf(0,5,7,10), "7sus4"),
    ChordTemplate(listOf(0,5,7,11), "Maj7sus4"),
    ChordTemplate(listOf(0,4,7,9), "6"),
    ChordTemplate(listOf(0,3,7,9), "min6"),
    ChordTemplate(listOf(0,2,4,7), "add9"),
    ChordTemplate(listOf(0,2,3,7), "minadd9"),
    // Triads
    ChordTemplate(listOf(0,4,7), "Maj"),
    ChordTemplate(listOf(0,3,7), "min"),
    ChordTemplate(listOf(0,3,6), "dim"),
    ChordTemplate(listOf(0,4,8), "aug"),
    ChordTemplate(listOf(0,2,7), "sus2"),
    ChordTemplate(listOf(0,5,7), "sus4"),
)

/** Check if a set of intervals matches a template (allows extra intervals). */
fun intervalsMatch(intervals: List<Int>, template: List<Int>): Boolean {
    return template.all { t -> t in intervals }
}

data class ChordDetectionResult(
    val rootName: String,
    val quality: String,
    val displayName: String,
    val rootPitchClass: Int
)

/**
 * Identify a chord from an array of MIDI pitches.
 * Prefers the lowest note as root, then tries other pitch classes.
 */
fun identifyChord(midiPitches: List<Int>, useFlats: Boolean = false): ChordDetectionResult? {
    if (midiPitches.isEmpty()) return null
    val pitchClasses = midiPitches.map { it % 12 }.toSet().toList()
    if (pitchClasses.size < 3) return null

    val lowestPitchClass = midiPitches.min() % 12
    val orderedRoots = listOf(lowestPitchClass) + pitchClasses.filter { it != lowestPitchClass }

    for (exact in listOf(true, false)) {
    for (root in orderedRoots) {
        val intervals = pitchClasses.map { ((it - root + 12) % 12) }.sorted()
        for (template in CHORD_TEMPLATES) {
            if ((!exact || intervals.size == template.intervals.size) && intervalsMatch(intervals, template.intervals)) {
                val rootName = getNoteNameForKey(root, useFlats)
                val displayName = formatChordDisplayName(rootName, template.quality)
                return ChordDetectionResult(rootName, template.quality, displayName, root)
            }
        }
    }
    }
    return null
}

/**
 * Format chord display name with the major/minor casing convention:
 * every note starts with a capital — minor → Capitalized root ("Do"),
 * Major → UPPERCASE root ("DO"). The casing alone carries the quality;
 * extensions keep their digits (min7 → "Do 7", Maj7 → "DO Maj7").
 */
fun formatChordDisplayName(rootName: String, quality: String): String {
    val isMinor = quality.startsWith("min")
    val root = if (isMinor) {
        rootName.replaceFirstChar { it.uppercaseChar() }
            .let { it.first() + it.drop(1).lowercase() }
    } else {
        rootName.uppercase()
    }
    return when {
        quality == "Maj" || quality == "min" -> root
        isMinor -> {
            val suffix = quality.removePrefix("min")
            if (suffix.isEmpty()) root else "$root $suffix"
        }
        else -> "$root $quality"
    }
}

// ─── Legacy ChordInfo adapter (keeps existing callers working) ───────────────

data class ChordInfo(
    val name: String,       // "ré", "SOL", "SOL 7"…
    val bassNote: String? = null,
    val isArpeggio: Boolean = false
)

/** Detects chord name from a set of MIDI pitches. Returns null if unrecognised. */
fun detectChord(pitches: Collection<Int>, useFlats: Boolean = false): ChordInfo? {
    if (pitches.size < 2) return null
    val pitchList = pitches.toList()
    val result = identifyChord(pitchList, useFlats) ?: return null

    // Determine bass note (lowest pitch)
    val lowestPitch = pitchList.min()
    val lowestPc = lowestPitch % 12
    val bassNote = if (lowestPc != result.rootPitchClass) {
        getNoteNameForKey(lowestPc, useFlats)
    } else null

    return ChordInfo(name = result.displayName, bassNote = bassNote)
}

/**
 * Detects chord from a sequence of notes, treating them as an arpeggio
 * if the time spread is > [arpeggioThreshold] beats.
 */
fun detectChordOrArpeggio(
    pitches: List<Int>,
    startTimes: List<Double>,
    arpeggioThreshold: Double = 0.4,
    useFlats: Boolean = false
): ChordInfo? {
    if (pitches.isEmpty()) return null
    val chord = detectChord(pitches, useFlats) ?: return null
    val isArp = if (startTimes.size >= 2) {
        (startTimes.max() - startTimes.min()) > arpeggioThreshold
    } else false
    return chord.copy(isArpeggio = isArp)
}
