import React, { useMemo, useState, useCallback, useEffect, useRef } from 'react';
import { getFrenchNoteName, getFrenchKeyName } from '../models/song';
import { analyzeSong } from '../utils/analyzeSong.js';
import { quarterNotesPerMeasure } from '../utils/timing.js';
import { withChromaticSpelling } from '../utils/sheetMusic.js';
import { audioEngine } from '../services/AudioEngine';
import { useDeviceContext } from '../hooks/useDeviceContext';
import { CoordinationTimeline } from './learn/CoordinationTimeline';
import { PlaybackDock } from './PlaybackDock';
import { MobileHeader } from './MobileHeader';
import { LearnSidebar } from './learn/LearnSidebar';

// ── Sub-components ────────────────────────────────────────────────────────────


// Hand → theme-token trio (fill / border / text).
function handTokens(hand) {
    return hand === 'right'
        ? { bg: 'var(--hand-right-dim)', border: 'var(--hand-right-border)', fg: 'var(--hand-right)' }
        : { bg: 'var(--hand-left-dim)', border: 'var(--hand-left-border)', fg: 'var(--hand-left)' };
}

const ROLE_BADGE_STYLE = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    padding: '3px 8px',
    borderRadius: 8,
    // Dense enough for two chord names side by side in a 4-column card.
    fontSize: 11,
    fontWeight: 800,
    letterSpacing: '0.01em',
    lineHeight: 1.1,
    whiteSpace: 'nowrap',
};

// Repeating-wave glyph — reads as "ostinato" (a motif looping).
function OstinatoGlyph() {
    return (
        <svg width="16" height="12" viewBox="0 0 16 12" fill="none" aria-hidden
            style={{ flexShrink: 0 }}>
            <path d="M1 7 Q3 3 5 7 T9 7 T13 7" stroke="currentColor" strokeWidth="1.4"
                strokeLinecap="round" fill="none" />
            <path d="M1 10 Q3 6 5 10 T9 10 T13 10" stroke="currentColor" strokeWidth="1.4"
                strokeLinecap="round" fill="none" opacity="0.5" />
        </svg>
    );
}

// Stacked note heads on one stem — reads as a chord.
function ChordGlyph() {
    return (
        <svg width="11" height="14" viewBox="0 0 11 14" fill="none" aria-hidden
            style={{ flexShrink: 0 }}>
            <path d="M9 12 L9 1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
            {[4, 8, 12].map(y => (
                <ellipse key={y} cx="5.4" cy={y} rx="3.6" ry="1.5" fill="currentColor" />
            ))}
        </svg>
    );
}

// Framed badge shared by chords, ostinatos and pedals: the icon says which one
// it is, the text only names it. The tooltip spells it out.
const RoleBadge = React.memo(function RoleBadge({ glyph, label, title, repetitions = 1, hand }) {
    const t = handTokens(hand);
    return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, maxWidth: '100%', minWidth: 0 }}>
            <span
                role="img"
                title={title}
                aria-label={title}
                style={{
                    ...ROLE_BADGE_STYLE,
                    background: t.bg, border: `2px solid ${t.border}`, color: t.fg,
                    maxWidth: '100%', minWidth: 0,
                }}
            >
                {glyph}
                <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {label}
                </span>
            </span>
            {repetitions > 1 && (
                <strong style={{ color: t.fg, fontSize: 11, flexShrink: 0 }}>×{repetitions}</strong>
            )}
        </span>
    );
});

function ChordBadge({ label, repetitions, hand }) {
    return <RoleBadge glyph={<ChordGlyph />} label={label} title={`Accord ${label}`} repetitions={repetitions} hand={hand} />;
}

// Sustained-line glyph for a pédale (a single long held tone).
function PedalGlyph() {
    return (
        <svg width="16" height="12" viewBox="0 0 16 12" fill="none" aria-hidden
            style={{ flexShrink: 0 }}>
            <circle cx="3" cy="6" r="2" fill="currentColor" />
            <path d="M5 6 L15 6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
    );
}

// Combined-harmony badge — belongs to BOTH hands, so it is NEUTRAL (no hand
// color). Sits top-right next to the measure number. "SIB Maj7/Ré · VI".
// Watermark style: the harmony lives at the very top-right of the card as a
// discreet semi-transparent label (no border/box) — it reads as part of the
// card's background, never pushes the layout.
const HarmonyBadge = React.memo(function HarmonyBadge({ harmony, keySignature }) {
    if (!harmony) return null;
    const keyName = keySignature
        ? `${keySignature.note} ${keySignature.mode === 'minor' ? 'mineur' : 'majeur'}`
        : '';
    const text = harmony.degree ? `${harmony.label} · ${harmony.degree}` : harmony.label;
    return (
        <span
            title={`Harmonie de la mesure${keyName ? ` (${keyName})` : ''}${harmony.altered ? ' — accord altéré/incomplet' : ''}`}
            style={{
                position: 'absolute',
                top: 7, right: 10,
                maxWidth: '68%',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                fontFamily: 'var(--font-mono)',
                fontSize: 9.5, fontWeight: 700, letterSpacing: '0.03em',
                color: 'var(--text-secondary)',
                opacity: 0.55,
                pointerEvents: 'auto',
                zIndex: 1,
            }}
        >{text}</span>
    );
});

// ── NoteRows ─────────────────────────────────────────────────────────────────
// The notes of one hand, in playing order. One pill per gesture: a chord is a
// single pill read from bottom to top, "≀" marks a rolled chord. Rows follow the
// beat, and a repeated motif is written once with ×N.
function NoteRows({ rows, hand, displayNoteName, keySignature, showOctaves, isMobile }) {
    // "Sol ré sol ré" may hop between octaves: name the octave when the same
    // note name stands for different keys.
    const pitches = new Set(rows.flatMap(row => row.groups.flatMap(group => group.notes.map(n => n.pitch))));
    const ambiguous = new Set();
    for (const pitch of pitches) {
        for (const other of pitches) if (pitch !== other && (pitch - other) % 12 === 0) ambiguous.add(pitch);
    }
    const pill = {
        fontSize: isMobile ? 8.5 : 9.5, fontWeight: 600,
        padding: isMobile ? '1px 4px' : '2px 5px',
        borderRadius: 4,
        background: `var(--hand-${hand}-dim)`,
        color: `var(--hand-${hand})`,
        border: `1px solid var(--hand-${hand}-border)`,
        whiteSpace: 'nowrap',
    };
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: isMobile ? 2 : 3, minHeight: 18 }}>
            {rows.map((row, ri) => (
                <div key={ri} style={{ display: 'flex', flexWrap: 'wrap', gap: isMobile ? 2 : 3, alignItems: 'center' }}>
                    {row.groups.map((group, gi) => (
                        <span key={gi} style={pill} title={group.rolled ? 'Accord arpégé' : undefined}>
                            {group.rolled && '≀ '}
                            {group.notes.map((note, ni) => (
                                <React.Fragment key={ni}>
                                    {ni > 0 && <span style={{ opacity: 0.55 }}> + </span>}
                                    {displayNoteName(note.pitch, keySignature)}
                                    {!showOctaves && ambiguous.has(note.pitch) && (
                                        <sub style={{ fontSize: '0.72em', opacity: 0.75, lineHeight: 0 }}>
                                            {getFrenchNoteName(note.pitch, keySignature).match(/-?\d+$/)?.[0]}
                                        </sub>
                                    )}
                                </React.Fragment>
                            ))}
                        </span>
                    ))}
                    {row.repetitions > 1 && (
                        <strong style={{ color: `var(--hand-${hand})`, fontSize: isMobile ? 10 : 11 }}>×{row.repetitions}</strong>
                    )}
                </div>
            ))}
        </div>
    );
}

// One hand on a measure card. Without Détails, chords (struck or broken),
// ostinatos and pedals are named by a badge and only the other notes are
// written. With Détails, every note is written below the badges.
function HandNotes({ measure, hand, showDetails, ...names }) {
    const role = measure[`${hand}Role`];
    const summary = measure[`${hand}Summary`];
    const isNamed = summary.length > 0 && summary.every(item => item.kind === 'chord');
    const parts = !isNamed && role ? [{ kind: 'role' }]
        : showDetails ? summary.filter(item => item.kind === 'chord')
            : summary;
    // Neighbouring badges share a line.
    const lines = [];
    for (const part of parts) {
        if (part.kind === 'chord' && lines.at(-1)?.[0].kind === 'chord') lines.at(-1).push(part);
        else lines.push([part]);
    }
    return (
        <div style={{ marginBottom: 5, minHeight: 18, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {lines.map((line, li) => line[0].kind === 'notes' ? (
                <NoteRows key={li} rows={line[0].rows} hand={hand} {...names} />
            ) : (
                <div key={li} style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
                    {line.map((part, pi) => part.kind === 'role'
                        ? <HandRoleBadge key={pi} role={role} hand={hand} />
                        : <ChordBadge key={pi} label={part.label} repetitions={part.repetitions} hand={hand} />)}
                </div>
            ))}
            {showDetails && <NoteRows rows={measure[`${hand}Rows`]} hand={hand} {...names} />}
        </div>
    );
}

function HandRoleBadge({ role, hand }) {
    if (role.kind === 'arpeggio') {
        return <ChordBadge label={role.badge.bareLabel} repetitions={role.badge.reps} hand={hand} />;
    }
    if (role.kind === 'ostinato') {
        const { motifLabels, repetitions } = role.ostinato;
        const motif = motifLabels.join('·');
        return (
            <RoleBadge glyph={<OstinatoGlyph />} label={motif} title={`Ostinato ${motif}, joué ${repetitions} fois`}
                repetitions={repetitions} hand={hand} />
        );
    }
    const { label, octave } = role.pedal;
    return (
        <RoleBadge glyph={<PedalGlyph />} label={octave ? `${label} · 8va` : label}
            title={`Pédale ${label}${octave ? ' à l’octave' : ''}, note tenue ou répétée`} hand={hand} />
    );
}

// ── MeasureCard (memoized) — compact design-aligned card ─────────────────────

const MeasureCard = React.memo(function MeasureCard({
    measure, keySignature, isHighlighted, onToggleHighlight, onPlay,
    showDetails, showOctaves, displayNoteName,
    isMobile,
    isCurrent = false, isPlaying = false,
    // Real measure duration in seconds. Drives the beat-fill animation so
    // the progress bar lines up with audio (start of fill = start of
    // measure, end of fill = end of measure). Falls back to 1.6s.
    measureDurationSec = 1.6,
}) {
    // Highlighted == manually starred (border accent), current == playback target
    const accentBorder = isCurrent || isHighlighted;

    const cardStyle = {
        position: 'relative',
        background: accentBorder ? 'var(--surface-2)' : 'var(--surface-1)',
        border: `1.5px solid ${accentBorder ? 'var(--accent)' : 'var(--border)'}`,
        borderRadius: 'var(--r-lg)',
        padding: '10px 11px',
        textAlign: 'left',
        transition: 'background-color var(--t-med), border-color var(--t-med), box-shadow var(--t-med)',
        boxShadow: accentBorder
            ? `0 0 0 3px var(--accent-dim), 0 4px 14px -4px var(--accent-dim)`
            : 'none',
        overflow: 'hidden',
        cursor: 'pointer',
        minHeight: 'auto',
    };

    // Notes are stored in "4 units per measure" convention. beatsPerMeasure
    // is purely visual (time signature numerator → division-line count).
    const beatsPerMeasure = measure.beatsPerMeasure || 4;
    const unitsPerMeasure = measure.unitsPerMeasure || 4;
    // Note start times reset at every phrase. Deriving the local measure start
    // from the global card number collapsed every phrase after the first onto
    // the left edge of its rhythm strip.
    const measureStartUnits = measure.measureStartUnits
        ?? ((measure.number - 1) * unitsPerMeasure);
    const onsetPositions = (groups) => (groups || []).map(g =>
        Math.max(0, Math.min(1, (g.startTime - measureStartUnits) / unitsPerMeasure)));
    const rightTimes = onsetPositions(measure.melodyGroups);
    const leftTimes = onsetPositions(measure.chordGroups);
    const names = { showDetails, displayNoteName, keySignature, showOctaves, isMobile };

    return (
        <div
            onClick={() => onPlay(measure, 'both')}
            onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onPlay(measure, 'both');
                }
            }}
            role="button"
            tabIndex={0}
            aria-label={`Écouter la mesure ${measure.number}`}
            style={cardStyle}
        >
            {/* Animated playing bar at top */}
            {isCurrent && isPlaying && (
                <div style={{
                    position: 'absolute', top: 0, left: 0, right: 0, height: 2,
                    background: 'linear-gradient(90deg, transparent, var(--accent), transparent)',
                    backgroundSize: '200% 100%',
                    animation: `design-playbarSlide ${measureDurationSec}s linear infinite`,
                }} />
            )}

            {/* Combined-harmony watermark — absolute at the card's very
                top-right, carries the harmonic degree exclusively. */}
            <HarmonyBadge harmony={measure.harmony} keySignature={keySignature} />

            {/* Top row: measure number. */}
            <div style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                gap: 6, marginBottom: 7,
            }}>
                <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); onToggleHighlight(measure.number); }}
                    style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 11, fontWeight: 700,
                        color: accentBorder ? 'var(--accent)' : 'var(--text-tertiary)',
                        letterSpacing: '0.04em',
                        cursor: 'pointer',
                        border: 0,
                        padding: 0,
                        background: 'transparent',
                    }}
                    title="Surligner cette mesure"
                    aria-label={`Surligner la mesure ${measure.number}`}
                >
                    {String(measure.number).padStart(2, '0')}
                </button>
            </div>

            <HandNotes measure={measure} hand="right" {...names} />
            <HandNotes measure={measure} hand="left" {...names} />

            {/* Beat timeline with rhythm dots */}
            <div style={{ marginTop: 10, height: 14, position: 'relative' }}>
                {/* Track line */}
                <div style={{
                    position: 'absolute', left: 0, right: 0, top: '50%',
                    transform: 'translateY(-50%)',
                    height: 3,
                    background: 'var(--surface-3)',
                    borderRadius: 2,
                    overflow: 'hidden',
                }}>
                    {Array.from({ length: beatsPerMeasure - 1 }, (_, i) => (i + 1) / beatsPerMeasure).map((p, i) => (
                        <div key={i} style={{
                            position: 'absolute', left: `${p * 100}%`, top: 0, bottom: 0, width: 1,
                            background: 'var(--border-strong)',
                        }} />
                    ))}
                    {isCurrent && isPlaying && (
                        <div style={{
                            position: 'absolute', left: 0, top: 0, bottom: 0,
                            background: 'var(--accent)',
                            borderRadius: 2,
                            animation: `design-beatFill ${measureDurationSec}s linear infinite`,
                        }} />
                    )}
                </div>
                {rightTimes.map((t, i) => (
                    <div key={`rt${i}`} style={{
                        position: 'absolute', left: `${t * 100}%`, top: 0,
                        width: 6, height: 6, borderRadius: '50%',
                        background: 'var(--hand-right)',
                        border: '1.5px solid var(--surface-1)',
                        transform: 'translateX(-50%)',
                    }} />
                ))}
                {leftTimes.map((t, i) => (
                    <div key={`lt${i}`} style={{
                        position: 'absolute', left: `${t * 100}%`, bottom: 0,
                        width: 6, height: 6, borderRadius: '50%',
                        background: 'var(--hand-left)',
                        border: '1.5px solid var(--surface-1)',
                        transform: 'translateX(-50%)',
                    }} />
                ))}
            </div>

        </div>
    );
});

// Small toggle pill for header right-area actions (Oct, Détails)
function SmallToggleBtn({ label, active, onClick }) {
    return (
        <button
            onClick={onClick}
            style={{
                padding: '4px 10px',
                fontSize: 11,
                fontWeight: 600,
                borderRadius: 'var(--r-pill)',
                border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                background: active ? 'var(--accent-dim)' : 'transparent',
                color: active ? 'var(--accent)' : 'var(--text-secondary)',
                cursor: 'pointer',
                minHeight: 0,
                transition: 'background-color var(--t-fast), border-color var(--t-fast), color var(--t-fast)',
            }}
        >
            {label}
        </button>
    );
}

// ── Main component ────────────────────────────────────────────────────────────

export function LiveLearning({ song: storedSong, onToggleHighlight }) {
    const song = useMemo(() => withChromaticSpelling(storedSong), [storedSong]);
    const { isMobile } = useDeviceContext();
    const [showDetails, setShowDetails] = useState(false);
    const [showOctaves, setShowOctaves] = useState(false);
    const [focusedMeasure, setFocusedMeasure] = useState(1);
    const [isPlaying, setIsPlaying] = useState(false);
    const [playbackHand, setPlaybackHand] = useState('both');
    const [currentBPM, setCurrentBPM] = useState(song?.tempo || 120);
    const [isLooping, setIsLooping] = useState(false);
    const [selectedPhraseIndex, setSelectedPhraseIndex] = useState('');
    const [loopConfig, setLoopConfig] = useState(null);
    const [playingMeasure, setPlayingMeasure] = useState(-1);
    const [isMetronomeOn, setIsMetronomeOn] = useState(false);
    const [metronomeSubdivision, setMetronomeSubdivision] = useState('quarter');
    const [loopEditorOpen, setLoopEditorOpen] = useState(false);
    const measureRefs = useRef({});
    const playbackIntervalRef = useRef(null);
    const playingMeasureRef = useRef(-1);
    // Read through a ref so that play/pause does not re-render every card.
    const isPlayingRef = useRef(false);
    useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);


    // Reset BPM when song changes — intentional sync from prop, not a cascade
    useEffect(() => {
        /* eslint-disable-next-line react-hooks/set-state-in-effect */
        if (song?.tempo) setCurrentBPM(song.tempo);
    }, [song?.tempo]);

    // Analyze and structure the song data
    const analysis = useMemo(() => analyzeSong(song), [song]);

    // Group measures by phrase, then by 4 within each phrase
    const phrasesWithGroups = useMemo(() => {
        if (!analysis || !song?.phrases) return [];

        const result = [];
        let measureIdx = 0;

        song.phrases.forEach((phrase, phraseIdx) => {
            const phraseMeasureCount = phrase.length;
            const measures = analysis.measures.slice(measureIdx, measureIdx + phraseMeasureCount);
            measureIdx += phraseMeasureCount;

            const groups = [];
            for (let i = 0; i < measures.length; i += 4) {
                groups.push(measures.slice(i, i + 4));
            }

            result.push({
                phraseName: phrase.name,
                phraseIndex: phraseIdx,
                groups
            });
        });

        return result;
    }, [analysis, song]);

    // ── Stable callbacks ──────────────────────────────────────────────────────

    // Phrase measure ranges for loop selector
    const phraseMeasureRanges = useMemo(() => {
        if (!song || !song.phrases) return [];
        let startMeasure = 1;
        return song.phrases.map((phrase) => {
            const range = {
                name: phrase.name,
                startMeasure,
                endMeasure: startMeasure + phrase.length - 1,
            };
            startMeasure += phrase.length;
            return range;
        });
    }, [song]);

    // Build a combined phrase for continuous playback via playPhrase
    const combinedPhrase = useMemo(() => {
        if (!song || !song.phrases || song.phrases.length === 0) return null;
        const melody = [];
        const chords = [];
        let beatOffset = 0;
        // Stored note times are quarter-note beats.
        song.phrases.forEach(phrase => {
            phrase.tracks.melody.forEach(n => {
                melody.push({ ...n, startTime: n.startTime + beatOffset });
            });
            phrase.tracks.chords.forEach(n => {
                chords.push({ ...n, startTime: n.startTime + beatOffset });
            });
            beatOffset += phrase.length * quarterNotesPerMeasure(song.timeSignature);
        });
        const totalLength = song.phrases.reduce((sum, p) => sum + p.length, 0);
        return {
            tracks: { melody, chords },
            length: totalLength,
        };
    }, [song]);

    const handlePlayMeasure = useCallback(async (measure, hand = 'both') => {
        setFocusedMeasure(measure.number);
        await audioEngine.initialize();

        // Stop any full-song playback that may be running
        if (isPlayingRef.current) {
            audioEngine.stop();
            audioEngine.stopMetronome();
            if (playbackIntervalRef.current) clearInterval(playbackIntervalRef.current);
            setIsPlaying(false);
            setPlayingMeasure(-1);
            playingMeasureRef.current = -1;
        }

        let notesToPlay = [];
        if (hand === 'both') {
            notesToPlay = [...measure.melody, ...measure.chords];
        } else if (hand === 'right') {
            notesToPlay = measure.melody;
        } else if (hand === 'left') {
            notesToPlay = measure.chords;
        }

        if (notesToPlay.length === 0) return;

        audioEngine.playNotes(notesToPlay, currentBPM);

        // Drive the same progress indicators as the full-song path.
        // Show this card as "playing" for the real duration of one measure,
        // then clear the state once audio finishes.
        const measureDurationMs =
            ((measure.unitsPerMeasure || 4) / 4) * (60 / Math.max(currentBPM, 1)) * 4 * 1000;

        setPlayingMeasure(measure.number);
        playingMeasureRef.current = measure.number;
        setIsPlaying(true);

        if (playbackIntervalRef.current) clearInterval(playbackIntervalRef.current);
        playbackIntervalRef.current = setTimeout(() => {
            playingMeasureRef.current = -1;
            setPlayingMeasure(-1);
            setIsPlaying(false);
        }, measureDurationMs);
    }, [currentBPM]);

    const startPlaybackTracking = useCallback((startMeasure, endMeasure) => {
        // Clear any existing interval
        if (playbackIntervalRef.current) clearInterval(playbackIntervalRef.current);

        setPlayingMeasure(startMeasure);

        // Use the 4-units-per-measure data convention for tracking.
        const UNITS_PER_MEASURE = quarterNotesPerMeasure(song.timeSignature);
        playbackIntervalRef.current = setInterval(() => {
            // Use getMusicSeconds (Transport.seconds - preroll) so the
            // tracked measure ignores the count-in bar when metronome is on.
            const musicSeconds = audioEngine.getMusicSeconds();
            if (musicSeconds <= 0) return; // Preroll or not started yet
            const beatsPerSecond = currentBPM / 60;
            const currentBeat = musicSeconds * beatsPerSecond + (startMeasure - 1) * UNITS_PER_MEASURE;
            const currentMsr = Math.floor(currentBeat / UNITS_PER_MEASURE) + 1;

            if (currentMsr > endMeasure) {
                // End of playback
                if (playbackIntervalRef.current) clearInterval(playbackIntervalRef.current);
                playingMeasureRef.current = -1;
                setPlayingMeasure(-1);
                setIsPlaying(false);
                audioEngine.stop();
                audioEngine.stopMetronome();
                return;
            }

            if (currentMsr !== playingMeasureRef.current) {
                playingMeasureRef.current = currentMsr;
                setPlayingMeasure(currentMsr);
                setFocusedMeasure(currentMsr);
            }
        }, 200);
    }, [currentBPM, song.timeSignature]);

    const handlePlayPause = useCallback(async () => {
        if (isPlaying) {
            audioEngine.stop();
            audioEngine.stopMetronome();
            if (playbackIntervalRef.current) clearInterval(playbackIntervalRef.current);
            setIsPlaying(false);
            setPlayingMeasure(-1);
            playingMeasureRef.current = -1;
        } else {
            if (!combinedPhrase || !analysis) return;
            await audioEngine.initialize();

            let endMeasure = analysis.totalMeasures;
            let effectiveStartMeasure = focusedMeasure;

            if (isLooping && loopConfig) {
                endMeasure = loopConfig.endMeasure;
                effectiveStartMeasure = Math.max(focusedMeasure, loopConfig.startMeasure);
            }

            const startPositionBeats = (effectiveStartMeasure - 1) * quarterNotesPerMeasure(song.timeSignature);

            // Build a filtered phrase if hand selection is not 'both'
            let phraseToPlay = combinedPhrase;
            if (playbackHand === 'right') {
                phraseToPlay = { ...combinedPhrase, tracks: { melody: combinedPhrase.tracks.melody, chords: [] } };
            } else if (playbackHand === 'left') {
                phraseToPlay = { ...combinedPhrase, tracks: { melody: [], chords: combinedPhrase.tracks.chords } };
            }

            const doPlay = () => {
                // Start the running metronome BEFORE playPhrase so it ticks
                // through both the preroll and the music when enabled.
                if (isMetronomeOn) {
                    audioEngine.startMetronome(currentBPM, metronomeSubdivision || 'quarter');
                }
                audioEngine.playPhrase(
                    phraseToPlay,
                    currentBPM,
                    startPositionBeats,
                    true, // stopAtEnd
                    () => {
                        setIsPlaying(false);
                        playingMeasureRef.current = -1;
                        setPlayingMeasure(-1);
                        if (playbackIntervalRef.current) clearInterval(playbackIntervalRef.current);
                    },
                    quarterNotesPerMeasure(song.timeSignature),
                    { preroll: isMetronomeOn },
                );
                setIsPlaying(true);
                setFocusedMeasure(effectiveStartMeasure);
                startPlaybackTracking(effectiveStartMeasure, endMeasure);
            };

            // Preroll is now handled by audioEngine.playPhrase when
            // metronome is on — see AudioEngine.playPhrase. The phrase
            // scheduling already offsets notes after the preroll, so we
            // just start tracking immediately. The `startPlaybackTracking`
            // loop reads getMusicSeconds() which returns negative during
            // the preroll, keeping the focused measure visually correct.
            doPlay();
        }
    }, [isPlaying, combinedPhrase, analysis, focusedMeasure, playbackHand, currentBPM, isLooping, loopConfig, isMetronomeOn, metronomeSubdivision, startPlaybackTracking, song.timeSignature]);

    // Cleanup on unmount
    useEffect(() => {
        return () => {
            if (playbackIntervalRef.current) clearInterval(playbackIntervalRef.current);
        };
    }, []);

    // Restart: stop and snap back to the first measure (shared dock button)
    const handleRestart = useCallback(() => {
        if (isPlaying) {
            audioEngine.stop();
            audioEngine.stopMetronome();
            if (playbackIntervalRef.current) clearInterval(playbackIntervalRef.current);
            setIsPlaying(false);
            setPlayingMeasure(-1);
            playingMeasureRef.current = -1;
        }
        setFocusedMeasure(1);
    }, [isPlaying]);

    const handleTempoChange = useCallback((bpm) => {
        setCurrentBPM(bpm);
        if (audioEngine.isPlaying) {
            audioEngine.setTempo(bpm);
        }
    }, []);

    const handleTimelineClick = useCallback((measureNum) => {
        setFocusedMeasure(measureNum);
    }, []);

    const handlePhraseSelect = useCallback((e) => {
        const val = e.target.value;
        setSelectedPhraseIndex(val);
        if (val !== '' && val !== 'custom') {
            const range = phraseMeasureRanges[parseInt(val)];
            if (range) {
                setLoopConfig(range);
                setFocusedMeasure(range.startMeasure);
            }
        }
    }, [phraseMeasureRanges]);

    // Auto-scroll during playback: keep the active measure card in view.
    // Only fires while `isPlaying` is true to avoid yanking the page on
    // manual measure focus changes. Skips the scroll when the card is
    // already well within the viewport (≥ 15 % margin on either side).
    useEffect(() => {
        if (!isPlaying || playingMeasure <= 0) return;
        const el = measureRefs.current[playingMeasure];
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const vh = window.innerHeight;
        const margin = vh * 0.15;
        const fullyVisible = rect.top >= margin && rect.bottom <= vh - margin;
        if (!fullyVisible) {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    }, [isPlaying, playingMeasure]);

    const displayNoteName = useCallback((pitch, keySignature) => {
        return getFrenchNoteName(pitch, keySignature, showOctaves);
    }, [showOctaves]);


    if (!analysis) {
        return (
            <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-secondary)' }}>
                Aucun morceau chargé. Importez un fichier MIDI pour commencer.
            </div>
        );
    }

    const highlightedMeasures = song.highlightedMeasures || [];

    return (
        <div className="live-learning" style={{ maxWidth: '1600px', margin: '0 auto', paddingBottom: 130 + (isMobile ? 64 : 0) }}>
            {/* MobileHeader on mobile; legacy compact bar on desktop */}
            {isMobile ? (
                <MobileHeader
                    title={song.title}
                    subtitle={`${getFrenchKeyName(analysis.key)} · ${analysis.tempo} BPM · ${analysis.totalMeasures} mesures`}
                    right={
                        <>
                            <SmallToggleBtn label="Oct" active={showOctaves} onClick={() => setShowOctaves(!showOctaves)} />
                            <SmallToggleBtn label="Détails" active={showDetails} onClick={() => setShowDetails(!showDetails)} />
                        </>
                    }
                />
            ) : (
            <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.5rem',
                marginBottom: '0.75rem',
                flexWrap: 'wrap',
                padding: '0.75rem 0',
            }}>
                <div style={{
                    display: 'flex',
                    alignItems: 'baseline',
                    gap: '0.5rem',
                    fontSize: '0.8rem',
                    color: 'var(--text-secondary)',
                    minWidth: 0,
                    flex: 1,
                }}>
                    <span style={{
                        fontSize: '1.15rem',
                        fontWeight: 500,
                        color: 'var(--text-primary)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                    }}>
                        {song.title}
                    </span>
                    <span style={{ color: 'var(--text-muted)' }}>·</span>
                    <span>{getFrenchKeyName(analysis.key)}</span>
                    <span style={{ color: 'var(--text-muted)' }}>·</span>
                    <span>{analysis.tempo} BPM</span>
                </div>
                <div style={{ display: 'flex', gap: '0.3rem', flexShrink: 0 }}>
                    <button
                        onClick={() => setShowOctaves(!showOctaves)}
                        style={{
                            padding: '0.25rem 0.5rem',
                            fontSize: '0.65rem',
                            borderRadius: 'var(--radius-md)',
                            border: '1px solid var(--border-color)',
                            background: showOctaves ? 'var(--accent-primary)' : 'var(--bg-secondary)',
                            color: showOctaves ? 'var(--bg-primary)' : 'var(--text-secondary)',
                            cursor: 'pointer',
                            minHeight: 'auto',
                            fontWeight: 500,
                        }}
                    >
                        Oct
                    </button>
                    <button
                        onClick={() => setShowDetails(!showDetails)}
                        style={{
                            padding: '0.25rem 0.5rem',
                            fontSize: '0.65rem',
                            borderRadius: 'var(--radius-md)',
                            border: '1px solid var(--border-color)',
                            background: showDetails ? 'var(--accent-primary)' : 'var(--bg-secondary)',
                            color: showDetails ? 'var(--bg-primary)' : 'var(--text-secondary)',
                            cursor: 'pointer',
                            minHeight: 'auto',
                            fontWeight: 500,
                        }}
                    >
                        Détails
                    </button>
                </div>
            </div>
            )}

            {/* Desktop layout: 2-column (content + right rail sidebar with HandGuides + Keyboard for current measure). */}
            <div style={{
                display: 'flex',
                flexDirection: 'row',
                gap: isMobile ? 0 : 18,
                alignItems: 'stretch',
            }}>
                <div style={{ flex: 1, minWidth: 0 }}>

            {/* Timeline (PINNED TOP on mobile) */}
            <CoordinationTimeline
                measures={analysis.measures}
                currentMeasureIndex={focusedMeasure - 1}
                playingMeasureIndex={playingMeasure > 0 ? playingMeasure - 1 : -1}
                isMobile={isMobile}
                onMeasureClick={handleTimelineClick}
                displayNoteName={displayNoteName}
                keySignature={song.key}
            />

            {/* Measure Grid (scrolls between pinned elements) */}
            <div style={{
                display: 'flex',
                flexDirection: 'column',
                gap: isMobile ? '1.5rem' : '2.5rem',
                padding: isMobile ? '0.75rem 0' : '1rem 0',
                paddingBottom: isMobile ? '180px' : '1rem',
                position: 'relative',
                zIndex: 1,
                isolation: 'isolate',
            }}>
                {phrasesWithGroups.map((phrase) => (
                    <div key={phrase.phraseIndex}>
                        {phrase.phraseIndex > 0 && (
                            <div style={{
                                padding: '0.5rem 1rem',
                                background: 'var(--bg-tertiary)',
                                borderLeft: '3px solid var(--accent-primary)',
                                borderRadius: 'var(--radius-md)',
                                fontWeight: 500,
                                fontSize: '0.9rem',
                                color: 'var(--text-primary)',
                                marginBottom: '1rem'
                            }}>
                                {phrase.phraseName}
                            </div>
                        )}

                        <div style={{ display: 'flex', flexDirection: 'column', gap: isMobile ? '1rem' : '1.5rem' }}>
                            {phrase.groups.map((group, groupIdx) => (
                                <div key={groupIdx}>
                                    <div style={{
                                        marginBottom: '0.5rem',
                                        display: 'flex', alignItems: 'baseline', justifyContent: 'space-between',
                                    }}>
                                        <span style={{
                                            fontSize: 10,
                                            color: 'var(--text-tertiary)',
                                            textTransform: 'uppercase',
                                            letterSpacing: '0.08em',
                                            fontWeight: 700,
                                        }}>Mesures</span>
                                        <span style={{
                                            fontFamily: 'var(--font-mono)',
                                            fontSize: 14, fontWeight: 700,
                                            letterSpacing: '-0.01em',
                                            color: 'var(--text-secondary)',
                                        }}>
                                            {String(group[0].number).padStart(2, '0')}–{String(group[group.length - 1].number).padStart(2, '0')}
                                        </span>
                                    </div>

                                    <div style={{
                                        display: 'grid',
                                        // minmax(0, 1fr): columns may shrink below their content's
                                        // min width — without it, long nowrap badges blow the grid
                                        // out over the right sidebar.
                                        gridTemplateColumns: isMobile ? 'repeat(2, minmax(0, 1fr))' : 'repeat(4, minmax(0, 1fr))',
                                        gap: isMobile ? '0.5rem' : '1rem'
                                    }}>
                                        {group.map((measure) => {
                                            const isBeingPlayed = playingMeasure === measure.number;
                                            return (
                                            <div
                                                key={measure.number}
                                                ref={el => { measureRefs.current[measure.number] = el; }}
                                            >
                                                <MeasureCard
                                                    measure={measure}
                                                    keySignature={song.key}
                                                    isHighlighted={highlightedMeasures.includes(measure.number)}
                                                    isCurrent={isBeingPlayed}
                                                    isPlaying={isPlaying && isBeingPlayed}
                                                    measureDurationSec={(measure.unitsPerMeasure || 4) * 60 / Math.max(currentBPM, 1)}
                                                    onToggleHighlight={onToggleHighlight}
                                                    onPlay={handlePlayMeasure}
                                                    showDetails={showDetails}
                                                    showOctaves={showOctaves}
                                                    displayNoteName={displayNoteName}
                                                    isMobile={isMobile}
                                                />
                                            </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                ))}
            </div>
                </div>

                {/* Right rail — desktop only. Shows HandGuides + mini
                    keyboard for the currently-focused measure. */}
                {!isMobile && (
                    <LearnSidebar
                        measure={analysis.measures.find(m => m.number === focusedMeasure)}
                        allMeasures={analysis.measures}
                        keySignature={song.key}
                        displayNoteName={displayNoteName}
                    />
                )}
            </div>

            {/* Universal PlaybackDock — fixed to viewport bottom on
                desktop, and just above the bottom tab bar on mobile. */}
            <div className="workspace-playback">
                    <PlaybackDock
                        playing={isPlaying}
                        onPlayPause={handlePlayPause}
                        onRestart={handleRestart}
                        speed={Math.round((currentBPM / Math.max(song.tempo, 1)) * 100)}
                        onSpeed={(pct) => handleTempoChange(Math.round((pct / 100) * song.tempo))}
                        handMode={playbackHand}
                        onHandMode={setPlaybackHand}
                        metronome={isMetronomeOn}
                        onMetronome={() => setIsMetronomeOn(!isMetronomeOn)}
                        metronomeSubdivision={metronomeSubdivision}
                        onMetronomeSubdivisionChange={setMetronomeSubdivision}
                        loop={isLooping}
                        onLoop={() => setIsLooping(!isLooping)}
                        loopRange={loopConfig ? [loopConfig.startMeasure, loopConfig.endMeasure] : [1, analysis.totalMeasures]}
                        onLoopRange={([from, to]) => setLoopConfig({ startMeasure: from, endMeasure: to })}
                        loopEditorOpen={loopEditorOpen}
                        onToggleLoopEditor={() => setLoopEditorOpen((o) => !o)}
                        totalMeasures={analysis.totalMeasures}
                        phrases={phraseMeasureRanges}
                        onPrev={() => {
                            if (phraseMeasureRanges?.length) {
                                const idx = parseInt(selectedPhraseIndex, 10);
                                if (!isNaN(idx) && idx > 0) handlePhraseSelect({ target: { value: String(idx - 1) } });
                                else setFocusedMeasure((m) => Math.max(1, m - 1));
                            } else {
                                setFocusedMeasure((m) => Math.max(1, m - 1));
                            }
                        }}
                        onNext={() => {
                            if (phraseMeasureRanges?.length) {
                                const idx = parseInt(selectedPhraseIndex, 10);
                                if (!isNaN(idx) && idx < phraseMeasureRanges.length - 1) handlePhraseSelect({ target: { value: String(idx + 1) } });
                                else setFocusedMeasure((m) => Math.min(analysis.totalMeasures, m + 1));
                            } else {
                                setFocusedMeasure((m) => Math.min(analysis.totalMeasures, m + 1));
                            }
                        }}
                    />
                </div>
        </div>
    );
}

// Helper functions extracted to src/utils/measureUtils.js
