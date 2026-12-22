import { getMidiNumber } from '../models/song.js';
import { quarterNotesPerMeasure } from './timing.js';
import { groupNotes, sortNotes } from './noteTiming.js';

/** Slice note onsets using quarter-note time, with separate visual divisions. */
export function getMeasuresFromPhrase(phrase, timeSignature = { numerator: 4, denominator: 4 }) {
    const measures = [];
    // Only absorb floating-point representation noise. A musically real MIDI
    // tick (often 1/480 beat) must remain in the measure where it was authored.
    const EPSILON = 1e-9;
    // A numeric argument remains compatible with callers using quarter-note bars.
    const displayBeatsPerMeasure = typeof timeSignature === 'number' ? timeSignature : timeSignature.numerator;
    const UNITS_PER_MEASURE = typeof timeSignature === 'number' ? timeSignature : quarterNotesPerMeasure(timeSignature);

    const getSeparatorForMeasure = (measureIndex) => {
        const handSeparators = phrase.handSeparators || [];
        if (handSeparators.length === 0) return null;
        const applicable = handSeparators
            .filter(s => s.fromMeasure <= measureIndex)
            .sort((a, b) => b.fromMeasure - a.fromMeasure);
        return applicable[0] || null;
    };

    const splitNotesByHand = (notes, separatorPitch) => {
        if (separatorPitch === null || separatorPitch === undefined) {
            return {
                rightHand: notes.filter(n => n.trackName === 'melody'),
                leftHand: notes.filter(n => n.trackName === 'chords')
            };
        }
        const separator = getMidiNumber(separatorPitch);
        return {
            rightHand: notes.filter(n => getMidiNumber(n.pitch) > separator),
            leftHand: notes.filter(n => getMidiNumber(n.pitch) <= separator)
        };
    };

    // Reading order matters: tracks can be merged or split again by a hand
    // separator, and files list chord notes in any order.
    const allNotes = sortNotes([
        ...phrase.tracks.melody.map(n => ({ ...n, trackName: 'melody' })),
        ...phrase.tracks.chords.map(n => ({ ...n, trackName: 'chords' }))
    ]);
    const buckets = Array.from({ length: Math.max(0, Math.ceil(phrase.length)) }, () => []);
    for (const note of allNotes) buckets[Math.floor((note.startTime + EPSILON) / UNITS_PER_MEASURE)]?.push(note);

    for (let i = 0; i < phrase.length; i++) {
        const measureStart = i * UNITS_PER_MEASURE;
        const measuresNotes = buckets[i];
        const separator = getSeparatorForMeasure(i);
        const { rightHand, leftHand } = splitNotesByHand(measuresNotes, separator?.pitch);
        measures.push({
            melody: rightHand,
            chords: leftHand,
            measureIndex: i,
            measureStartUnits: measureStart,
            beatsPerMeasure: displayBeatsPerMeasure, // visual time signature
            unitsPerMeasure: UNITS_PER_MEASURE,      // data convention
        });
    }
    return measures;
}

/** Group a hand's notes into single notes, chords and rolled chords. */
export const groupNotesByTime = groupNotes;
