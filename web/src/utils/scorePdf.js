/**
 * The score on A4 pages, drawn by the same renderer as on screen but always in
 * black and in classical notation, whatever the display settings.
 */

import { buildSystem, readableWidth } from './engraving.js';
import { PdfPage, buildPdf } from './pdfCanvas.js';
import { computeHeaderWidth, computeNoteArea, renderMeasure } from './sheetMusic.js';

// Points, 1/72 inch.
const PAGE = { width: 595, height: 842 };
const MARGIN = 40;

// The score is drawn at its screen size, 10 px between staff lines, then
// reduced to 1.7 mm, as in printed piano music. Lengths below are in those px.
const LINE_SPACING = 10;
const SCALE = 0.48;
const WIDTH = (PAGE.width - 2 * MARGIN) / SCALE;
const HEIGHT = (PAGE.height - 2 * MARGIN) / SCALE;
const FOOTER = 34;
const SYSTEM_GAP = 16;

const INK = {
    melody: '#000000',
    chords: '#000000',
    staffLine: '#555555',
    ledger: '#555555',
    clef: '#000000',
    keySig: '#000000',
    bracket: '#000000',
    bar: '#333333',
    measureNum: '#666666',
};

// A line may be this much tighter than on screen: print is sharper.
const TIGHTNESS = 1.12;

/**
 * True when single flagged notes clutter a measure, with more than one per
 * beat. Beamed notes take much less room to the eye, however many they are.
 */
export function isCrowded(plan, beatsPerMeasure = 4) {
    const flagged = plan.flatMap(({ chords }) => chords).filter(chord => chord.flags > 0 && !chord.beamed);
    return flagged.length > beatsPerMeasure;
}

/** Lines of 4 measures, or 2 or 1 when they do not fit or are crowded: [from, to, size of the grid]. */
export function breakLines(widths, available, crowded) {
    const lines = [];
    for (let from = 0; from < widths.length;) {
        const left = widths.length - from;
        const fits = size => Math.max(...widths.slice(from, from + size)) * size <= available * TIGHTNESS
            && (size < 4 || !crowded.slice(from, from + size).some(Boolean));
        const count = [4, 2, 1].find(size => size <= left && fits(size)) ?? 1;
        // What is left at the end keeps the measure width of the line above.
        const grid = count === left && lines.length ? Math.max(count, lines.at(-1)[2]) : count;
        lines.push([from, from + count, fits(grid) ? grid : count]);
        from += count;
    }
    return lines;
}

/** Draws the title, tempo and artist; returns the height they take. */
function drawHeading(ctx, song) {
    const title = song.title || 'Sans titre';
    let size = 42;
    do {
        ctx.font = `bold ${size}px sans-serif`;
        size -= 2;
    } while (size > 18 && ctx.measureText(title).width > WIDTH);
    ctx.fillStyle = '#000000';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'center';
    ctx.fillText(title, WIDTH / 2, 40);

    // Quarter note of the tempo mark.
    const y = 86;
    ctx.beginPath();
    ctx.ellipse(6, y - 5, 5.4, 4, -0.34);
    ctx.fill();
    ctx.fillRect(10, y - 31, 1.2, 25);
    ctx.font = '22px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`= ${song.tempo || 120}`, 18, y);
    const artist = song.composer || song.artist;
    if (artist) {
        ctx.textAlign = 'right';
        ctx.fillText(artist, WIDTH, y);
    }
    return y + 14;
}

/**
 * @param {object} score
 *   - song: with its title, artist, key, tempo and time signature
 *   - engraved: one `{ number, clefs, plan }` per measure
 *   - upperShift, lowerShift: octave shifts the plans were made with
 * @returns {Promise<Uint8Array>} the PDF file
 */
export async function buildScorePdf({ song, engraved, upperShift = 0, lowerShift = 0, beatsPerMeasure = 4 }) {
    const pages = [];
    let ctx;
    let top;
    const startPage = () => {
        ctx = new PdfPage(PAGE.height);
        ctx.translate(MARGIN, MARGIN);
        ctx.scale(SCALE, SCALE);
        pages.push(ctx);
        top = 0;
    };
    startPage();
    top = drawHeading(ctx, song);

    const headerOf = showTimeSig => computeHeaderWidth({ lineSpacing: LINE_SPACING, keySig: song.key, showTimeSig });
    const widths = engraved.map(({ plan }) => readableWidth(plan) * LINE_SPACING);
    const crowded = engraved.map(({ plan }) => isCrowded(plan, beatsPerMeasure));
    let emptyPage = true;
    for (const [from, to, grid] of breakLines(widths, WIDTH - headerOf(true), crowded)) {
        const { layout, items } = buildSystem(engraved, from, to, { lineSpacing: LINE_SPACING, numberArea: 28 });
        if (top + layout.height > HEIGHT - FOOTER && !emptyPage) startPage();
        emptyPage = false;
        const header = headerOf(from === 0);
        const measures = items.map((item, i) => {
            const headerWidth = i === 0 ? header : 0;
            const width = headerWidth + (WIDTH - header) / grid;
            const area = computeNoteArea({
                width, lineSpacing: LINE_SPACING, plan: item.plan, headerWidth,
                clefChange: item.nextClefs.some(Boolean), beatsPerMeasure,
            });
            return { plan: item.plan, area, width, headerWidth };
        });
        ctx.save();
        ctx.translate(0, top);
        items.forEach((item, i) => {
            const { width, headerWidth } = measures[i];
            ctx.save();
            renderMeasure(ctx, {
                width, plan: item.plan, layout, headerWidth, beatsPerMeasure,
                measureNumber: item.number,
                nextClefs: item.nextClefs,
                keySig: song.key, timeSignature: song.timeSignature,
                showClefs: i === 0, showTimeSig: item.number === 1,
                finalBar: item.number === engraved.length,
                upperOctaveShift: upperShift, lowerOctaveShift: lowerShift,
                theme: INK,
                previous: measures[i - 1] ?? null, next: measures[i + 1] ?? null,
            });
            ctx.restore();
            ctx.translate(width, 0);
        });
        ctx.restore();
        top += layout.height + SYSTEM_GAP;
    }

    if (pages.length > 1) {
        pages.forEach((page, i) => {
            page.fillStyle = INK.measureNum;
            page.font = '18px sans-serif';
            page.textAlign = 'center';
            page.textBaseline = 'alphabetic';
            page.fillText(`${i + 1} / ${pages.length}`, WIDTH / 2, HEIGHT);
        });
    }
    return buildPdf(pages, { ...PAGE, title: song.title || 'Partition' });
}
