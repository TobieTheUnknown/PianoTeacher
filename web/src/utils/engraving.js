import { pulseLength } from './timing.js';
import { buildStaffVoices, splitStaffRests } from './staffVoices.js';
import {
    BASS_CLEF, TREBLE_CLEF, classifyDuration, computeBeamGroups, createAccidentalState,
    midiToDiatonic, normalizePitch, spellMidiForStaff,
} from './sheetMusic.js';

/**
 * Engraving decisions, independent of canvas and pixels.
 *
 * planMeasure() decides what is written (stems, beams, ties, rests, collisions)
 * and layoutSystem() how much room each staff needs. Vertical positions are in
 * staff spaces measured from the top line (0) to the bottom line (4);
 * horizontal positions are beats from the start of the measure.
 */

const EPS = 1e-6;
const STEM = 3.25;
const MIN_BEAMED_STEM = 2.5;
export const BEAM_STEP = 0.75;
const STANDARD = [4, 3, 2, 1.5, 1, 0.75, 0.5, 0.375, 0.25, 0.125, 0.0625];

const isMultiple = (value, unit) => Math.abs(value / unit - Math.round(value / unit)) < 1e-4;

function meter(timeSignature) {
    const numerator = timeSignature?.numerator > 0 ? timeSignature.numerator : 4;
    const denominator = timeSignature?.denominator > 0 ? timeSignature.denominator : 4;
    const compound = denominator === 8 && numerator > 3 && numerator % 3 === 0;
    return { numerator, denominator, compound, pulse: pulseLength(timeSignature) };
}

/**
 * Split a duration into tied standard values, cut at the next pulse. A long note
 * struck just before the pulse shows its main value first: 2.25 beats from 0.75
 * become a half tied to a sixteenth, so the attack does not look like a short note.
 */
export function splitDuration(start, duration, pulse = 1) {
    const standard = STANDARD.find(value => Math.abs(value - duration) < EPS);
    const onPulse = isMultiple(start, pulse);
    const toPulse = (Math.floor(start / pulse + EPS) + 1) * pulse - start;
    const crosses = duration > toPulse + EPS;
    const offbeat = isMultiple(start, pulse / 2);
    // Familiar syncopations stay whole: off-beat quarters and halves, and short
    // values that do not hide the middle of the measure.
    const familiar = (offbeat && duration <= 2 * pulse + EPS)
        || Math.floor(start / (2 * pulse) + EPS) === Math.floor((start + duration - 2 * EPS) / (2 * pulse));
    if (standard && (onPulse || !crosses || familiar)) return [duration];
    if (!onPulse && crosses) {
        const atPulse = [toPulse, ...splitDuration(start + toPulse, duration - toPulse, pulse)];
        const held = [2 * pulse, pulse].find(value => value < duration - EPS && STANDARD.includes(value));
        if (!held || (offbeat && held < 2 * pulse)) return atPulse;
        const heldFirst = [held, ...splitDuration(start + held, duration - held, pulse)];
        return heldFirst.length < atPulse.length + (offbeat ? 0 : 1) ? heldFirst : atPulse;
    }
    const largest = STANDARD.find(value => value <= duration + EPS);
    // Triplet values and expressive leftovers have no binary spelling.
    if (!largest || duration - largest < EPS || !isMultiple(duration, 1 / 16)) return [duration];
    return [largest, ...splitDuration(start + largest, duration - largest, pulse)];
}

/** Eighths are beamed by half measure in 4/4 and by whole measure in 2/4 and 3/4. */
function joinEighthBeams(groups, items, { numerator, denominator }) {
    if (denominator !== 4 || ![2, 3, 4].includes(numerator)) return groups;
    const span = numerator === 3 ? 3 : 2;
    const joinable = group => group.every(i => items[i].flags === 1 && !items[i].ternary);
    const out = [];
    for (const voice of new Set(items.map(item => item.voice))) {
        let previous = null;
        for (const group of groups.filter(g => items[g[0]].voice === voice)) {
            const last = previous && items[previous.at(-1)];
            const first = items[group[0]];
            if (last && joinable(previous) && joinable(group)
                && Math.abs(last.startBeat + last.durationBeats - first.startBeat) < EPS
                && Math.floor(items[previous[0]].startBeat / span + EPS) === Math.floor(first.startBeat / span + EPS)) {
                previous.push(...group);
            } else {
                previous = [...group];
                out.push(previous);
            }
        }
    }
    return out;
}

/** Give each accidental of a chord its own column when signs would touch. */
function placeAccidentals(heads) {
    const columns = [];
    for (const head of [...heads].reverse()) {
        if (!head.accidental) continue;
        let column = columns.findIndex(y => head.y - y >= 3);
        if (column < 0) column = columns.length;
        columns[column] = head.y;
        head.accidentalColumn = column;
    }
}

/** Notes a second apart cannot share a side of the stem. */
function displaceSeconds(chord) {
    const ordered = chord.stemUp ? chord.heads : [...chord.heads].reverse();
    ordered.forEach((head, i) => {
        head.side = 0;
        const previous = ordered[i - 1];
        if (previous && previous.side === 0 && Math.abs(previous.y - head.y) < 0.75) head.side = chord.stemUp ? 1 : -1;
    });
}

function stemTip(chord) {
    const length = STEM + Math.max(0, chord.flags - 2) * BEAM_STEP;
    // Stems of notes on ledger lines reach the middle line.
    return chord.stemUp ? Math.min(chord.top - length, 2) : Math.max(chord.bottom + length, 2);
}

function planBeam(members, stemUp) {
    const sign = stemUp ? -1 : 1;
    const headY = chord => stemUp ? chord.top : chord.bottom;
    const first = members[0];
    const last = members.at(-1);
    const span = last.start - first.start;
    // Lean with the outer notes, but stay flat when an inner note sticks out.
    let slope = headY(last) - headY(first);
    const outer = stemUp ? Math.min(headY(first), headY(last)) : Math.max(headY(first), headY(last));
    if (members.slice(1, -1).some(m => sign * (headY(m) - outer) >= 0)) slope = 0;
    const limit = members.length > 2 ? 1 : 0.5;
    slope = Math.max(-limit, Math.min(limit, slope * 0.5));
    const lean = chord => slope * (chord.start - first.start) / span;
    const flags = Math.max(...members.map(m => m.flags));
    const minimum = MIN_BEAMED_STEM + (flags - 1) * BEAM_STEP * 0.75;
    let origin = null;
    for (const chord of members) {
        const wanted = headY(chord) + sign * minimum - lean(chord);
        if (origin === null || sign * (wanted - origin) > 0) origin = wanted;
    }
    const reach = 2 - (stemUp ? Math.max(0, slope) : Math.min(0, slope));
    origin = stemUp ? Math.min(origin, reach) : Math.max(origin, reach);
    for (const chord of members) {
        chord.beamed = true;
        chord.stemUp = stemUp;
        chord.tip = origin + lean(chord);
    }
    // Lower-level beams: runs of neighbours, or a stub for an isolated note.
    const segments = [{ level: 0, from: 0, to: members.length - 1 }];
    for (let level = 1; level < flags; level++) {
        for (let i = 0; i < members.length; i++) {
            if (members[i].flags <= level) continue;
            let to = i;
            while (to + 1 < members.length && members[to + 1].flags > level) to++;
            if (to > i) segments.push({ level, from: i, to });
            else {
                // The stub points into the beat the short note completes.
                const pointsBack = i > 0 && (i === members.length - 1 || !isMultiple(members[i].start, members[i].duration * 2));
                segments.push({ level, from: i, to: i, stub: pointsBack ? -1 : 1 });
            }
            i = to;
        }
    }
    return { members, stemUp, segments };
}

/** Two voices striking the same spot: shift the lower one aside. */
function separateVoices(chords) {
    for (const chord of chords) {
        if (chord.voice === 0) continue;
        const upper = chords.find(other => other.voice === 0 && Math.abs(other.start - chord.start) < EPS);
        if (!upper) continue;
        const clash = chord.heads.some(a => upper.heads.some(b => {
            const distance = Math.abs(a.y - b.y);
            const canShare = distance === 0 && a.filled === b.filled && a.dotted === b.dotted;
            return distance < 0.75 && !canShare;
        }));
        if (clash) chord.shift = 1;
    }
}

function planTuplets(chords, pulse) {
    const groups = new Map();
    for (const chord of chords) {
        if (!chord.ternary) continue;
        const key = `${chord.voice}:${Math.floor(chord.start / pulse + EPS)}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(chord);
    }
    return [...groups.values()].filter(group => group.some(c => !isMultiple(c.duration, 1 / 16))).map(group => {
        const above = group[0].stemUp;
        const edges = group.map(c => above ? Math.min(c.top, c.tip ?? c.top) : Math.max(c.bottom, c.tip ?? c.bottom));
        return {
            from: group[0].start,
            to: group.at(-1).start,
            y: above ? Math.min(...edges) - 1 : Math.max(...edges) + 1,
            label: group.length > 4 ? '6' : '3',
            bracket: !group.every(c => c.beamed),
        };
    });
}

/** Everything written on one staff during one measure. */
export function planStaff(notes, {
    clef, measureStart = 0, beatsPerMeasure = 4, timeSignature = null, keySig = null, useFlats = false, octaveShift = 0,
}) {
    const signature = timeSignature || { numerator: beatsPerMeasure, denominator: 4 };
    const { compound, pulse } = meter(signature);
    const topDiatonic = clef.lines.at(-1);
    const voices = buildStaffVoices(notes, measureStart, beatsPerMeasure);
    const twoVoices = voices.length > 1;

    const chords = [];
    for (const voice of voices) {
        for (const written of voice.chords) {
            let start = written.startTime - measureStart;
            const pieces = splitDuration(start, written.duration, pulse);
            pieces.forEach((duration, i) => {
                // A triplet eighth lasts a third of a beat but looks like an eighth.
                const value = classifyDuration(!compound && !isMultiple(duration, 1 / 16) ? duration * 1.5 : duration);
                chords.push({
                    voice: voice.index, start, duration, ...value,
                    ternary: !compound && written.notes.some(n => n.ternary),
                    rolled: i === 0 && written.notes.some(n => n.rolled && !n.tieFromPrevious),
                    ornament: i === 0 ? written.notes.find(n => n.ornament && !n.tieFromPrevious)?.ornament ?? null : null,
                    shift: 0,
                    notes: written.notes.map(note => ({
                        note,
                        tieFrom: i > 0 || Boolean(note.tieFromPrevious),
                        tieTo: i < pieces.length - 1 || Boolean(note.tieToNext),
                    })),
                });
                start += duration;
            });
        }
    }
    chords.sort((a, b) => a.start - b.start || a.voice - b.voice);

    const accidentalFor = createAccidentalState(keySig);
    for (const chord of chords) {
        chord.heads = chord.notes.map(({ note, tieFrom, tieTo }) => {
            const spelled = spellMidiForStaff(normalizePitch(note.pitch), keySig, useFlats);
            return {
                y: (topDiatonic - spelled.diatonic - octaveShift) / 2,
                filled: chord.filled, dotted: chord.dotted, tieFrom, tieTo,
                // A tied note is not struck again: its accidental still holds.
                accidental: tieFrom ? null : accidentalFor(spelled),
                accidentalColumn: 0,
            };
        }).sort((a, b) => b.y - a.y); // bottom to top
        delete chord.notes;
        chord.top = chord.heads.at(-1).y;
        chord.bottom = chord.heads[0].y;
    }

    // One voice: stems point toward the middle line. Two: upper up, lower down.
    const direction = members => {
        if (twoVoices) return members[0].voice === 0;
        const above = 2 - Math.min(...members.map(c => c.top));
        const below = Math.max(...members.map(c => c.bottom)) - 2;
        if (Math.abs(below - above) > EPS) return below > above;
        // Outer notes equally far from the middle line: the majority decides.
        return members.flatMap(c => c.heads).reduce((sum, head) => sum + head.y - 2, 0) > EPS;
    };
    for (const chord of chords) chord.stemUp = direction([chord]);

    const beamable = chords.filter(c => c.stem && c.flags > 0);
    const items = beamable.map(c => ({
        startBeat: c.start, durationBeats: c.duration, flags: c.flags, voice: c.voice, ternary: c.ternary,
    }));
    const beams = joinEighthBeams(computeBeamGroups(items, signature), items, signature)
        .filter(group => group.length > 1)
        .map(group => group.map(i => beamable[i]))
        .map(members => planBeam(members, direction(members)));

    for (const chord of chords) {
        if (chord.stem && !chord.beamed) chord.tip = stemTip(chord);
        displaceSeconds(chord);
        placeAccidentals(chord.heads);
    }
    separateVoices(chords);

    // The upper voice carries the rests; repeating them below only adds clutter.
    const rests = splitStaffRests(voices[0]?.rests || [], signature, measureStart)
        .filter(rest => rest.notatable)
        .map(rest => ({
            start: rest.startTime - measureStart,
            fullMeasure: rest.fullMeasure,
            y: twoVoices ? 0 : 2,
            ...classifyDuration(rest.duration),
        }));
    const tuplets = planTuplets(chords, pulse);

    let top = 0;
    let bottom = 4;
    for (const chord of chords) {
        const ornament = chord.ornament ? 1.6 : 0;
        top = Math.min(top, chord.top - 0.6 - ornament, chord.tip ?? 0);
        bottom = Math.max(bottom, chord.bottom + 0.6, chord.tip ?? 4);
    }
    for (const tuplet of tuplets) {
        top = Math.min(top, tuplet.y - 0.7);
        bottom = Math.max(bottom, tuplet.y + 0.7);
    }
    // Signs hanging left of the first notes need room after the barline.
    let lead = 0;
    for (const chord of chords) {
        const columns = chord.heads.some(h => h.accidental) ? Math.max(...chord.heads.map(h => h.accidentalColumn)) + 1 : 0;
        // Room this chord needs left of its notes, in staff spaces.
        chord.left = columns + (chord.rolled ? 1 : 0) + (chord.heads.some(h => h.side < 0) ? 1.1 : 0);
        if (chord.start <= 0.3 && chord.start <= chords[0].start) lead = Math.max(lead, chord.left - 1);
    }
    if (rests.length && twoVoices) top = Math.min(top, -1);
    return { clef, chords, beams, rests, tuplets, top, bottom, lead };
}

/** Plan both staves of a measure produced by flattenSongMeasures(). */
export function planMeasure(measure, options = {}) {
    const { clefs = {}, upperShift = 0, lowerShift = 0, ...shared } = options;
    const upper = clefs.upper || TREBLE_CLEF;
    const lower = clefs.lower || BASS_CLEF;
    const common = { ...shared, measureStart: measure.measureStart ?? 0 };
    return [
        planStaff(measure.melodyNotes || [], { ...common, clef: upper, octaveShift: upper === TREBLE_CLEF ? upperShift : 0 }),
        planStaff(measure.chordNotes || [], { ...common, clef: lower, octaveShift: lower === BASS_CLEF ? lowerShift : 0 }),
    ];
}

/**
 * Choose treble or bass clef for every measure of a hand. A clef only changes
 * when it saves clearly more ledger lines than the reader's effort is worth.
 */
export function chooseClefs(noteLists, defaultClef, useFlats = false) {
    const options = [defaultClef, defaultClef === TREBLE_CLEF ? BASS_CLEF : TREBLE_CLEF];
    const CHANGE_COST = 8;
    const ledgers = (d, clef) => Math.max(0,
        Math.floor((d - clef.lines.at(-1)) / 2), Math.floor((clef.lines[0] - d) / 2));
    let states = options.map((_, i) => ({ cost: i * CHANGE_COST / 2, path: null, clef: i }));
    for (const notes of noteLists) {
        const steps = notes.map(n => midiToDiatonic(normalizePitch(n.pitch), useFlats));
        states = options.map((clef, i) => {
            const own = steps.length
                ? steps.reduce((sum, d) => sum + ledgers(d, clef), 0) / steps.length * Math.min(4, steps.length) : 0;
            const candidates = states.map(s => ({ s, cost: s.cost + (s.clef === i ? 0 : CHANGE_COST) }));
            const from = candidates[0].cost <= candidates[1].cost ? candidates[0] : candidates[1];
            return { cost: from.cost + own, path: from.s, clef: i };
        });
    }
    let state = states[0].cost <= states[1].cost ? states[0] : states[1];
    const out = [];
    for (let i = noteLists.length - 1; i >= 0; i--) {
        out[i] = options[state.clef];
        state = state.path;
    }
    return out;
}

/** Staff spaces a measure needs to stay readable. */
export function readableWidth(plan) {
    const busiest = Math.max(1, ...plan.map((staff) => new Set(staff.chords.map((c) => c.start)).size));
    return busiest * 1.45 + 2;
}

/**
 * One line of the score: measures [from, to) of `engraved`, a list of
 * `{ number, clefs, plan }`, with the vertical layout they share (see layoutSystem for `spacing`).
 */
export function buildSystem(engraved, from, to, spacing) {
    const items = engraved.slice(from, to);
    return {
        layout: layoutSystem(items.map((item) => item.plan), spacing),
        items: items.map((item, k) => ({
            ...item,
            // Announce a clef change at the end of the previous measure.
            nextClefs: item.clefs.map((clef, staff) => {
                const next = engraved[from + k + 1]?.clefs[staff];
                return next && next !== clef ? next : null;
            }),
        })),
    };
}

/**
 * Vertical layout shared by the measures of a system: the staves move apart
 * just enough that notes, stems and beams of one never reach the other.
 */
export function layoutSystem(plans, { lineSpacing, numberArea = 22 }) {
    const MIN_GAP = 3.5;
    let above = 1;
    let gap = MIN_GAP;
    let below = 1;
    for (const [upper, lower] of plans) {
        above = Math.max(above, -upper.top + 0.4);
        gap = Math.max(gap, upper.bottom - 4 - lower.top + 0.6);
        below = Math.max(below, lower.bottom - 4 + 0.4);
    }
    const upperY = numberArea + above * lineSpacing;
    const lowerY = upperY + (4 + gap) * lineSpacing;
    return { lineSpacing, upperY, lowerY, height: Math.ceil(lowerY + (4 + below) * lineSpacing + 6) };
}
