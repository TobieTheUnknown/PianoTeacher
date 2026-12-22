import { getMidiNumber } from '../models/song.js';

/**
 * Turns performed MIDI timing into written timing.
 *
 * A MIDI file stores what is played: a quarter note exported by a notation app
 * lasts 0.948 beat, chord notes may be a few ticks apart, a mordent is three
 * tiny notes. Engraving those numbers literally yields parasitic rests, false
 * voices and scattered chords. Everything here works on copies: playback keeps
 * the original events.
 */

/** Notes this close (in quarter notes) are struck together. */
export const CHORD_TOLERANCE = 0.05;
const ROLL_MAX_GAP = 0.13;
const ROLL_MAX_SPREAD = 0.5;
const ORNAMENT_MAX_DURATION = 0.1;
const LEGATO_TOLERANCE = 0.26;
const EPS = 1e-6;

const pitchOf = note => getMidiNumber(note.pitch) ?? 0;
const endOf = note => note.startTime + note.duration;
const isMultiple = (value, unit) => Math.abs(value / unit - Math.round(value / unit)) < 1e-4;
// 960 divisions hold binary values down to 1/64 beat and triplets exactly.
const snap = value => Math.round(value * 960) / 960;

/** Order notes the way they are read: by onset, then from low to high. */
export function sortNotes(notes) {
    return [...notes].sort((a, b) => a.startTime - b.startTime || pitchOf(a) - pitchOf(b));
}

/** Length of the rolled chord starting at `from`, or 0 when there is none. */
function rolledChordLength(sorted, from) {
    let best = 0;
    let direction = 0;
    let shortestEnd = endOf(sorted[from]);
    for (let i = from + 1; i < sorted.length; i++) {
        const note = sorted[i];
        const spread = note.startTime - sorted[from].startTime;
        if (note.startTime - sorted[i - 1].startTime > ROLL_MAX_GAP || spread > ROLL_MAX_SPREAD) break;
        const step = Math.sign(pitchOf(note) - pitchOf(sorted[i - 1]));
        if (step === 0 || (direction && step !== direction)) break;
        direction = step;
        shortestEnd = Math.min(shortestEnd, endOf(note));
        // Every finger must still be down well after the last one lands; that
        // is what separates a rolled chord from a fast run.
        if (shortestEnd - note.startTime < Math.max(0.2, spread)) break;
        if (i - from >= 2 && spread > CHORD_TOLERANCE) best = i - from + 1;
    }
    return best;
}

/**
 * Group notes into the gestures a player reads: single notes, chords (even
 * when played slightly unevenly) and rolled chords. Each group exposes
 * `{ startTime, notes, rolled }`; chord notes run from low to high, rolled
 * chords keep the order in which they are played.
 */
export function groupNotes(notes) {
    const sorted = sortNotes(notes);
    const groups = [];
    for (let i = 0; i < sorted.length;) {
        const first = sorted[i];
        const rolled = rolledChordLength(sorted, i);
        let count = rolled || 1;
        if (!rolled) {
            while (i + count < sorted.length) {
                const next = sorted[i + count];
                const delay = next.startTime - first.startTime;
                const together = delay <= EPS || (
                    delay <= CHORD_TOLERANCE
                    // A very fast run is not a chord: the notes must overlap.
                    && delay <= Math.min(first.duration ?? 0, next.duration ?? 0) / 2
                    && !sorted.slice(i, i + count).some(n => pitchOf(n) === pitchOf(next))
                );
                if (!together) break;
                count++;
            }
        }
        const members = sorted.slice(i, i + count);
        groups.push({
            startTime: first.startTime,
            notes: rolled ? members : members.sort((a, b) => pitchOf(a) - pitchOf(b)),
            rolled: rolled > 0,
        });
        i += count;
    }
    return groups;
}

/** Fold a written-out mordent or trill (very fast a-b-a-…) into its main note. */
function foldOrnaments(groups) {
    const out = [];
    const single = group => group?.notes.length === 1 && group.notes[0].duration <= ORNAMENT_MAX_DURATION;
    for (let i = 0; i < groups.length;) {
        let count = 0;
        if (single(groups[i]) && single(groups[i + 1])) {
            const main = pitchOf(groups[i].notes[0]);
            const other = pitchOf(groups[i + 1].notes[0]);
            if (main !== other && Math.abs(main - other) <= 2) {
                count = 2;
                while (single(groups[i + count])
                    && pitchOf(groups[i + count].notes[0]) === (count % 2 ? other : main)
                    && groups[i + count].startTime - groups[i + count - 1].startTime <= ORNAMENT_MAX_DURATION) count++;
                if (count % 2 === 0) count--;
            }
            if (count >= 3) {
                const note = groups[i].notes[0];
                const ornament = count > 3 ? 'trill' : other > main ? 'mordent-upper' : 'mordent-lower';
                out.push({ ...groups[i], notes: [{
                    ...note, ornament,
                    duration: endOf(groups[i + count - 1].notes[0]) - note.startTime,
                }] });
                i += count;
                continue;
            }
        }
        out.push(groups[i++]);
    }
    return out;
}

// Finer or ternary grids need stronger evidence than the plain binary ones.
const GRIDS = [[1, 0], [1 / 2, 0.005], [1 / 4, 0.01], [1 / 3, 0.02], [1 / 8, 0.02], [1 / 6, 0.03], [1 / 12, 0.045], [1 / 16, 0.045]];

/** Snap onsets, choosing for each beat the simplest grid that explains it. */
function quantizeOnsets(groups) {
    const beats = new Map();
    for (const group of groups) {
        const beat = Math.floor(group.startTime + 0.08);
        if (!beats.has(beat)) beats.set(beat, []);
        beats.get(beat).push(group);
    }
    for (const [beat, members] of beats) {
        let best = null;
        for (const [grid, penalty] of GRIDS) {
            const slots = members.map(group => Math.round((group.startTime - beat) / grid));
            if (new Set(slots).size !== slots.length) continue;
            const error = Math.max(...members.map((group, i) => Math.abs(group.startTime - beat - slots[i] * grid)));
            if (!best || error + penalty < best.score - 1e-9) best = { score: error + penalty, grid, slots };
        }
        const ternary = Boolean(best) && best.slots.some(slot => !isMultiple(slot * best.grid, 1 / 16));
        members.forEach((group, i) => {
            group.onset = snap(best ? beat + best.slots[i] * best.grid : group.startTime);
            group.ternary = ternary;
        });
    }
    // Rounding up to the next beat must never swap or stack two gestures.
    groups.forEach((group, i) => {
        if (i > 0 && group.onset <= groups[i - 1].onset) group.onset = snap(groups[i - 1].onset + 1 / 16);
    });
}

/** Snap a release that is followed by genuine silence. */
function quantizeRelease(onset, duration, ternary) {
    const end = onset + duration;
    const slack = Math.max(0.07, duration * 0.06);
    // Players let go early far more often than late.
    const earlySlack = Math.max(slack, Math.min(0.2, duration * 0.18));
    // Notation apps export notes at about 95% of their value: on a long note the
    // missing part exceeds half a beat, so aim for the next beat.
    const nextBeat = Math.ceil(end - 0.03);
    if (duration >= 4 && nextBeat - end <= slack) return snap(nextBeat);
    for (const grid of [1, 1 / 2, ...(ternary ? [1 / 3, 1 / 6] : []), 1 / 4, 1 / 8]) {
        const candidate = Math.round(end / grid) * grid;
        if (candidate > onset + EPS && candidate - end <= earlySlack && end - candidate <= slack) return snap(candidate);
    }
    return snap(onset + Math.max(1 / 16, Math.round(duration * 16) / 16));
}

/**
 * Whether a gesture is a weak note inside an even run. Holding it down is finger
 * or pedal legato, not a second voice: the run stays in plain equal values.
 */
function insideRun(index, groups, pulse) {
    const [previous, current, next] = [groups[index - 1], groups[index], groups[index + 1]];
    if (!previous || !next || isMultiple(current.onset, pulse)) return false;
    const gap = next.onset - current.onset;
    return gap <= pulse / 2 + EPS && Math.abs(current.onset - previous.onset - gap) < EPS;
}

/** Written duration of one note, given the hand's later onsets. */
function writtenEnd(note, group, index, groups, pulse) {
    const performedEnd = group.onset + (endOf(note) - group.startTime);
    if (insideRun(index, groups, pulse) && performedEnd > groups[index + 1].onset) return groups[index + 1].onset;
    // First onset the note does not clearly ring through.
    let next = index + 1;
    while (next < groups.length && groups[next].onset < performedEnd - EPS) next++;
    // Legato: fingers overlapping only the very next gesture are not a voice.
    if (next === index + 2) {
        const following = groups[index + 1];
        const followingEnd = Math.max(...following.notes.map(endOf)) - following.startTime + following.onset;
        if (performedEnd - following.onset <= LEGATO_TOLERANCE && performedEnd <= followingEnd + 0.05) return following.onset;
    }
    // A long note may also just brush the last onset it reaches.
    if (next - 1 > index && performedEnd - groups[next - 1].onset <= 0.06) return groups[next - 1].onset;
    if (next < groups.length) {
        const available = groups[next].onset - group.onset;
        const played = performedEnd - group.onset;
        const ratio = played / available;
        // Performed notes are released early; write the full value unless the
        // silence is long enough to be meant as a rest.
        if (ratio >= 0.9 || available - played < 0.26 && ratio >= 0.7 || available <= 0.5 + EPS && ratio >= 0.4) {
            return groups[next].onset;
        }
    }
    return quantizeRelease(group.onset, performedEnd - group.onset, group.ternary);
}

/**
 * Keep at most two simultaneous voices per staff, as in piano notation: the
 * longest-running part stays, the others stop at the next onset. This is what
 * turns a pedalled arpeggio back into a readable line.
 */
function limitVoices(groups) {
    let active = [];
    for (const group of groups) {
        const lengths = [...new Set(group.notes.map(n => n.writtenEnd))].sort((a, b) => a - b);
        if (lengths.length > 2) {
            for (const note of group.notes) if (note.writtenEnd !== lengths.at(-1)) note.writtenEnd = lengths[0];
        }
        active = active.filter(unit => unit.end > group.onset + EPS);
        const room = Math.max(0, 2 - Math.min(2, lengths.length));
        if (active.length > room) {
            const keep = [...active].sort((a, b) => a.onset - b.onset || b.end - a.end).slice(0, room);
            for (const unit of active) {
                if (keep.includes(unit)) continue;
                for (const note of unit.notes) note.writtenEnd = group.onset;
            }
            active = keep;
        }
        for (const end of new Set(group.notes.map(n => n.writtenEnd))) {
            active.push({ onset: group.onset, end, notes: group.notes.filter(n => n.writtenEnd === end) });
        }
    }
}

/**
 * Notation-ready copy of one hand. Output notes carry written `startTime` and
 * `duration`, plus `rolled`, `ornament` and `ternary` engraving hints.
 * `pulse` is the length of the felt beat, 1.5 in 6/8.
 */
export function toWrittenNotes(notes, pulse = 1) {
    const playable = (notes || []).filter(n => Number.isFinite(n.startTime) && n.duration > 0 && getMidiNumber(n.pitch) !== null);
    const groups = foldOrnaments(groupNotes(playable)).map(g => ({ ...g, notes: g.notes.map(n => ({ ...n })) }));
    quantizeOnsets(groups);
    groups.forEach((group, i) => {
        for (const note of group.notes) note.writtenEnd = writtenEnd(note, group, i, groups, pulse);
        // Chord members released at different times still share one stem when
        // nothing else happens before the last release.
        const ends = group.notes.map(n => n.writtenEnd);
        const last = Math.max(...ends);
        const first = Math.min(...ends);
        if (last > first && !(groups[i + 1]?.onset < last - EPS)) {
            for (const note of group.notes) note.writtenEnd = last;
        } else if (last > first) {
            const interrupted = groups[i + 1].onset;
            const early = group.notes.filter(n => n.writtenEnd <= interrupted + EPS);
            for (const note of early) note.writtenEnd = Math.max(...early.map(n => n.writtenEnd));
        }
    });
    limitVoices(groups);
    return groups.flatMap(group => group.notes.map(({ writtenEnd: end, ...note }) => ({
        ...note,
        startTime: group.onset,
        duration: snap(end - group.onset),
        rolled: group.rolled,
        ternary: group.ternary,
    })));
}
