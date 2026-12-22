import test from 'node:test';
import assert from 'node:assert/strict';
import { PdfPage, buildPdf, encodeWinAnsi } from '../src/utils/pdfCanvas.js';
import { breakLines, buildScorePdf, isCrowded } from '../src/utils/scorePdf.js';
import { planMeasure } from '../src/utils/engraving.js';
import { BASS_CLEF, TREBLE_CLEF, flattenSongMeasures } from '../src/utils/sheetMusic.js';
import { safeFileName } from '../src/services/StorageService.js';

const read = bytes => new TextDecoder('latin1').decode(bytes);

test('the cross-reference table points at every object', async () => {
    const page = new PdfPage(842);
    page.fillText('Été', 10, 20);
    const pdf = read(await buildPdf([page, new PdfPage(842)], { width: 595, height: 842, title: 'Été' }));
    const start = Number(pdf.match(/startxref\n(\d+)/)[1]);
    assert.ok(pdf.startsWith('xref', start));
    const offsets = [...pdf.slice(start).matchAll(/^(\d{10}) 00000 n/gm)].map(match => Number(match[1]));
    assert.ok(offsets.length > 0);
    offsets.forEach((offset, i) => assert.ok(pdf.startsWith(`${i + 1} 0 obj`, offset)));
    assert.match(pdf, /\/Count 2/);
});

test('drawing is placed from the top left, with nested scales', () => {
    const page = new PdfPage(800);
    page.translate(40, 40);
    page.scale(0.5, 0.5);
    page.fillRect(10, 20, 100, 50);
    assert.equal(page.content[0], '0 0 0 rg 45 750 m 95 750 l 95 725 l 45 725 l f');
});

test('accents are kept and other scripts are recognised', () => {
    assert.deepEqual(encodeWinAnsi('É–'), [0xc9, 0x96]);
    assert.equal(encodeWinAnsi('約束'), null);
});

test('lines hold 4 measures, or 2 or 1, and lose none', () => {
    const sizes = (widths, crowded = []) => breakLines(widths, 400, crowded).map(([from, to]) => to - from);
    assert.deepEqual(sizes([100, 100, 100, 100, 300, 100, 100, 100, 100]), [4, 1, 4]);
    assert.deepEqual(sizes([100, 100, 100]), [2, 1]);
    assert.deepEqual(sizes([500, 500]), [1, 1]);
    assert.deepEqual(sizes(Array(8).fill(100), [0, 0, 0, 0, 0, 0, 0, 1]), [4, 2, 2]);
});

test('single flagged notes crowd a measure, beamed ones do not', () => {
    const plan = (count, beamed) => [{ chords: Array.from({ length: count }, () => ({ flags: 2, beamed })) }, { chords: [] }];
    assert.equal(isCrowded(plan(16, true)), false);
    assert.equal(isCrowded(plan(4, false)), false);
    assert.equal(isCrowded(plan(5, false)), true);
});

test('a long score fills several pages', async () => {
    const notes = pitch => Array.from({ length: 200 }, (_, i) => ({ id: `${pitch}-${i}`, pitch, startTime: i, duration: 1 }));
    const song = {
        title: 'Longue pièce', key: { note: 'D', mode: 'major' }, tempo: 90, timeSignature: { numerator: 4, denominator: 4 },
        phrases: [{ id: 'p', name: 'A', length: 50, tracks: { melody: notes(74), chords: notes(50) } }],
    };
    const engraved = flattenSongMeasures(song, 4).map((measure, i) => ({
        number: i + 1, clefs: [TREBLE_CLEF, BASS_CLEF],
        plan: planMeasure(measure, { beatsPerMeasure: 4, keySig: song.key, timeSignature: song.timeSignature }),
    }));
    const pdf = read(await buildScorePdf({ song, engraved }));
    assert.match(pdf, /\/Count 2/);
    assert.ok(!pdf.includes('NaN'));
});

test('file names keep accents but not forbidden characters', () => {
    assert.equal(safeFileName('Été 1/2'), 'Été 1 2');
    assert.equal(safeFileName(' ?'), '');
});
