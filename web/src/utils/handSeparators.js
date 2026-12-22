/**
 * Hand separator lines: from `fromMeasure` on, notes above `pitch` belong to
 * the right hand and the others to the left. A null pitch ends the line.
 *
 * The lines are written into the hand tracks as soon as they change, so every
 * mode, export and the Android app only have to read the tracks. A note that a
 * line sent to the other hand carries `movedByLine`, to come back with it.
 */
const EPSILON = 1e-9;
const other = hand => (hand === 'melody' ? 'chords' : 'melody');

export const measureOf = (startTime, unitsPerMeasure) => Math.floor((startTime + EPSILON) / unitsPerMeasure);

export function separatorAt(separators, measure) {
    let found = null;
    for (const separator of separators || []) {
        if (separator.fromMeasure <= measure && (!found || separator.fromMeasure >= found.fromMeasure)) found = separator;
    }
    return found;
}

/** The hand a line gives to a pitch, or null where no line applies. */
export function handFromLine(separators, measure, pitch) {
    const line = separatorAt(separators, measure)?.pitch ?? null;
    return line === null ? null : pitch > line ? 'melody' : 'chords';
}

/** Hand for a new note: the line when there is one, else middle C. */
export function handForNewNote(phrase, startTime, pitch, unitsPerMeasure) {
    return handFromLine(phrase.handSeparators, measureOf(startTime, unitsPerMeasure), pitch)
        ?? (pitch >= 60 ? 'melody' : 'chords');
}

const place = (note, from, target) => {
    const { movedByLine, ...plain } = note;
    const origin = movedByLine ? other(from) : from;
    const hand = target ?? origin;
    return { hand, note: hand === origin ? plain : { ...plain, movedByLine: true } };
};

/**
 * Replace the lines of a phrase. Only measures whose line changes are touched:
 * hands corrected note by note elsewhere stay as they are.
 */
export function applyHandSeparators(phrase, separators, unitsPerMeasure) {
    const next = [...separators].sort((a, b) => a.fromMeasure - b.fromMeasure);
    const tracks = { melody: [], chords: [] };
    for (const from of ['melody', 'chords']) {
        for (const note of phrase.tracks[from]) {
            const measure = measureOf(note.startTime, unitsPerMeasure);
            const before = separatorAt(phrase.handSeparators, measure)?.pitch ?? null;
            const after = separatorAt(next, measure)?.pitch ?? null;
            const placed = before === after
                ? { hand: from, note }
                : place(note, from, handFromLine(next, measure, note.pitch));
            tracks[placed.hand].push(placed.note);
        }
    }
    for (const hand of ['melody', 'chords']) tracks[hand].sort((a, b) => a.startTime - b.startTime);
    return { ...phrase, tracks, handSeparators: next, handSeparatorsApplied: true };
}

/** Edit one note; dragging it across the line also changes its hand. */
export function updateNote(phrase, trackName, noteId, updates, unitsPerMeasure) {
    // A drag may still name the hand the note had when it started.
    const from = [trackName, other(trackName)].find(hand => phrase.tracks[hand].some(note => note.id === noteId));
    if (!from) return phrase;
    const current = phrase.tracks[from].find(note => note.id === noteId);
    const edited = { ...current, ...updates };
    const side = note => handFromLine(phrase.handSeparators, measureOf(note.startTime, unitsPerMeasure), note.pitch);
    const target = side(edited);
    const placed = target === side(current) ? { hand: from, note: edited } : place(edited, from, target);
    if (placed.hand === from) {
        return { ...phrase, tracks: { ...phrase.tracks, [from]: phrase.tracks[from].map(note => (note.id === noteId ? placed.note : note)) } };
    }
    return {
        ...phrase,
        tracks: {
            [from]: phrase.tracks[from].filter(note => note.id !== noteId),
            [placed.hand]: [...phrase.tracks[placed.hand], placed.note],
        },
    };
}
