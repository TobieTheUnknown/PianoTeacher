import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeHand } from '../src/utils/handSummary.js';

const key = { note: 'G', mode: 'minor' };
const line = (pitches, step, from = 0) => pitches.map((pitch, i) => ({
    startTime: from + i * step, notes: [{ pitch, startTime: from + i * step, duration: step }],
}));
const struck = (pitches, startTime, duration = 2) => ({
    startTime, notes: pitches.map(pitch => ({ pitch, startTime, duration })),
});
const read = (groups, options = {}) => summarizeHand(groups, { key, ...options }).map(item => item.kind === 'chord'
    ? item.label + (item.repetitions > 1 ? ` ×${item.repetitions}` : '')
    : item.rows.flatMap(row => row.groups).length);

test('a broken chord is named once with its repetitions, slash bass included', () => {
    const four = pitches => Array.from({ length: 4 }, () => pitches).flat();
    assert.deepEqual(read(line(four([62, 67, 70, 74]), 0.25)), ['Sol/Ré ×4']);
    assert.deepEqual(read(line(four([60, 67, 70, 74]), 0.25)), ['Sol/Do ×4']);
    assert.deepEqual(read(line(four([66, 69, 70, 74]), 0.25)), ['RÉ/Fa# ×4']);
});

test('struck chords and root-fifth patterns are named too', () => {
    assert.deepEqual(read([struck([55, 58, 62], 0), struck([55, 58, 62], 2)]), ['Sol ×2']);
    assert.deepEqual(read(line([43, 50, 55, 50, 55, 50, 55, 50], 0.5)), ['Sol 5']);
    assert.deepEqual(read([struck([43, 50, 55], 0, 4)]), ['Sol 5']);
});

test('two chords in a measure get two names', () => {
    const groups = [struck([31, 43], 0), struck([55, 58, 62], 0.75), struck([29, 41], 2), struck([53, 57, 60], 2.75)];
    assert.deepEqual(read(groups), ['Sol', 'FA']);
});

test('melody notes stay written, alone or around a chord', () => {
    const melody = { isMelody: true };
    // Bloody Tears: a tune over a repeated ré, and a quarter-note triad.
    assert.deepEqual(read(line([67, 62, 74, 62, 72, 62, 70, 62, 69, 62, 70, 62, 69, 62, 67, 62], 0.25), melody), [16]);
    assert.deepEqual(read(line([67, 70, 74], 1), melody), [3]);
    assert.deepEqual(read([struck([74, 78, 81, 86], 0), ...line([84, 82, 81, 82], 0.5, 1)], melody), ['RÉ', 4]);
    assert.deepEqual(read(line([67, 70, 74, 79, 74, 70, 67, 70], 0.5), melody), ['Sol']);
});

test('a scale in the left hand is not a chord, and silence has no summary', () => {
    assert.deepEqual(read(line([43, 45, 46, 48, 50, 51, 53, 55], 0.5)), [8]);
    assert.deepEqual(read([]), []);
});
