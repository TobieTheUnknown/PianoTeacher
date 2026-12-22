import { getMidiNumber } from '../models/song.js';
import { formatArpeggioBadge, identifyChordWithTolerance, noteLabelForPitchClass } from './chordDetection.js';
import { buildNoteRows, segmentRepeatedMotifs } from './repeatedMotifs.js';

// Playing a hair early must not move a note to the previous beat.
const EARLY = 0.05;
const ADDED_TONE = /add|sus/;

const pitchesOf = group => group.notes.map(note => getMidiNumber(note.pitch));
const pitchClasses = pitches => new Set(pitches.map(pitch => pitch % 12));
const isBlock = group => pitchClasses(pitchesOf(group)).size >= 3;

/** Name the chord formed by these pitches, or null. `exact`: no foreign or missing tone. */
function nameChord(pitches, key) {
    const sorted = [...pitches].sort((a, b) => a - b);
    const bass = sorted[0] % 12;
    const found = (chord, exact) => ({ label: formatArpeggioBadge(chord, bass, key), quality: chord.quality, exact });
    const exactWithout = pitchClass => {
        const match = identifyChordWithTolerance(sorted.filter(pitch => pitch % 12 !== pitchClass), key);
        return match && !match.altered ? match.chord : null;
    };

    const direct = identifyChordWithTolerance(sorted, key);
    if (direct && !direct.altered) return found(direct.chord, true);
    // A bass outside the chord is a slash chord: do + sol sib ré = Sol/Do.
    const above = exactWithout(bass);
    if (above && !ADDED_TONE.test(above.quality)) return found(above, true);
    // One passing note over a plain triad.
    for (const pitchClass of pitchClasses(sorted)) {
        const triad = exactWithout(pitchClass);
        const count = sorted.filter(pitch => pitch % 12 === pitchClass).length;
        if (['Maj', 'min'].includes(triad?.quality) && count <= sorted.length / 4) return found(triad, false);
    }
    return direct && found(direct.chord, false);
}

/** Root and fifth without a third, the root at the bottom: "Sol 5". */
function namePowerChord(pitches, key) {
    const bass = Math.min(...pitches) % 12;
    const classes = pitchClasses(pitches);
    if (pitches.length < 3 || classes.size !== 2 || !classes.has((bass + 7) % 12)) return null;
    return { label: `${noteLabelForPitchClass(bass, key)} 5`, quality: '5', exact: true };
}

/** The chord played by these groups together, struck or broken, or null. */
function chordOf(groups, { key, isMelody, pulse, wide }) {
    const pitches = groups.flatMap(pitchesOf);
    const blocks = groups.filter(isBlock);
    if (blocks.length > 0) {
        // Two different chords in a row are two names, and melody notes
        // around a chord must stay visible.
        if (isMelody && blocks.length < groups.length) return null;
        const lowest = Math.min(...pitches);
        const inside = pitchClasses(pitchesOf(blocks[0]));
        if (!pitches.every(pitch => inside.has(pitch % 12) || pitch === lowest)) return null;
        return nameChord(pitches, key);
    }
    const powerChord = () => (wide && !isMelody ? namePowerChord(pitches, key) : null);
    if (groups.length < 3) return groups.length === 1 ? powerChord() : null;
    if (isMelody) {
        // A slow line that outlines a triad is a tune, not a broken chord.
        if (groups.some(group => group.notes.length > 1)) return null;
        for (let i = 1; i < groups.length; i++) {
            if (groups[i].startTime - groups[i - 1].startTime > pulse / 2 + 0.1) return null;
        }
    }
    // Broken chords leap; scales and tunes mostly move by step.
    if (groups.every(group => group.notes.length === 1)) {
        const leaps = pitches.filter((pitch, i) => i > 0 && Math.abs(pitch - pitches[i - 1]) >= 3).length;
        if (leaps / (pitches.length - 1) < 0.6) return null;
    }
    const chord = nameChord(pitches, key) ?? powerChord();
    return isMelody && (!chord?.exact || ADDED_TONE.test(chord.quality)) ? null : chord;
}

/**
 * What a hand plays in one measure, as short as possible: chord names instead
 * of their notes, whether struck or broken, and the notes of everything else.
 *
 * The longest stretch that forms one chord wins: the measure, then its halves,
 * its pulses, and last each struck chord on its own.
 *
 * @returns {Array<{kind:'chord', label:string, exact:boolean, repetitions:number}
 *               | {kind:'notes', rows:Array}>}
 */
export function summarizeHand(groups, { pulse = 1, origin = 0, length = 4, key = null, isMelody = false } = {}) {
    const meter = { pulse, origin };

    const split = (members, start, span) => {
        const half = span / 2;
        const isWhole = value => Math.abs(value / pulse - Math.round(value / pulse)) < 0.01;
        const part = isWhole(half) ? half : span > pulse + 0.01 ? pulse : null;
        if (!part) return members.length > 1 ? members.map(group => [[group], start, 0]) : null;
        const parts = new Map();
        const last = Math.round(span / part) - 1;
        for (const group of members) {
            const index = Math.min(last, Math.max(0, Math.floor((group.startTime - start + EARLY) / part)));
            if (!parts.has(index)) parts.set(index, []);
            parts.get(index).push(group);
        }
        return [...parts].map(([index, inside]) => [inside, start + index * part, part]);
    };

    const read = (members, start, span) => {
        const chord = chordOf(members, { key, isMelody, pulse, wide: span >= length / 2 });
        const segments = chord ? segmentRepeatedMotifs(members, meter) : [];
        const named = chord && [{
            kind: 'chord', ...chord,
            struck: members.every(group => group.notes.length >= 3),
            repetitions: segments.length === 1 ? segments[0].repetitions : 1,
        }];
        if (chord?.exact) return named;
        const inner = split(members, start, span)?.flatMap(part => read(...part));
        if (!inner) return named || [{ kind: 'notes', groups: members }];
        if (named && !inner.every(item => item.kind === 'chord' && item.exact)) return named;
        // A named beat or two in the middle of a running line is noise.
        const isRunning = !named && members.every(group => group.notes.length === 1);
        if (isRunning && (isMelody || span <= length / 2) && inner.some(item => item.kind === 'notes')) {
            return [{ kind: 'notes', groups: members }];
        }
        return inner;
    };

    const items = [];
    for (const item of groups.length ? read(groups, origin, length) : []) {
        const previous = items.at(-1);
        if (previous?.kind === 'notes' && item.kind === 'notes') {
            previous.groups = [...previous.groups, ...item.groups];
        } else if (previous?.kind === 'chord' && previous.label === item.label) {
            previous.repetitions = previous.struck && item.struck ? previous.repetitions + item.repetitions : 1;
            previous.struck = previous.struck && item.struck;
        } else {
            items.push({ ...item });
        }
    }
    return items.map(item => item.kind === 'chord'
        ? { kind: 'chord', label: item.label, exact: item.exact, repetitions: item.repetitions }
        : { kind: 'notes', rows: buildNoteRows(segmentRepeatedMotifs(item.groups, meter), meter) });
}
