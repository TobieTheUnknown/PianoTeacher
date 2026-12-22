import { getMidiNumber } from '../models/song.js';

// Rubato bends the spacing of a motif; a different written rhythm (a sixteenth
// or more apart) makes it another motif.
const RHYTHM_TOLERANCE = 0.16;
const isMultiple = (value, unit) => Math.abs(value / unit - Math.round(value / unit)) * unit < 0.1;

/**
 * Lossless segmentation of ordered note-on groups into consecutive repetitions.
 *
 * A motif is a sequence of sounding pitches (octaves included) with its rhythm.
 * It must also start where a player feels it start: "sol ré sol ré sol ré" is
 * (sol ré)×3, never sol, (ré sol)×2, ré. Motifs that follow the pulse therefore
 * have to begin on it, unless they directly continue another repetition.
 * Minimise written note groups plus repetition markers. No notes are discarded.
 *
 * @param {Array<{startTime:number, notes:Array}>} groups
 * @param {{pulse?:number, origin?:number}} meter - pulse length in quarter
 *   notes and start time of the measure
 */
export function segmentRepeatedMotifs(groups, { pulse = 1, origin = 0 } = {}) {
    const ordered = [...groups].sort((a, b) => a.startTime - b.startTime);
    const keys = ordered.map(g => g.notes.map(n => getMidiNumber(n.pitch)).sort((a, b) => a - b).join(','));
    const times = ordered.map(g => g.startTime);
    const n = keys.length;

    const repeats = (from, length, to) => {
        for (let k = 0; k < length; k++) {
            if (keys[from + k] !== keys[to + k]) return false;
            if (Math.abs((times[from + k] - times[from]) - (times[to + k] - times[to])) > RHYTHM_TOLERANCE) return false;
        }
        return true;
    };
    const startsOnPulse = (from, period) => {
        const followsPulse = isMultiple(period, pulse) || isMultiple(pulse, period);
        return !followsPulse || isMultiple(times[from] - origin, Math.min(period, pulse));
    };

    // best[i][r]: cheapest writing of i… when a repetition just ended (r = 1).
    const best = new Array(n + 1);
    best[n] = [{ cost: 0, rows: 0 }, { cost: 0, rows: 0 }];
    for (let i = n - 1; i >= 0; i--) {
        const rest = best[i + 1][0];
        best[i] = [0, 1].map(() => ({ cost: 1 + rest.cost, rows: 1 + rest.rows, length: 1, reps: 1, end: i + 1 }));
        for (let length = 1; length * 2 <= n - i; length++) {
            const period = times[i + length] - times[i];
            const aligned = startsOnPulse(i, period);
            for (let reps = 2; i + length * reps <= n; reps++) {
                const nextStart = i + (reps - 1) * length;
                const gap = times[nextStart] - times[nextStart - length];
                if (Math.abs(gap - period) > 2 * RHYTHM_TOLERANCE || !repeats(i, length, nextStart)) break;
                const end = i + length * reps;
                const cost = length + 1 + best[end][1].cost;
                const rows = 1 + best[end][1].rows;
                for (const chained of [0, 1]) {
                    if (!aligned && !chained) continue;
                    const current = best[i][chained];
                    if (cost < current.cost || (cost === current.cost && rows <= current.rows)) {
                        best[i][chained] = { cost, rows, length, reps, end };
                    }
                }
            }
        }
    }
    const segments = [];
    for (let i = 0, chained = 0; i < n;) {
        const { length, reps, end } = best[i][chained];
        const previous = segments.at(-1);
        // "Sol sol ×2" in a long-short rhythm reads better as "sol ×4".
        const sameNote = reps > 1 && keys.slice(i, i + length).every(key => key === keys[i]);
        const shown = sameNote ? 1 : length;
        if (reps === 1 && previous?.repetitions === 1) {
            previous.groups.push(ordered[i]);
            previous.eventCount++;
        } else {
            segments.push({ groups: ordered.slice(i, i + shown), repetitions: reps * (length / shown), startIndex: i, eventCount: end - i });
        }
        chained = reps > 1 ? 1 : 0;
        i = end;
    }
    return segments;
}

/**
 * Break segments into the rows shown on a card. Repeated motifs get a row of
 * their own; other notes wrap where the ear hears a boundary: every pulse for
 * running notes, every two pulses for calmer lines.
 */
export function buildNoteRows(segments, { pulse = 1, origin = 0 } = {}) {
    const groups = segments.flatMap(segment => segment.groups);
    const slot = (group, span) => Math.floor((group.startTime - origin + 0.05) / span);
    const perPulse = new Map();
    for (const group of groups) perPulse.set(slot(group, pulse), (perPulse.get(slot(group, pulse)) || 0) + 1);
    const span = Math.max(0, ...perPulse.values()) >= 3 ? pulse
        : groups.length <= 4 ? Infinity : 2 * pulse;
    const rows = [];
    for (const segment of segments) {
        if (segment.repetitions > 1) {
            rows.push({ groups: segment.groups, repetitions: segment.repetitions });
            continue;
        }
        let current = null;
        for (const group of segment.groups) {
            const position = slot(group, span);
            if (!current || current.position !== position) {
                current = { position, groups: [], repetitions: 1 };
                rows.push(current);
            }
            current.groups.push(group);
        }
    }
    return rows.map(({ groups: members, repetitions }) => ({ groups: members, repetitions }));
}
