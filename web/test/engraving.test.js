import test from 'node:test';
import assert from 'node:assert/strict';
import { groupNotes, toWrittenNotes } from '../src/utils/noteTiming.js';
import { splitDuration } from '../src/utils/engraving.js';
import { computeNoteArea, spellMidiForStaff, splitIntoLines, withChromaticSpelling, xAtFraction } from '../src/utils/sheetMusic.js';
import { segmentRepeatedMotifs } from '../src/utils/repeatedMotifs.js';

const note = (pitch, startTime, duration) => ({ id: `${pitch}-${startTime}`, pitch, startTime, duration });

test('notes struck together read from low to high', () => {
    const played = [note(67, 0.02, 1), note(60, 0.03, 1), note(64, 0, 1)];
    assert.deepEqual(groupNotes(played).map(g => g.notes.map(n => n.pitch)), [[60, 64, 67]]);
});

test('performed durations become written ones', () => {
    const written = toWrittenNotes([0, 0.5, 1, 1.5].map((start, i) => note(60 + i, start + 0.01, 0.43)));
    assert.deepEqual(written.map(n => [n.startTime, n.duration]), [[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 0.5]]);
});

test('splitting a tied duration loses no time', () => {
    for (const [start, duration] of [[0, 2.5], [0.5, 1.25], [1.75, 2.25], [0, 4]]) {
        const total = splitDuration(start, duration).reduce((sum, part) => sum + (part.duration ?? part), 0);
        assert.ok(Math.abs(total - duration) < 1e-6, `${start} + ${duration}`);
    }
});

test('an alternation is grouped from the pulse', () => {
    const groups = groupNotes([67, 62, 67, 62, 67, 62].map((pitch, i) => note(pitch, i * 0.5, 0.45)));
    const [motif, ...others] = segmentRepeatedMotifs(groups);
    assert.equal(others.length, 0);
    assert.equal(motif.repetitions, 3);
    assert.deepEqual(motif.groups.map(g => g.notes[0].pitch), [67, 62]);
});

test('a long note struck before the pulse shows its main value first', () => {
    assert.deepEqual(splitDuration(0.75, 2.25), [2, 0.25]);
    assert.deepEqual(splitDuration(2.75, 1.25), [1, 0.25]);
    assert.deepEqual(splitDuration(1.5, 2.5), [0.5, 2]);
});

test('a pedalled arpeggio keeps groups of four sixteenths', () => {
    // The top note rings until it is struck again, the others are released.
    const played = Array.from({ length: 16 }, (_, i) => note([65, 69, 70, 74][i % 4], i / 4, i % 4 === 3 ? 0.98 : 0.24));
    assert.deepEqual(toWrittenNotes(played).slice(0, 15).map(n => n.duration), Array(15).fill(0.25));
});

test('a melody note held on the beat above a run stays a voice', () => {
    const run = Array.from({ length: 8 }, (_, i) => note([60, 64, 67, 64][i % 4], i / 4, 0.24));
    const held = toWrittenNotes([...run, note(79, 0, 2)]).find(n => n.pitch === 79);
    assert.equal(held.duration, 2);
});

test('an accidental gets room from the note before it', () => {
    const chord = (start, left) => ({ start, left });
    const plan = [{ lead: 0, chords: [chord(0, 0), chord(0.25, 1), chord(0.5, 0)] }, { lead: 0, chords: [] }];
    const area = computeNoteArea({ width: 300, lineSpacing: 10, plan });
    const x = beat => xAtFraction(area.points, beat / 4);
    assert.ok(x(0.25) - x(0) >= 22, `${x(0.25) - x(0)}`);
    assert.ok(x(0.5) > x(0.25) && Math.abs(x(4) - area.end) < 1e-6 && x(0) === area.start);
});

test('long notes exported at 95% keep their full value', () => {
    assert.equal(toWrittenNotes([note(72, 0, 11.4)])[0].duration, 12);
    assert.equal(toWrittenNotes([note(72, 0, 7.6)])[0].duration, 8);
    assert.equal(toWrittenNotes([note(72, 0, 11)])[0].duration, 11);
});

test('a lowered fifth is a flat, a raised fourth a sharp', () => {
    const inA = pitches => withChromaticSpelling({
        key: { note: 'A', mode: 'minor' }, timeSignature: { numerator: 4, denominator: 4 },
        phrases: [{ length: 1, tracks: { melody: pitches.map((pitch, i) => note(pitch, i, 1)), chords: [] } }],
    }).key;
    assert.equal(spellMidiForStaff(75, inA([75, 74, 72])).name, 'Eb');
    assert.equal(spellMidiForStaff(75, inA([75, 76, 72])).name, 'D#');
    assert.equal(spellMidiForStaff(80, inA([75, 74, 72])).name, 'G#');
});

test('a line of the score holds one, two or four measures, never three', () => {
    assert.deepEqual(splitIntoLines(11, 4), [[0, 4], [4, 8], [8, 10], [10, 11]]);
    assert.deepEqual(splitIntoLines(5, 2), [[0, 2], [2, 4], [4, 5]]);
    assert.deepEqual(splitIntoLines(0, 4), []);
});
