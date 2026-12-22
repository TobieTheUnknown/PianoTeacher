/**
 * Sheet music rendering helpers — JS port of utils/MusicUtils.kt + the staff
 * geometry in ui/learning/LearningScreen.kt (GrandStaffCanvas).
 *
 * Coordinate convention: "diatonic" indexes scale degrees on the staff, where
 * C4 (middle C) = 35 (octave 4 × 7 steps + step index 0). One staff line or
 * space is one half-step in diatonic units, so vertical position on the staff
 * is `(topDiatonic - d) * (lineSpacing / 2)`.
 */

import { pulseLength, quarterNotesPerMeasure } from './timing.js';
import { getMidiNumber, getEnharmonicNote, getNoteNameFromMidi, normalizeKeySignature } from '../models/song.js';
import { toWrittenNotes } from './noteTiming.js';

// ─── Color palette (fallbacks — live values come from CSS vars at runtime) ───
//
// The canvas can't read CSS custom properties directly, so the React layer
// resolves the theme tokens (see resolveSheetTheme) and passes them into
// renderMeasure() via opts.theme. These constants are only fallbacks used when
// no theme is supplied (e.g. in tests).

export const COLOR_MELODY = '#22D3EE';      // --hand-right (right hand / treble)
export const COLOR_CHORDS = '#EC4899';      // --hand-left  (left hand / bass)
export const COLOR_PLAYING = '#3b82f6';     // --accent — currently playing
export const COLOR_STAFF_LINE = 'rgba(255, 255, 255, 0.14)';
export const COLOR_LEDGER = 'rgba(255, 255, 255, 0.45)';
export const COLOR_CLEF = 'rgba(255, 255, 255, 0.42)';
export const COLOR_KEYSIG = 'rgba(255, 255, 255, 0.66)';
export const COLOR_BRACKET = 'rgba(255, 255, 255, 0.30)';
export const COLOR_BAR = 'rgba(255, 255, 255, 0.22)';
export const COLOR_MEASURE_NUM = '#64748B';

const DEFAULT_SHEET_THEME = {
    melody: COLOR_MELODY,
    chords: COLOR_CHORDS,
    accent: COLOR_PLAYING,
    staffLine: COLOR_STAFF_LINE,
    ledger: COLOR_LEDGER,
    clef: COLOR_CLEF,
    keySig: COLOR_KEYSIG,
    bracket: COLOR_BRACKET,
    bar: COLOR_BAR,
    measureNum: COLOR_MEASURE_NUM,
};

/**
 * Read the live theme tokens from the DOM so the canvas renderer follows the
 * theme editor (accent / hand-color presets). Falls back to the static palette
 * when no document is available. Call from React and memoise on the theme key.
 */
export function resolveSheetTheme(rootEl) {
    if (typeof window === 'undefined' || !rootEl) return DEFAULT_SHEET_THEME;
    const cs = getComputedStyle(rootEl);
    const v = (name, fallback) => {
        const raw = cs.getPropertyValue(name);
        return raw && raw.trim() ? raw.trim() : fallback;
    };
    return {
        melody: v('--hand-right', COLOR_MELODY),
        chords: v('--hand-left', COLOR_CHORDS),
        accent: v('--accent', COLOR_PLAYING),
        staffLine: v('--sheet-staff-line', COLOR_STAFF_LINE),
        ledger: v('--sheet-ledger', COLOR_LEDGER),
        clef: v('--text-secondary', COLOR_CLEF),
        keySig: v('--text-secondary', COLOR_KEYSIG),
        bracket: v('--border-strong', COLOR_BRACKET),
        bar: v('--border-strong', COLOR_BAR),
        measureNum: v('--text-tertiary', COLOR_MEASURE_NUM),
    };
}

// ─── Duration → engraving classification ─────────────────────────────────────

/**
 * Classify a note duration (in quarter-note beats) into engraving attributes.
 * Pragmatic, not exhaustive: maps to the nearest standard value and detects
 * dotted notes (≈1.5× a base value).
 *
 * Returns:
 *   filled  — solid notehead (quarter and shorter) vs hollow (half / whole)
 *   stem    — whether the note carries a stem (whole notes don't)
 *   flags   — number of flags/beams (0 = quarter+, 1 = eighth, 2 = sixteenth…)
 *   dotted  — augmentation dot present
 */
export function classifyDuration(durationBeats) {
    const d = durationBeats > 0 ? durationBeats : 1;
    // Base values in quarter-note beats: whole=4, half=2, quarter=1, eighth=0.5…
    const BASES = [
        { beats: 4, filled: false, stem: false, flags: 0 }, // whole
        { beats: 2, filled: false, stem: true, flags: 0 },  // half
        { beats: 1, filled: true, stem: true, flags: 0 },   // quarter
        { beats: 0.5, filled: true, stem: true, flags: 1 }, // eighth
        { beats: 0.25, filled: true, stem: true, flags: 2 },// sixteenth
        { beats: 0.125, filled: true, stem: true, flags: 3 },
        { beats: 0.0625, filled: true, stem: true, flags: 4 },
        { beats: 0.03125, filled: true, stem: true, flags: 5 },
    ];
    let best = BASES[2];
    let bestErr = Infinity;
    let dotted = false;
    for (const base of BASES) {
        // plain
        let err = Math.abs(d - base.beats) / base.beats;
        if (err < bestErr) { bestErr = err; best = base; dotted = false; }
        // dotted (1.5×)
        err = Math.abs(d - base.beats * 1.5) / (base.beats * 1.5);
        if (err < bestErr) { bestErr = err; best = base; dotted = true; }
    }
    return { ...best, dotted };
}

// ─── Diatonic mapping ────────────────────────────────────────────────────────

const CHROMATIC_TO_DIATONIC_SHARP = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const CHROMATIC_TO_DIATONIC_FLAT  = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];

/**
 * Convert a MIDI pitch to a diatonic index on the staff. Octave × 7 + step.
 * Step 0 = C, 1 = D, …, 6 = B. Useful for vertical positioning.
 */
export function midiToDiatonic(midi, useFlats = false) {
    const octave = Math.floor(midi / 12);
    const chroma = ((midi % 12) + 12) % 12;
    const table = useFlats ? CHROMATIC_TO_DIATONIC_FLAT : CHROMATIC_TO_DIATONIC_SHARP;
    return octave * 7 + table[chroma];
}

export function isBlackKey(midi) {
    const c = ((midi % 12) + 12) % 12;
    return c === 1 || c === 3 || c === 6 || c === 8 || c === 10;
}

/**
 * Normalize a note's pitch field to a MIDI integer.
 * Web stores pitch as either a number (already MIDI) or a string ("C4").
 */
export function normalizePitch(pitchField) {
    if (typeof pitchField === 'number') return pitchField;
    return getMidiNumber(pitchField);
}

// ─── Clef configurations ─────────────────────────────────────────────────────

/**
 * Diatonic values on each clef's staff lines, BOTTOM to TOP:
 * Treble: E4=37, G4=39, B4=41, D5=43, F5=45  (G clef anchors on G4=39, second line)
 * Bass:   G2=25, B2=27, D3=29, F3=31, A3=33  (F clef anchors on F3=31, fourth line)
 *
 * keyLineFromTop: which line (0 = topmost) the clef glyph anchors on.
 * anchorFrac:     vertical fraction of glyph height at which to anchor.
 * fontScale:      glyph font size as a fraction of staffH.
 */
export const TREBLE_CLEF = {
    name: 'Sol',
    glyph: '𝄞',
    keyDiatonic: 39,
    keyLineFromTop: 3,
    lines: [37, 39, 41, 43, 45],
    anchorFrac: 0.62,
    fontScale: 1.2,
    extraYOffset: 0,
};

export const BASS_CLEF = {
    name: 'Fa',
    glyph: '𝄢',
    keyDiatonic: 31,
    keyLineFromTop: 1,
    lines: [25, 27, 29, 31, 33],
    anchorFrac: 0.44,
    fontScale: 0.95,
    extraYOffset: -2,
};

// ─── Key signature accidentals ───────────────────────────────────────────────

// Diatonic positions of accidentals on the treble staff, in canonical order.
// Sharps go FCGDAEB; flats go BEADGCF.
export const TREBLE_SHARP_POS = [45, 42, 46, 43, 40, 44, 41]; // F5,C5,G5,D5,A4,E5,B4
export const TREBLE_FLAT_POS  = [41, 44, 40, 43, 39, 42, 38]; // B4,E5,A4,D5,G4,C5,F4
// Bass staff is 14 diatonic steps (2 octaves) below treble.
export const BASS_SHARP_POS   = [31, 28, 32, 29, 26, 30, 27];
export const BASS_FLAT_POS    = [27, 30, 26, 29, 25, 28, 24];

/**
 * Number of sharps or flats for a given KeySignature-ish object.
 * Accepts either { root: 0..11, isMinor, useFlats } (Kotlin shape) or the web's
 * { note: 'C', mode: 'major' } shape — we convert to MIDI root + isMinor.
 */
export function keySignatureAccidentalCount(keySig) {
    if (!keySig) return 0;
    const normalized = toKotlinKeySig(keySig);
    if (!normalized) return 0;
    const { root, isMinor, useFlats } = normalized;
    const majorRoot = isMinor ? ((root + 3) % 12) : root;
    if (useFlats) {
        // Flat major keys: F(5)=1, Bb(10)=2, Eb(3)=3, Ab(8)=4, Db(1)=5, Gb(6)=6
        return ({ 5: 1, 10: 2, 3: 3, 8: 4, 1: 5, 6: 6, 11: 7 })[majorRoot] || 0;
    }
    // Sharp major keys: G(7)=1, D(2)=2, A(9)=3, E(4)=4, B(11)=5, F#(6)=6
    return ({ 7: 1, 2: 2, 9: 3, 4: 4, 11: 5, 6: 6, 1: 7 })[majorRoot] || 0;
}

const NOTE_NAME_TO_PITCHCLASS = {
    'C': 0, 'C#': 1, 'Db': 1,
    'D': 2, 'D#': 3, 'Eb': 3,
    'E': 4,
    'F': 5, 'F#': 6, 'Gb': 6,
    'G': 7, 'G#': 8, 'Ab': 8,
    'A': 9, 'A#': 10, 'Bb': 10,
    'B': 11, 'Cb': 11, 'Fb': 4, 'E#': 5, 'B#': 0,
};

const FLAT_KEYS_MAJOR = new Set(['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Cb']);
const FLAT_KEYS_MINOR = new Set(['D', 'G', 'C', 'F', 'Bb', 'Eb', 'Ab']);

/** Convert a web-shape key (`{ note, mode }`) to the Kotlin shape. */
export function toKotlinKeySig(keySig) {
    if (!keySig) return null;
    // Already Kotlin shape
    if (typeof keySig === 'object' && 'root' in keySig && 'isMinor' in keySig) return keySig;
    const normalized = normalizeKeySignature(keySig, null);
    if (!normalized) return null;
    const note = normalized.note;
    const mode = normalized.mode;
    const root = NOTE_NAME_TO_PITCHCLASS[note] ?? 0;
    const isMinor = mode === 'minor';
    const useFlats = isMinor ? FLAT_KEYS_MINOR.has(note) : FLAT_KEYS_MAJOR.has(note);
    return { root, isMinor, useFlats, keyName: `${note}-${mode}`, ...(normalized.flatFifth && { flatFifth: true }) };
}

/**
 * The note between the fourth and fifth degrees has two names: Ré# or Mib in A
 * minor. A measure that also holds the fourth but not the fifth resolves it
 * downwards (a flat); the opposite, upwards (a sharp). Any sign of the usual
 * sharp wins. Returns the song itself, or a copy whose key says `flatFifth`.
 */
export function withChromaticSpelling(song) {
    const key = toKotlinKeySig(song?.key);
    if (!key || !song.phrases) return song;
    const beatsPerMeasure = quarterNotesPerMeasure(song.timeSignature);
    const measures = song.phrases.flatMap(phrase => {
        const degrees = new Map();
        for (const note of [...(phrase.tracks?.melody || []), ...(phrase.tracks?.chords || [])]) {
            const index = Math.floor((note.startTime + 1e-9) / beatsPerMeasure);
            if (!degrees.has(index)) degrees.set(index, new Set());
            degrees.get(index).add((getMidiNumber(note.pitch) - key.root + 120) % 12);
        }
        return [...degrees.values()];
    }).filter(degrees => degrees.has(6));
    const falling = measures.some(degrees => degrees.has(5) && !degrees.has(7));
    const rising = measures.some(degrees => degrees.has(7) && !degrees.has(5));
    return falling && !rising ? { ...song, key: { ...normalizeKeySignature(song.key), flatFifth: true } } : song;
}

/** Key-aware spelling and per-measure accidental memory, independent of canvas. */
export function spellMidiForStaff(midi, keySig, useFlats = false) {
    const raw = getNoteNameFromMidi(midi).replace(/-?\d+$/, '');
    const converted = toKotlinKeySig(keySig);
    const webKey = converted?.keyName ? (() => {
        const [note, mode] = converted.keyName.split('-');
        return { note, mode, flatFifth: converted.flatFifth };
    })() : null;
    const names = useFlats ? ['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B'] : null;
    const name = webKey ? getEnharmonicNote(raw, webKey) : (names?.[midi % 12] || raw);
    const offset = getMidiNumber(`${name}4`) - 60;
    const octave = (midi - offset) / 12;
    return { name, diatonic: octave * 7 + 'CDEFGAB'.indexOf(name[0]), accidental: name.includes('#') ? 1 : name.includes('b') ? -1 : 0 };
}

export function createAccidentalState(keySig) {
    const converted = toKotlinKeySig(keySig);
    const count = keySignatureAccidentalCount(keySig);
    const order = converted?.useFlats ? 'BEADGCF' : 'FCGDAEB';
    const defaults = new Map([...order.slice(0, count)].map(letter => [letter, converted?.useFlats ? -1 : 1]));
    const state = new Map();
    return spelled => {
        const previous = state.get(spelled.diatonic) ?? defaults.get(spelled.name[0]) ?? 0;
        state.set(spelled.diatonic, spelled.accidental);
        return previous === spelled.accidental ? null : spelled.accidental === 0 ? '♮' : spelled.accidental > 0 ? '♯' : '♭';
    };
}

// ─── Octave shift heuristics (Oct ±N labels) ─────────────────────────────────

/**
 * Suggest an octave shift (in diatonic steps, multiples of 7) for the upper
 * staff in STANDARD mode based on median pitch. Returns 0 if median is within
 * the staff center range; ±7 for one octave shift; ±14 for two.
 */
export function suggestUpperOctaveShift(melodyNotes, clef = TREBLE_CLEF, useFlats = false) {
    const ds = melodyNotes.map(n => midiToDiatonic(normalizePitch(n.pitch), useFlats));
    return medianOctaveShift(ds, clef);
}

export function suggestLowerOctaveShift(chordNotes, clef = BASS_CLEF, useFlats = false) {
    const ds = chordNotes.map(n => midiToDiatonic(normalizePitch(n.pitch), useFlats));
    return medianOctaveShift(ds, clef);
}

function medianOctaveShift(diatonics, clef) {
    if (diatonics.length === 0) return 0;
    const sorted = [...diatonics].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const staffCenter = (clef.lines[0] + clef.lines[clef.lines.length - 1]) / 2;
    const surplus = median - staffCenter;
    if (surplus >= 14)  return -14;
    if (surplus >= 7)   return -7;
    if (surplus <= -14) return 14;
    if (surplus <= -7)  return 7;
    return 0;
}

export function octaveShiftLabel(shift) {
    if (shift >= 14) return '15mb';
    if (shift >= 7)  return '8vb';
    if (shift <= -14) return '15ma';
    if (shift <= -7)  return '8va';
    return '';
}

// ─── Measure slicing ─────────────────────────────────────────────────────────

/**
 * Slice a phrase's tracks into per-measure note lists. Sustained notes are
 * represented by clipped display fragments carrying tie flags. startTime is
 * preserved (absolute within the phrase) so callers can compute fraction as
 * `(note.startTime - measureIndex * beatsPerMeasure) / beatsPerMeasure`.
 */
export function slicePhraseIntoMeasures(phrase, beatsPerMeasure = 4) {
    if (!phrase) return [];
    const length = phrase.length || 1;
    const measures = [];
    const EPSILON = 1e-9;
    for (let m = 0; m < length; m++) {
        const measureStart = m * beatsPerMeasure;
        const measureEnd = measureStart + beatsPerMeasure;
        const fragments = notes => notes.flatMap(note => {
            const noteStart = note.startTime ?? 0;
            const noteEnd = noteStart + Math.max(0, note.duration ?? 0);
            if (noteEnd <= measureStart + EPSILON || noteStart >= measureEnd - EPSILON) return [];
            const start = Math.max(noteStart, measureStart);
            const end = Math.min(noteEnd, measureEnd);
            if (end - start <= EPSILON) return [];
            return [{
                ...note,
                startTime: start,
                duration: end - start,
                tieFromPrevious: noteStart < measureStart - EPSILON,
                tieToNext: noteEnd > measureEnd + EPSILON,
            }];
        });
        const melody = fragments(phrase.tracks?.melody || []);
        const chords = fragments(phrase.tracks?.chords || []);
        measures.push({ measureIndex: m, measureStart, melodyNotes: melody, chordNotes: chords });
    }
    return measures;
}

/**
 * Flatten a Song's phrases into a single list of measures, each tagged with
 * the phrase index and a globalIndex.
 */
export function flattenSongMeasures(song, beatsPerMeasure = 4) {
    if (!song || !song.phrases) return [];
    const out = [];
    let globalIndex = 0;
    const pulse = pulseLength(song.timeSignature);
    song.phrases.forEach((phrase, phraseIndex) => {
        // Engrave written values, not the performed timing stored in the song.
        const written = { ...phrase, tracks: {
            melody: toWrittenNotes(phrase.tracks?.melody, pulse),
            chords: toWrittenNotes(phrase.tracks?.chords, pulse),
        } };
        const measures = slicePhraseIntoMeasures(written, beatsPerMeasure);
        measures.forEach((m) => {
            out.push({
                ...m,
                phraseIndex,
                phraseName: phrase.name,
                globalIndex: globalIndex++,
            });
        });
    });
    return out;
}

// ─── Beam grouping ───────────────────────────────────────────────────────────

/**
 * Partition a time-ordered list of beamable chord-items (eighth or shorter,
 * i.e. dur.stem && dur.flags >= 1) into beam groups for a single staff.
 *
 * Android mirrors this — the time signature determines the musical pulse:
 * simple meters beam by denominator beat, compound 6/8, 9/8 and 12/8 by
 * dotted-quarter beat.
 * where each `item` exposes { startBeat, durationBeats, flags } and the result
 * is a list of groups, each an array of indices INTO `items` (ascending).
 *
 * Cut rules (a group ends — next item starts a new group — when any holds):
 *   (a) time gap: next.startBeat > cur.startBeat + cur.durationBeats + 0.03
 *       (a rest or non-adjacent note sits between them).
 *   (b) musical beat boundary determined by the time signature.
 * Non-beamable notes (quarter or longer) are simply not present in `items`, so
 * an intervening quarter manifests as a time gap (rule a) and cuts the group.
 *
 * @param {Array<{startBeat:number,durationBeats:number,flags:number}>} items
 * @param {{numerator:number,denominator:number}} timeSignature
 * @returns {number[][]} groups of indices into `items`
 */
export function computeBeamGroups(items, timeSignature = { numerator: 4, denominator: 4 }) {
    const groups = [];
    const numerator = timeSignature?.numerator || 4;
    const denominator = timeSignature?.denominator || 4;
    const denominatorBeat = 4 / denominator;
    const compound = denominator === 8 && numerator > 3 && numerator % 3 === 0;
    const beatUnit = compound ? denominatorBeat * 3 : denominatorBeat;
    const voices = new Map();
    items.forEach((item, index) => {
        const voice = item.voice ?? 0;
        if (!voices.has(voice)) voices.set(voice, []);
        voices.get(voice).push(index);
    });
    for (const indices of voices.values()) {
      let cur = [];
      for (const i of indices) {
        if (cur.length === 0) { cur = [i]; continue; }
        const prev = items[cur[cur.length - 1]];
        const it = items[i];
        // (a) time gap — a rest or a non-beamable note sits between.
        const gap = it.startBeat > prev.startBeat + prev.durationBeats + 0.03;
        const overlap = it.startBeat < prev.startBeat + prev.durationBeats - 1e-9;
        const crossedBeat =
            Math.floor(it.startBeat / beatUnit) !== Math.floor(prev.startBeat / beatUnit);
        if (gap || overlap || crossedBeat) {
            groups.push(cur);
            cur = [i];
        } else {
            cur.push(i);
        }
      }
      if (cur.length) groups.push(cur);
    }
    return groups.sort((a, b) => a[0] - b[0]);
}

// ─── Horizontal geometry ─────────────────────────────────────────────────────
//
// The "header" is the fixed zone drawn at the LEFT of a system's first measure:
// clef, key signature and — on the very first system — time signature. The
// React layer needs its exact width so the measures of a system share equal
// MUSICAL widths and barlines line up in a clean grid, and the playhead overlay
// needs the note area. Renderer and React both use the helpers below.

const KEY_SIGNATURE_STEP = 0.95; // staff spaces between two accidentals

function clefZoneWidth(lineSpacing) {
    return Math.max(lineSpacing * 2.9, 22);
}

function keySignatureWidth(count, lineSpacing) {
    return count > 0 ? (count * KEY_SIGNATURE_STEP + 0.6) * lineSpacing : 0;
}

function timeSignatureWidth(lineSpacing) {
    return lineSpacing * 2.2 + 4;
}

/** Width of the clef + key signature [+ time signature] zone, in px. */
export function computeHeaderWidth({ lineSpacing, keySig, showTimeSig = false }) {
    return clefZoneWidth(lineSpacing)
        + keySignatureWidth(keySignatureAccidentalCount(keySig), lineSpacing)
        + (showTimeSig ? timeSignatureWidth(lineSpacing) : 0);
}

/**
 * Pixel range in which note onsets are laid out. `clefChange` reserves room for
 * a new clef before the closing barline; the plan tells how far accidentals
 * reach to the left of the first notes.
 *
 * Time runs evenly, except that a note carrying an accidental moves away from
 * the note before it when the sign would touch it. `points` lists the resulting
 * [fraction of the measure, x] breakpoints, see `xAtFraction`.
 */
export function computeNoteArea({ width, lineSpacing, plan, headerWidth = 0, clefChange = false, beatsPerMeasure = 4 }) {
    const lead = Math.max(...plan.map(staff => staff.lead));
    const start = headerWidth + 6 + lineSpacing * (1.5 + lead);
    const end = width - 4 - lineSpacing * (clefChange ? 2.6 : 0.6);
    const area = { start, end: Math.max(start + 1, end) };
    return { ...area, points: spreadAccidentals(area, plan, lineSpacing, beatsPerMeasure) };
}

function spreadAccidentals({ start, end }, plan, lineSpacing, beatsPerMeasure) {
    const wanted = [];
    for (const { chords } of plan) {
        chords.forEach((chord, i) => {
            const previous = chords.slice(0, i).findLast(other => other.start < chord.start - 1e-6);
            if (!previous) return;
            // A flag hangs right of its stem, which is on the right when it points up.
            const flag = previous.flags > 0 && !previous.beamed ? (previous.stemUp ? 1 : 0.4) : 0;
            if (chord.left > 0 || flag) {
                wanted.push({ from: previous.start, to: chord.start, room: (1.35 + chord.left + flag) * lineSpacing });
            }
        });
    }
    // Extra room for one note narrows the others: settle in a few passes.
    const total = end - start;
    let extras = [];
    for (let pass = 0; pass < 3; pass++) {
        const even = total - extras.reduce((sum, { extra }) => sum + extra, 0);
        extras = wanted.map(({ from, to, room }) => ({ from, to, extra: Math.max(0, room - even * (to - from) / beatsPerMeasure) }))
            .filter(({ extra }) => extra > 0);
        const sum = extras.reduce((acc, { extra }) => acc + extra, 0);
        if (sum > total * 0.4) extras.forEach(item => { item.extra *= total * 0.4 / sum; });
    }
    const even = total - extras.reduce((sum, { extra }) => sum + extra, 0);
    const beats = [...new Set([0, beatsPerMeasure, ...extras.flatMap(({ from, to }) => [from, to])])].sort((a, b) => a - b);
    return beats.map(beat => [
        beat / beatsPerMeasure,
        start + even * beat / beatsPerMeasure
            + extras.reduce((sum, { from, to, extra }) => sum + extra * Math.max(0, Math.min(1, (beat - from) / (to - from))), 0),
    ]);
}

/** Position of a moment of the measure (0 to 1) along `points`. */
export function xAtFraction(points, fraction) {
    const t = Math.max(0, Math.min(1, fraction));
    const next = Math.max(1, points.findIndex(([at]) => at >= t));
    const [[t0, x0], [t1, x1]] = [points[next - 1], points[next]];
    return x0 + (x1 - x0) * (t - t0) / (t1 - t0);
}

// ─── Drawing ─────────────────────────────────────────────────────────────────

const MUSIC_FONT = '"Noto Music", "Bravura", "Symbola", "Times New Roman", serif';

/**
 * Write a music symbol with the page's music font. A context that knows the
 * outlines (see pdfCanvas.js) draws those instead: `anchorY` is the line or
 * pitch the symbol refers to and `space` its staff space.
 */
function fillMusicSymbol(ctx, symbol, x, y, { anchorY = y, space }) {
    if (ctx.fillMusicGlyph) ctx.fillMusicGlyph(symbol, x, anchorY, space);
    else ctx.fillText(symbol, x, y);
}

function drawClef(ctx, clef, x, staffY, lineSpacing, color, scale = 1) {
    const size = lineSpacing * 4 * clef.fontScale * scale;
    const anchorY = staffY + clef.keyLineFromTop * lineSpacing;
    ctx.fillStyle = color;
    ctx.font = `${size}px ${MUSIC_FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    // Anchor a fraction of the glyph's height on the line the clef names.
    fillMusicSymbol(ctx, clef.glyph, x, anchorY + size * (0.85 - clef.anchorFrac) - clef.extraYOffset * scale,
        { anchorY, space: lineSpacing * scale });
}

function drawRest(ctx, rest, x, staffY, lineSpacing, color) {
    const y = staffY + rest.y * lineSpacing;
    ctx.save();
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.8;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const whole = rest.fullMeasure || !rest.stem;
    if (whole || !rest.filled) {
        // Whole rests hang from the fourth line, half rests sit on the third.
        const top = whole ? y - lineSpacing : y - lineSpacing * 0.5;
        ctx.fillRect(x - lineSpacing * 0.6, top, lineSpacing * 1.2, lineSpacing * 0.5);
    } else if (rest.flags === 0) {
        ctx.lineWidth = lineSpacing * 0.18;
        ctx.beginPath();
        ctx.moveTo(x - lineSpacing * 0.25, y - lineSpacing * 1.35);
        ctx.lineTo(x + lineSpacing * 0.3, y - lineSpacing * 0.6);
        ctx.stroke();
        ctx.lineWidth = lineSpacing * 0.36;
        ctx.beginPath();
        ctx.moveTo(x + lineSpacing * 0.24, y - lineSpacing * 0.55);
        ctx.lineTo(x - lineSpacing * 0.12, y - lineSpacing * 0.05);
        ctx.stroke();
        ctx.lineWidth = lineSpacing * 0.18;
        ctx.beginPath();
        ctx.moveTo(x - lineSpacing * 0.14, y - lineSpacing * 0.05);
        ctx.lineTo(x + lineSpacing * 0.35, y + lineSpacing * 0.62);
        ctx.quadraticCurveTo(x - lineSpacing * 0.5, y + lineSpacing * 0.45, x + lineSpacing * 0.08, y + lineSpacing * 1.3);
        ctx.stroke();
    } else {
        // One hook per subdivision, on a slanted stem.
        const bottom = y + lineSpacing * (rest.flags > 1 ? 2 : 1);
        const height = lineSpacing * (1.7 + (rest.flags - 1));
        const stemAt = at => x + lineSpacing * 0.4 - (at - (bottom - height)) * 0.28;
        ctx.lineWidth = lineSpacing * 0.13;
        ctx.beginPath();
        ctx.moveTo(stemAt(bottom - height), bottom - height);
        ctx.lineTo(stemAt(bottom), bottom);
        ctx.stroke();
        for (let hook = 0; hook < rest.flags; hook++) {
            const hookY = bottom - height + hook * lineSpacing;
            const dotX = stemAt(hookY) - lineSpacing * 0.72;
            ctx.beginPath();
            ctx.arc(dotX, hookY + lineSpacing * 0.08, lineSpacing * 0.21, 0, Math.PI * 2);
            ctx.fill();
            ctx.beginPath();
            ctx.moveTo(dotX, hookY + lineSpacing * 0.24);
            ctx.quadraticCurveTo(dotX + lineSpacing * 0.5, hookY + lineSpacing * 0.34, stemAt(hookY), hookY);
            ctx.stroke();
        }
    }
    if (rest.dotted && !rest.fullMeasure) {
        ctx.beginPath();
        ctx.arc(x + lineSpacing * 0.95, y - lineSpacing * 0.5, lineSpacing * 0.17, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

function drawFlags(ctx, x, tipY, stemUp, count, lineSpacing) {
    const dir = stemUp ? 1 : -1;
    for (let flag = 0; flag < count; flag++) {
        const y = tipY + flag * lineSpacing * 0.8 * dir;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.bezierCurveTo(
            x + lineSpacing * 0.1, y + dir * lineSpacing * 0.8,
            x + lineSpacing * 1.35, y + dir * lineSpacing * 1.1,
            x + lineSpacing * 0.75, y + dir * lineSpacing * 2.3,
        );
        ctx.bezierCurveTo(
            x + lineSpacing * 0.95, y + dir * lineSpacing * 1.4,
            x + lineSpacing * 0.4, y + dir * lineSpacing * 1.05,
            x, y + dir * lineSpacing * 0.85,
        );
        ctx.closePath();
        ctx.fill();
    }
}

/** Ties of a chord fan outwards; others follow the voice, or leave the middle line. */
function tieUp(plan, chord, position) {
    if (chord.heads.length > 1) return position >= chord.heads.length / 2;
    return plan.chords.some(c => c.voice > 0) ? chord.voice === 0 : chord.heads[0].y <= 2;
}

/** Tapered tie between two noteheads; `up` arches it above the notes. */
function drawTie(ctx, fromX, toX, y, up, lineSpacing) {
    if (toX - fromX < 3) return;
    const dir = up ? -1 : 1;
    const arch = lineSpacing * Math.min(1, 0.45 + (toX - fromX) / 250) * dir;
    const middle = (fromX + toX) / 2;
    ctx.beginPath();
    ctx.moveTo(fromX, y);
    ctx.quadraticCurveTo(middle, y + arch * 1.6, toX, y);
    ctx.quadraticCurveTo(middle, y + arch * 1.6 - dir * lineSpacing * 0.34, fromX, y);
    ctx.fill();
}

function drawOrnament(ctx, kind, x, y, lineSpacing) {
    if (kind === 'trill') {
        ctx.font = `italic 700 ${lineSpacing * 1.6}px Georgia, serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('tr', x, y);
        return;
    }
    const w = lineSpacing * 0.42;
    ctx.lineWidth = lineSpacing * 0.24;
    ctx.beginPath();
    for (let i = -2; i <= 2; i++) {
        ctx[i === -2 ? 'moveTo' : 'lineTo'](x + i * w, y + (i % 2 ? -1 : 1) * lineSpacing * 0.22);
    }
    ctx.stroke();
    if (kind === 'mordent-lower') {
        ctx.lineWidth = lineSpacing * 0.13;
        ctx.beginPath();
        ctx.moveTo(x, y - lineSpacing * 0.7);
        ctx.lineTo(x, y + lineSpacing * 0.7);
        ctx.stroke();
    }
}

/** Draw the notes, stems, beams, rests and ties planned for one staff. */
function drawStaffMusic(ctx, plan, { staffY, lineSpacing, area, width, beatsPerMeasure, color, theme, showStems, previous, next: following }) {
    const headRx = lineSpacing * 0.6;
    const headRy = lineSpacing * 0.46;
    const headWidth = headRx * 1.86;
    const stemWidth = Math.max(1.1, lineSpacing * 0.13);
    const yOf = y => staffY + y * lineSpacing;
    const xOf = beat => xAtFraction(area.points, beat / beatsPerMeasure);
    const chordX = chord => xOf(chord.start) + chord.shift * headWidth * 1.1;
    const stemX = chord => chordX(chord) + (chord.stemUp ? 1 : -1) * (headRx * 0.94 - stemWidth / 2);

    // Ledger lines first, so noteheads sit on top of them.
    ctx.strokeStyle = theme.ledger;
    ctx.lineWidth = 1;
    for (const chord of plan.chords) {
        const lines = new Map();
        for (const head of chord.heads) {
            const x = chordX(chord) + head.side * headWidth;
            const include = line => {
                const range = lines.get(line) || [Infinity, -Infinity];
                lines.set(line, [Math.min(range[0], x), Math.max(range[1], x)]);
            };
            for (let line = -1; line >= head.y; line--) include(line);
            for (let line = 5; line <= head.y; line++) include(line);
        }
        for (const [line, [from, to]] of lines) {
            ctx.beginPath();
            ctx.moveTo(from - headRx * 1.5, yOf(line));
            ctx.lineTo(to + headRx * 1.5, yOf(line));
            ctx.stroke();
        }
    }

    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    plan.chords.forEach((chord, index) => {
        const x = chordX(chord);
        const leftmost = x + Math.min(...chord.heads.map(h => h.side)) * headWidth;
        const rightmost = x + Math.max(...chord.heads.map(h => h.side)) * headWidth;
        const dots = new Set();
        for (const [position, head] of chord.heads.entries()) {
            const headX = x + head.side * headWidth;
            const y = yOf(head.y);
            ctx.save();
            ctx.translate(headX, y);
            ctx.rotate(-0.34);
            ctx.beginPath();
            ctx.ellipse(0, 0, headRx, headRy, 0, 0, Math.PI * 2);
            if (!head.filled) {
                // Counter-rotated hole: thick sides, thin top and bottom.
                ctx.ellipse(0, 0, headRx * (chord.stem ? 0.82 : 0.62), headRy * (chord.stem ? 0.5 : 0.72), chord.stem ? 0 : 0.7, 0, Math.PI * 2);
            }
            ctx.fill('evenodd');
            ctx.restore();

            if (head.accidental) {
                ctx.font = `${lineSpacing * 2}px ${MUSIC_FONT}`;
                ctx.textAlign = 'right';
                ctx.textBaseline = 'middle';
                fillMusicSymbol(ctx, head.accidental, leftmost - headRx - lineSpacing * (0.3 + head.accidentalColumn * 0.95), y, { space: lineSpacing });
            }
            if (showStems && head.dotted) {
                // Dots live in spaces, one per space.
                let dotY = Number.isInteger(head.y) ? head.y - 0.5 : head.y;
                if (dots.has(dotY)) dotY += 1;
                dots.add(dotY);
                ctx.beginPath();
                ctx.arc(rightmost + headRx + lineSpacing * 0.5, yOf(dotY), lineSpacing * 0.18, 0, Math.PI * 2);
                ctx.fill();
            }
            const up = tieUp(plan, chord, position);
            const tieY = y + (up ? -1 : 1) * lineSpacing * 0.62;
            if (head.tieTo) {
                const next = plan.chords.slice(index + 1).find(c => c.voice === chord.voice
                    && c.heads.some(h => h.tieFrom && h.y === head.y));
                drawTie(ctx, headX + headRx * 0.6, next ? chordX(next) - headRx * 0.6 : following ? width + following.area.start - headRx * 0.6 : width - 1, tieY, up, lineSpacing);
            }
            if (head.tieFrom && chord.start < 1e-6) {
                // Same arc as in the previous measure, seen from this canvas.
                const origin = previous?.staff.chords.findLast(c => c.heads.some(h => h.tieTo && h.y === head.y));
                const from = origin
                    ? xAtFraction(previous.area.points, origin.start / beatsPerMeasure) - previous.width + headRx * 0.6
                    : Math.max(0, headX - lineSpacing * 2.4);
                const arcUp = origin ? tieUp(previous.staff, origin, origin.heads.findIndex(h => h.y === head.y)) : up;
                drawTie(ctx, from, headX - headRx * 0.6, y + (arcUp ? -1 : 1) * lineSpacing * 0.62, arcUp, lineSpacing);
            }
        }
        if (chord.rolled) {
            const waveX = leftmost - headRx - lineSpacing * (0.7 + 0.95 * chord.heads.filter(h => h.accidental).length);
            const from = yOf(chord.top - 0.5);
            const to = yOf(chord.bottom + 0.5);
            ctx.lineWidth = lineSpacing * 0.16;
            ctx.beginPath();
            ctx.moveTo(waveX, from);
            for (let y = from, side = 1; y < to; y += lineSpacing * 0.5, side = -side) {
                ctx.quadraticCurveTo(waveX + side * lineSpacing * 0.4, y + lineSpacing * 0.25, waveX, y + lineSpacing * 0.5);
            }
            ctx.stroke();
        }
        if (chord.ornament) {
            const aboveY = Math.min(chord.top - 1.1, (chord.stemUp && showStems ? chord.tip : 0) - 0.6, -0.8);
            drawOrnament(ctx, chord.ornament, x, yOf(aboveY), lineSpacing);
        }
    });
    if (!showStems) return;

    for (const chord of plan.chords) {
        if (!chord.stem) continue;
        const x = stemX(chord);
        const attach = chord.stemUp ? chord.bottom - 0.15 : chord.top + 0.15;
        ctx.lineWidth = stemWidth;
        ctx.beginPath();
        ctx.moveTo(x, yOf(attach));
        ctx.lineTo(x, yOf(chord.tip));
        ctx.stroke();
        if (!chord.beamed && chord.flags) drawFlags(ctx, x, yOf(chord.tip), chord.stemUp, chord.flags, lineSpacing);
    }

    const thickness = lineSpacing * 0.5;
    for (const beam of plan.beams) {
        const inward = beam.stemUp ? 1 : -1;
        const first = beam.members[0];
        const last = beam.members.at(-1);
        const slope = (last.tip - first.tip) * lineSpacing / (stemX(last) - stemX(first));
        const beamY = x => yOf(first.tip) + (x - stemX(first)) * slope;
        for (const { level, from, to, stub } of beam.segments) {
            const x0 = stemX(beam.members[from]) - (stub === -1 ? lineSpacing : stemWidth / 2);
            const x1 = stemX(beam.members[to]) + (stub === 1 ? lineSpacing : stub === -1 ? 0 : stemWidth / 2);
            const offset = inward * level * lineSpacing * 0.75;
            ctx.beginPath();
            ctx.moveTo(x0, beamY(x0) + offset);
            ctx.lineTo(x1, beamY(x1) + offset);
            ctx.lineTo(x1, beamY(x1) + offset + inward * thickness);
            ctx.lineTo(x0, beamY(x0) + offset + inward * thickness);
            ctx.closePath();
            ctx.fill();
        }
    }

    for (const rest of plan.rests) {
        drawRest(ctx, rest, rest.fullMeasure ? (area.start + area.end) / 2 : xOf(rest.start), staffY, lineSpacing, color);
    }

    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    for (const tuplet of plan.tuplets) {
        const x0 = xOf(tuplet.from);
        const x1 = xOf(tuplet.to);
        const y = yOf(tuplet.y);
        ctx.font = `italic 700 ${lineSpacing * 1.25}px Georgia, serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tuplet.label, (x0 + x1) / 2, y);
        if (tuplet.bracket && x1 > x0) {
            const hook = lineSpacing * 0.5 * (tuplet.y < 2 ? 1 : -1);
            const hole = lineSpacing * 0.7;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x0 - headRx, y + hook);
            ctx.lineTo(x0 - headRx, y);
            ctx.lineTo((x0 + x1) / 2 - hole, y);
            ctx.moveTo((x0 + x1) / 2 + hole, y);
            ctx.lineTo(x1 + headRx, y);
            ctx.lineTo(x1 + headRx, y + hook);
            ctx.stroke();
        }
    }
}

/**
 * Draw one measure. All engraving decisions come from `plan` (planMeasure) and
 * all vertical positions from `layout` (layoutSystem); this only paints.
 *
 * @param {CanvasRenderingContext2D} ctx - already scaled for devicePixelRatio
 * @param {object} opts
 *   - width: canvas width in CSS px
 *   - plan, layout: see utils/engraving.js
 *   - headerWidth: px reserved for the clef zone (0 when showClefs is false)
 *   - nextClefs: [upper, lower] clefs announced before the closing barline
 *   - upperOctaveShift, lowerOctaveShift: diatonic shifts, for the 8va label
 *   - showStems: false hides stems, beams, dots and rests (simplified view)
 *   - finalBar: draw the closing double bar
 *   - previous, next: neighbours on the same line, `{ plan, area, width }`, so
 *     that a tie crossing a barline is one arc
 */
export function renderMeasure(ctx, opts) {
    const {
        width, plan, layout, measureNumber,
        beatsPerMeasure = 4, keySig = null, timeSignature = null,
        showClefs = false, showTimeSig = false, headerWidth = 0, nextClefs = [null, null],
        upperOctaveShift = 0, lowerOctaveShift = 0,
        theme = DEFAULT_SHEET_THEME, showStems = true, finalBar = false, previous = null, next = null,
    } = opts;
    const T = theme || DEFAULT_SHEET_THEME;
    const { lineSpacing, upperY, lowerY } = layout;
    const bottomY = lowerY + 4 * lineSpacing;
    const area = computeNoteArea({ width, lineSpacing, plan, headerWidth, clefChange: nextClefs.some(Boolean), beatsPerMeasure });
    const shifts = [upperOctaveShift, lowerOctaveShift];

    ctx.fillStyle = T.measureNum;
    ctx.font = '500 11px "IBM Plex Mono", ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`${measureNumber}`, 3, 4);

    [upperY, lowerY].forEach((staffY, si) => {
        const { clef } = plan[si];
        ctx.strokeStyle = T.staffLine;
        ctx.lineWidth = 1;
        for (let line = 0; line <= 4; line++) {
            ctx.beginPath();
            ctx.moveTo(0, staffY + line * lineSpacing);
            ctx.lineTo(width, staffY + line * lineSpacing);
            ctx.stroke();
        }

        if (showClefs) {
            drawClef(ctx, clef, 5, staffY, lineSpacing, T.clef);
            const key = toKotlinKeySig(keySig);
            const count = keySignatureAccidentalCount(keySig);
            const clefWidth = clefZoneWidth(lineSpacing);
            if (count > 0) {
                const treble = clef === TREBLE_CLEF;
                const positions = key.useFlats
                    ? (treble ? TREBLE_FLAT_POS : BASS_FLAT_POS)
                    : (treble ? TREBLE_SHARP_POS : BASS_SHARP_POS);
                ctx.fillStyle = T.keySig;
                ctx.font = `${lineSpacing * 2.1}px ${MUSIC_FONT}`;
                ctx.textAlign = 'left';
                ctx.textBaseline = 'middle';
                for (let i = 0; i < count; i++) {
                    fillMusicSymbol(ctx, key.useFlats ? '♭' : '♯', clefWidth + i * KEY_SIGNATURE_STEP * lineSpacing,
                        staffY + (clef.lines.at(-1) - positions[i]) * lineSpacing / 2, { space: lineSpacing });
                }
            }
            if (showTimeSig) {
                const x = clefWidth + keySignatureWidth(count, lineSpacing) + timeSignatureWidth(lineSpacing) / 2;
                ctx.fillStyle = T.keySig;
                ctx.font = `bold ${lineSpacing * 2.5}px "Times New Roman", Georgia, serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(String(timeSignature?.numerator ?? beatsPerMeasure), x, staffY + lineSpacing * 1.08);
                ctx.fillText(String(timeSignature?.denominator ?? 4), x, staffY + lineSpacing * 3.08);
            }
            const defaultClef = si === 0 ? TREBLE_CLEF : BASS_CLEF;
            const label = clef === defaultClef ? octaveShiftLabel(shifts[si]) : '';
            if (label) {
                ctx.fillStyle = T.measureNum;
                ctx.font = '700 9px system-ui, sans-serif';
                ctx.textAlign = 'left';
                ctx.textBaseline = 'middle';
                ctx.fillText(label, 2, shifts[si] > 0 ? staffY + 5.4 * lineSpacing : staffY - 1.4 * lineSpacing);
            }
        }
        if (nextClefs[si]) drawClef(ctx, nextClefs[si], width - lineSpacing * 2.1, staffY, lineSpacing, T.clef, 0.68);

        drawStaffMusic(ctx, plan[si], {
            staffY, lineSpacing, area, width, beatsPerMeasure, theme: T, showStems, next,
            previous: previous && { ...previous, staff: previous.plan[si] },
            color: si === 0 ? T.melody : T.chords,
        });
    });

    // Barlines run through both staves; only a system opens with a thick line.
    if (showClefs) {
        ctx.fillStyle = T.bracket;
        ctx.fillRect(0, upperY, 2.5, bottomY - upperY);
    }
    ctx.fillStyle = T.bar;
    if (finalBar) {
        ctx.fillRect(width - 4, upperY, 4, bottomY - upperY);
        ctx.fillRect(width - 8, upperY, 1, bottomY - upperY);
    } else {
        ctx.fillRect(width - 1, upperY, 1, bottomY - upperY);
    }
}

/**
 * Share measures out in lines of `size` (1, 2 or 4), as [from, to) pairs. Three
 * left over make a line of two and a line of one: a line never holds three.
 */
export function splitIntoLines(count, size) {
    const lines = [];
    for (let from = 0; from < count;) {
        const left = Math.min(size, count - from);
        const to = from + (left === 3 ? 2 : left);
        lines.push([from, to]);
        from = to;
    }
    return lines;
}
