import assert from 'node:assert/strict';
import test from 'node:test';
import { applyHandSeparators, handForNewNote, updateNote } from '../src/utils/handSeparators.js';
import { mergePhrases, splitPhraseAtMeasure } from '../src/utils/phraseEditing.js';

const note = (id, pitch, startTime) => ({ id, pitch, startTime, duration: 1 });
const phrase = () => ({
    id: 'p', name: 'P', length: 4,
    tracks: { melody: [note('low', 55, 0), note('high', 72, 4), note('mid', 62, 8)], chords: [note('bass', 40, 0), note('top', 65, 5), note('end', 64, 12)] },
    handSeparators: [],
});
const ids = p => [p.tracks.melody.map(n => n.id), p.tracks.chords.map(n => n.id)];

test('a line moves notes from its measure on, and removing it restores the hands', () => {
    const start = phrase();
    const lined = applyHandSeparators(start, [{ fromMeasure: 1, pitch: 62 }], 4);
    assert.deepEqual(ids(lined), [['low', 'high', 'top', 'end'], ['bass', 'mid']]);
    const higher = applyHandSeparators(lined, [{ fromMeasure: 1, pitch: 64 }], 4);
    assert.deepEqual(ids(higher), [['low', 'high', 'top'], ['bass', 'mid', 'end']]);
    const removed = applyHandSeparators(higher, [], 4);
    assert.deepEqual(removed.tracks, start.tracks);
});

test('changing a line keeps hands corrected by hand in the other measures', () => {
    const lined = applyHandSeparators(phrase(), [{ fromMeasure: 0, pitch: 60 }], 4);
    // The editor corrects a hand by replacing the note.
    lined.tracks.melody = lined.tracks.melody.filter(n => n.id !== 'high');
    lined.tracks.chords.push(note('high', 72, 4));
    const next = applyHandSeparators(lined, [{ fromMeasure: 0, pitch: 60 }, { fromMeasure: 2, pitch: 70 }], 4);
    assert.ok(next.tracks.chords.some(n => n.id === 'high'));
    assert.deepEqual(next.tracks.melody.map(n => n.id), ['top']);
});

test('new and dragged notes follow the line, without fighting manual corrections', () => {
    const lined = applyHandSeparators(phrase(), [{ fromMeasure: 1, pitch: 50 }], 4);
    assert.equal(handForNewNote(lined, 0, 55, 4), 'chords');
    assert.equal(handForNewNote(lined, 4, 55, 4), 'melody');
    const crossed = updateNote(lined, 'melody', 'high', { pitch: 45 }, 4);
    assert.ok(crossed.tracks.chords.some(n => n.id === 'high' && n.pitch === 45));
    const back = updateNote(crossed, 'melody', 'high', { pitch: 70 }, 4);
    assert.ok(back.tracks.melody.some(n => n.id === 'high' && n.pitch === 70));
    const longer = updateNote(lined, 'melody', 'low', { duration: 2 }, 4);
    assert.ok(longer.tracks.melody.some(n => n.id === 'low' && n.duration === 2));
});

test('splitting and merging keep the hands and do not extend a line', () => {
    const lined = applyHandSeparators(phrase(), [{ fromMeasure: 1, pitch: 62 }], 4);
    const [before, after] = splitPhraseAtMeasure(lined, 2, 4, 'B');
    assert.equal(after.handSeparatorsApplied, true);
    const merged = mergePhrases(before, { ...after, handSeparators: [] }, 4);
    assert.deepEqual(merged.handSeparators, [{ fromMeasure: 1, pitch: 62 }, { fromMeasure: 2, pitch: null }]);
    assert.deepEqual(ids(merged), ids(lined));
});

test('songs saved with unapplied lines get the right hands once', async () => {
    globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
    const { StorageService } = await import('../src/services/StorageService.js');
    const song = StorageService.normalizeSong({ id: 's', phrases: [{ ...phrase(), handSeparators: [{ fromMeasure: 0, pitch: 'C4' }] }] });
    assert.deepEqual(ids(song.phrases[0]), [['high', 'top', 'mid', 'end'], ['low', 'bass']]);
    const moved = song.phrases[0].tracks.melody.shift();
    song.phrases[0].tracks.chords.push(moved);
    assert.deepEqual(StorageService.normalizeSong(song).phrases[0].tracks, song.phrases[0].tracks);
});
