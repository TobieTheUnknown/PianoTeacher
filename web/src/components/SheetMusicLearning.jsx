import { quarterNotesPerMeasure } from '../utils/timing.js';
import { notesInPlaybackRange } from '../utils/playbackRange.js';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
    flattenSongMeasures,
    renderMeasure,
    resolveSheetTheme,
    splitIntoLines,
    suggestUpperOctaveShift,
    suggestLowerOctaveShift,
    computeHeaderWidth,
    computeNoteArea,
    withChromaticSpelling,
    xAtFraction,
    TREBLE_CLEF,
    BASS_CLEF,
    toKotlinKeySig,
} from '../utils/sheetMusic';
import { buildSystem, chooseClefs, planMeasure, readableWidth } from '../utils/engraving.js';
import { PlaybackDock } from './PlaybackDock';
import { audioEngine } from '../services/AudioEngine';
import { safeFileName, StorageService } from '../services/StorageService';
import styles from './SheetMusicLearning.module.css';

/**
 * Sheet Music Learning — design-aligned partition view.
 *
 * Layout mirrors the design prototype (SheetSc):
 *   MobileHeader · KeyTempoBar · stacked SheetSystems (4 measures/row) ·
 *   hand-toggle pills · PlaybackDock
 *
 * Each SheetSystem stacks 4 measure canvases side-by-side, sharing one
 * row. The first measure of each row shows clefs + key signature.
 */
// Compact toolbar pill — shared by key / time-signature / tempo chips.
const PER_LINE_KEY = 'piano-teacher-measures-per-line';
const MIN_LINE_SPACING = 4;

const TOOLBAR_PILL = {
    padding: '5px 10px',
    background: 'var(--surface-1)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--r-sm)',
    fontSize: 12,
    color: 'var(--text-secondary)',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 7,
    height: 30,
    boxSizing: 'border-box',
};

/**
 * Resolve the canvas colour palette from the live CSS theme tokens so the
 * engraving follows the theme editor (accent + hand-colour presets). Re-resolves
 * when the theme/accent/hands data-attributes change on <html>.
 */
function useSheetTheme() {
    const resolveDeskTheme = () => ({
        ...resolveSheetTheme(typeof document !== 'undefined' ? document.documentElement : null),
        staffLine: 'rgba(32, 36, 43, 0.38)',
        ledger: 'rgba(32, 36, 43, 0.62)',
        clef: '#24272d',
        keySig: '#343941',
        bracket: 'rgba(32, 36, 43, 0.58)',
        bar: 'rgba(32, 36, 43, 0.48)',
        measureNum: '#6d655b',
    });
    const [theme, setTheme] = useState(resolveDeskTheme);
    useEffect(() => {
        if (typeof document === 'undefined') return;
        const root = document.documentElement;
        const update = () => setTheme(resolveDeskTheme());
        update();
        const mo = new MutationObserver(update);
        mo.observe(root, {
            attributes: true,
            attributeFilter: ['data-theme', 'data-accent', 'data-hands'],
        });
        return () => mo.disconnect();
    }, []);
    return theme;
}

export function SheetMusicLearning({ song: storedSong, isMobile = false }) {
    const song = useMemo(() => withChromaticSpelling(storedSong), [storedSong]);
    const sheetTheme = useSheetTheme();
    const beatsPerMeasure = quarterNotesPerMeasure(song?.timeSignature);
    const measures = useMemo(
        () => flattenSongMeasures(song, beatsPerMeasure),
        [song, beatsPerMeasure]
    );

    const useFlats = useMemo(() => {
        const ks = toKotlinKeySig(song?.key);
        return ks?.useFlats || false;
    }, [song?.key]);

    const allMelody = useMemo(() => measures.flatMap((m) => m.melodyNotes), [measures]);
    const allChords = useMemo(() => measures.flatMap((m) => m.chordNotes), [measures]);

    // A hand sitting between the staves is better served by a clef change than
    // by an octave sign, so only the outward shifts are kept.
    const upperShift = useMemo(
        () => Math.min(0, suggestUpperOctaveShift(allMelody, TREBLE_CLEF, useFlats)),
        [allMelody, useFlats]
    );
    const lowerShift = useMemo(
        () => Math.max(0, suggestLowerOctaveShift(allChords, BASS_CLEF, useFlats)),
        [allChords, useFlats]
    );

    // Engraving only depends on the song: compute it once, not per frame.
    const engraved = useMemo(() => {
        const upper = chooseClefs(measures.map((m) => m.melodyNotes), TREBLE_CLEF, useFlats);
        const lower = chooseClefs(measures.map((m) => m.chordNotes), BASS_CLEF, useFlats);
        return measures.map((measure, i) => ({
            number: i + 1,
            clefs: [upper[i], lower[i]],
            plan: planMeasure(measure, {
                clefs: { upper: upper[i], lower: lower[i] },
                upperShift, lowerShift, beatsPerMeasure, useFlats,
                keySig: song?.key, timeSignature: song?.timeSignature,
            }),
        }));
    }, [measures, beatsPerMeasure, useFlats, upperShift, lowerShift, song?.key, song?.timeSignature]);

    // Playback / view state
    const [playing, setPlaying] = useState(false);
    const [speed, setSpeed] = useState(100);
    const [handMode, setHandMode] = useState('both');   // 'left' | 'right' | 'both'
    const [currentMeasure, setCurrentMeasure] = useState(1);
    const [metronome, setMetronome] = useState(false);
    const [metronomeSubdivision, setMetronomeSubdivision] = useState('quarter');
    const [loop, setLoop] = useState(false);
    const [loopRange, setLoopRange] = useState([1, 1]);
    const [loopEditorOpen, setLoopEditorOpen] = useState(false);
    // Preview playing state — true during single-measure click previews so the
    // playhead RAF loop also runs for them (no dock Play needed).
    const [previewPlaying, setPreviewPlaying] = useState(false);
    const previewTimeoutRef = useRef(null);
    // The playhead element is moved directly, 60 times per second, without
    // rendering React or repainting any score canvas.
    const playheadRef = useRef(null);
    // Measure from which the audio clock currently counts.
    const originMeasureRef = useRef(1);

    // Details toggle — persisted in localStorage, OFF by default (stemless view)
    const LS_KEY = 'piano-teacher-sheet-classic';
    const [showDetails, setShowDetails] = useState(() => {
        try {
            const stored = localStorage.getItem(LS_KEY);
            return stored == null ? true : stored === 'true';
        } catch { return true; }
    });
    const handleToggleDetails = () => {
        setShowDetails((prev) => {
            const next = !prev;
            try { localStorage.setItem(LS_KEY, String(next)); } catch { /* ignore */ }
            return next;
        });
    };

    // Stop the metronome when the user toggles it off mid-playback or
    // unmounts the page. We DON'T start it on toggle — the metronome
    // should only tick during actual playback (after the preroll), like
    // on the Apprentissage page.
    useEffect(() => {
        if (!metronome) {
            audioEngine.stopMetronome();
        }
        return () => audioEngine.stopMetronome();
    }, [metronome]);

    // Cancel in-flight preview timeout on unmount.
    useEffect(() => {
        return () => {
            if (previewTimeoutRef.current) {
                clearTimeout(previewTimeoutRef.current);
            }
        };
    }, []);

    // Concat phrases into one playable phrase so the dock's play button
    // drives the whole partition.
    const combinedPhrase = useMemo(() => {
        if (!song || !song.phrases || song.phrases.length === 0) return null;
        const melody = [];
        const chords = [];
        let beatOffset = 0;
        const bpm = quarterNotesPerMeasure(song.timeSignature);
        song.phrases.forEach((phrase) => {
            phrase.tracks.melody.forEach((n) => {
                melody.push({ ...n, startTime: n.startTime + beatOffset });
            });
            phrase.tracks.chords.forEach((n) => {
                chords.push({ ...n, startTime: n.startTime + beatOffset });
            });
            beatOffset += phrase.length * bpm;
        });
        return {
            tracks: { melody, chords },
            length: song.phrases.reduce((s, p) => s + p.length, 0),
        };
    }, [song]);

    // Phrase ranges (1-indexed measure bounds) — used by the loop editor's
    // quick-pick dropdown.
    const phraseMeasureRanges = useMemo(() => {
        if (!song || !song.phrases) return [];
        let startMeasure = 1;
        return song.phrases.map((phrase, index) => {
            const endMeasure = startMeasure + phrase.length - 1;
            const range = {
                name: phrase.name || `Phrase ${index + 1}`,
                startMeasure,
                endMeasure,
            };
            startMeasure = endMeasure + 1;
            return range;
        });
    }, [song]);

    // Follow the audio clock during both full playback and single-measure
    // previews. getMusicSeconds() is negative during the metronome preroll.
    const measuresLen = measures.length;
    useEffect(() => {
        if (!playing && !previewPlaying) return;
        const tempo = Math.max(20, Math.round((song?.tempo || 120) * (speed / 100)));
        let raf;
        const tick = () => {
            const seconds = previewPlaying
                ? audioEngine.getTransportSeconds()
                : audioEngine.getMusicSeconds();
            const elapsed = Math.max(0, seconds) * tempo / 60 / beatsPerMeasure;
            const passed = previewPlaying ? 0 : Math.floor(elapsed);
            if (!previewPlaying) {
                setCurrentMeasure(Math.max(1, Math.min(measuresLen, originMeasureRef.current + passed)));
            }
            const head = playheadRef.current;
            if (head) {
                head.style.transform = `translateX(${xAtFraction(JSON.parse(head.dataset.points), elapsed - passed)}px)`;
            }
            raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [playing, previewPlaying, song?.tempo, speed, measuresLen, beatsPerMeasure]);

    // Refs let the loop callback see the latest state without re-creating
    // handlePlayPause on every state change.
    const loopRef = useRef(loop);
    const loopRangeRef = useRef(loopRange);
    useEffect(() => { loopRef.current = loop; }, [loop]);
    useEffect(() => { loopRangeRef.current = loopRange; }, [loopRange]);

    // Tap a measure → position the playhead at it AND play that single
    // measure as a preview. Subsequent Play picks up from currentMeasure.
    const handleMeasureClick = useCallback(async (measureNumber) => {
        const idx = measureNumber - 1;
        if (idx < 0 || idx >= measures.length) return;
        await audioEngine.initialize();

        // Stop any active full playback or prior preview.
        if (playing) {
            audioEngine.stop();
            audioEngine.stopMetronome();
            setPlaying(false);
        }
        if (previewTimeoutRef.current) {
            clearTimeout(previewTimeoutRef.current);
            previewTimeoutRef.current = null;
        }
        setPreviewPlaying(false);

        setCurrentMeasure(measureNumber);
        const tempo = Math.max(20, Math.round((song?.tempo || 120) * (speed / 100)));
        // Play the performed notes, not the rounded values shown on the staff.
        const from = idx * beatsPerMeasure;
        const slice = (track) => notesInPlaybackRange(track, from, from + beatsPerMeasure);
        let notes = [];
        if (handMode !== 'left') notes = notes.concat(slice(combinedPhrase.tracks.melody));
        if (handMode !== 'right') notes = notes.concat(slice(combinedPhrase.tracks.chords));
        if (notes.length === 0) return;

        // Keep a leading rest so sound and playhead stay together.
        audioEngine.playNotes(notes, tempo, 0);

        // Compute measure duration so we can auto-clear the preview state.
        const measureDurationSec = 60 / tempo * beatsPerMeasure;

        // Activate the tracking loop for the duration of the preview.
        setPreviewPlaying(true);
        previewTimeoutRef.current = setTimeout(() => {
            setPreviewPlaying(false);
            previewTimeoutRef.current = null;
        }, measureDurationSec * 1000 + 100); // small buffer
    }, [measures, combinedPhrase, beatsPerMeasure, playing, song, speed, handMode]);

    // Restart: stop any active playback and seek back to measure 1.
    const handleRestart = useCallback(() => {
        if (playing) {
            audioEngine.stop();
            audioEngine.stopMetronome();
            setPlaying(false);
        }
        setCurrentMeasure(1);
    }, [playing]);

    const handlePlayPause = useCallback(async () => {
        await audioEngine.initialize();
        if (playing) {
            audioEngine.stop();
            audioEngine.stopMetronome();
            setPlaying(false);
            return;
        }
        if (!combinedPhrase) return;
        clearTimeout(previewTimeoutRef.current);
        previewTimeoutRef.current = null;
        setPreviewPlaying(false);

        const beatsPerMeasure = quarterNotesPerMeasure(song?.timeSignature);
        const tempo = Math.max(20, Math.round((song?.tempo || 120) * (speed / 100)));
        let filteredAll = combinedPhrase;
        if (handMode === 'right') {
            filteredAll = { ...combinedPhrase, tracks: { melody: combinedPhrase.tracks.melody, chords: [] } };
        } else if (handMode === 'left') {
            filteredAll = { ...combinedPhrase, tracks: { melody: [], chords: combinedPhrase.tracks.chords } };
        }

        // Slice the phrase to a loop sub-range when looping is on.
        const buildPhrase = (startMeasure, endMeasure) => {
            const startUnit = (startMeasure - 1) * beatsPerMeasure;
            const endUnit = endMeasure * beatsPerMeasure;
            return {
                tracks: {
                    melody: notesInPlaybackRange(filteredAll.tracks.melody, startUnit, endUnit),
                    chords: notesInPlaybackRange(filteredAll.tracks.chords, startUnit, endUnit),
                },
                length: endMeasure - startMeasure + 1,
            };
        };

        const playRange = (startMeasure, endMeasure, withPreroll) => {
            // Natural completion disposes the old transport, including its
            // metronome. Restore it for every loop iteration.
            if (metronome) audioEngine.startMetronome(tempo, metronomeSubdivision);
            originMeasureRef.current = startMeasure;
            const phrase = buildPhrase(startMeasure, endMeasure);
            const startBeats = 0; // phrase already starts at 0 after slicing
            audioEngine.playPhrase(
                phrase,
                tempo,
                startBeats,
                true,
                () => {
                    // When the slice ends: restart from loop start if loop is
                    // still on, otherwise stop.
                    if (loopRef.current) {
                        const [a, b] = loopRangeRef.current || [1, measures.length];
                        setCurrentMeasure(a);
                        playRange(a, b, false);
                    } else {
                        setPlaying(false);
                    }
                },
                beatsPerMeasure,
                { preroll: withPreroll && metronome },
            );
        };

        const start = Math.max(1, currentMeasure);
        if (loop) {
            const [a, b] = loopRange[1] > 1 ? loopRange : [1, measures.length];
            const safeStart = start >= a && start <= b ? start : a;
            setCurrentMeasure(safeStart);
            playRange(safeStart, b, true);
        } else {
            playRange(start, measures.length, true);
        }
        setPlaying(true);
    }, [playing, combinedPhrase, song, speed, handMode, currentMeasure, metronome, metronomeSubdivision, loop, loopRange, measures]);

    const totalMeasures = measures.length;
    const tsText = song?.timeSignature
        ? `${song.timeSignature.numerator}/${song.timeSignature.denominator}`
        : '';
    const keyText = song?.key
        ? `${song.key.note} ${song.key.mode === 'minor' ? 'mineur' : 'majeur'}`
        : '—';
    const bpm = song?.tempo || 120;

    // One width observer for the whole page. A callback ref, because the paper
    // only exists once a song with notes is loaded.
    const [rowWidth, setRowWidth] = useState(0);
    const observerRef = useRef(null);
    const paperRef = useCallback((element) => {
        observerRef.current?.disconnect();
        observerRef.current = null;
        if (!element) return;
        const update = () => setRowWidth(Math.floor(element.clientWidth));
        update();
        observerRef.current = new ResizeObserver(update);
        observerRef.current.observe(element);
    }, []);

    // 1, 2 or 4 measures on every line, or 0 to let the page decide.
    const [perLine, setPerLine] = useState(() => {
        try { return Number(localStorage.getItem(PER_LINE_KEY)) || 0; } catch { return 0; }
    });
    const choosePerLine = (count) => {
        setPerLine(count);
        try { localStorage.setItem(PER_LINE_KEY, String(count)); } catch { /* ignore */ }
    };
    // Staff spaces that the busiest measure needs to stay readable.
    const measureSpaces = useMemo(() => Math.max(1, ...engraved.map(({ plan }) => readableWidth(plan))), [engraved]);
    const normalSpacing = isMobile ? 7.5 : 10;
    // A chosen number of measures shrinks the staves until they fit.
    const lineSpacing = useMemo(() => {
        if (!perLine || !rowWidth) return normalSpacing;
        const headerSpaces = computeHeaderWidth({ lineSpacing: normalSpacing, keySig: song?.key, showTimeSig: true }) / normalSpacing;
        const fitting = rowWidth / (headerSpaces + perLine * measureSpaces);
        return Math.max(MIN_LINE_SPACING, Math.min(normalSpacing, fitting));
    }, [perLine, rowWidth, normalSpacing, measureSpaces, song?.key]);
    // Space for the time signature is reserved on every system so that all
    // barlines stay aligned down the page.
    const headerWidth = useMemo(
        () => computeHeaderWidth({ lineSpacing, keySig: song?.key, showTimeSig: true }),
        [lineSpacing, song?.key]
    );
    // Fewer measures per line when the busiest one would be too cramped.
    const systemSize = useMemo(() => {
        if (perLine) return perLine;
        const needed = measureSpaces * lineSpacing;
        const sizes = isMobile ? [2, 1] : [4, 2, 1];
        return sizes.find((size) => (rowWidth - headerWidth) / size >= needed) ?? 1;
    }, [perLine, measureSpaces, lineSpacing, isMobile, rowWidth, headerWidth]);

    const systems = useMemo(
        () => splitIntoLines(engraved.length, systemSize).map(([from, to]) => buildSystem(engraved, from, to, { lineSpacing })),
        [engraved, systemSize, lineSpacing]
    );

    const [pdfState, setPdfState] = useState('idle'); // 'idle' | 'writing' | 'failed'
    const handleExportPdf = async () => {
        setPdfState('writing');
        try {
            const { buildScorePdf } = await import('../utils/scorePdf.js');
            const pdf = await buildScorePdf({ song, engraved, upperShift, lowerShift, beatsPerMeasure });
            await StorageService.saveFile(pdf, {
                filename: `${safeFileName(song.title) || 'Partition'}.pdf`,
                type: 'application/pdf', label: 'PDF', extensions: ['pdf'],
            });
            setPdfState('idle');
        } catch (error) {
            console.error('PDF export failed:', error);
            setPdfState('failed');
        }
    };

    if (!song || song.phrases?.length === 0 || measures.length === 0) {
        return (
            <EmptyState
                isMobile={isMobile}
                hasSong={!!song && song.phrases?.length > 0}
                title={song?.title}
            />
        );
    }

    return (
        <div className={styles.workspace}>
            <header className={styles.header}>
                <div className={styles.heading}>
                    <p className={styles.eyebrow}>Partition</p>
                    <h1>{song.title || 'Sans titre'}</h1>
                    <p>MESURE {currentMeasure}/{totalMeasures}{tsText ? ` · ${tsText}` : ''} · {bpm} BPM</p>
                </div>
                <span className={styles.modeMark} aria-hidden="true"><i /><i /><i /><i /><i /></span>
            </header>

            {/* Scrollable content */}
            <div className={styles.content}>
                {/* Compact toolbar — key · time signature · tempo. Sizes to
                    content (no full-width stretch) and wraps on narrow mobile. */}
                <div className={styles.toolbar}>
                    {/* Key signature */}
                    <span style={TOOLBAR_PILL}>
                        <span style={{
                            fontFamily: '"Noto Music", "Bravura", serif',
                            fontSize: 15,
                            lineHeight: 1,
                            color: 'var(--text-secondary)',
                        }}>
                            {useFlats ? '♭' : '♯'}
                        </span>
                        <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{keyText}</span>
                    </span>

                    {/* Time signature */}
                    {tsText && (
                        <span style={TOOLBAR_PILL}>
                            <span style={{
                                fontFamily: 'var(--font-mono)',
                                fontSize: 10,
                                lineHeight: 0.95,
                                display: 'inline-flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                color: 'var(--text-primary)',
                                fontWeight: 700,
                            }}>
                                <span>{tsText.split('/')[0]}</span>
                                <span>{tsText.split('/')[1]}</span>
                            </span>
                        </span>
                    )}

                    {/* Tempo */}
                    <span style={{ ...TOOLBAR_PILL, fontFamily: 'var(--font-mono)' }}>
                        <span style={{ color: 'var(--text-tertiary)' }}>♩</span>
                        <span style={{ color: 'var(--text-primary)', fontWeight: 700 }}>= {bpm}</span>
                    </span>

                    <div className={styles.perLine} role="radiogroup" aria-label="Mesures par ligne">
                        <span>Mesures par ligne</span>
                        {[0, 1, 2, 4].map((count) => (
                            <button
                                key={count}
                                type="button"
                                role="radio"
                                aria-checked={perLine === count}
                                className={perLine === count ? styles.perLineActive : undefined}
                                onClick={() => choosePerLine(count)}
                            >
                                {count || 'Auto'}
                            </button>
                        ))}
                    </div>

                    <button
                        type="button"
                        onClick={handleExportPdf}
                        disabled={pdfState === 'writing'}
                        className={styles.exportPdf}
                        title="Enregistrer la partition en PDF, prête à imprimer"
                    >
                        {pdfState === 'writing' ? 'Export…' : 'Exporter en PDF'}
                    </button>
                    {pdfState === 'failed' && <span role="alert" className={styles.exportError}>Le PDF n'a pas pu être enregistré.</span>}

                    {/* Détails toggle — shows/hides stems, flags, augmentation dots */}
                    <button
                        onClick={handleToggleDetails}
                        className={`${styles.viewToggle} ${showDetails ? styles.viewToggleActive : ''}`}
                        aria-pressed={showDetails}
                        title="Basculer entre notation classique et vue épurée"
                    >
                        {showDetails ? 'Classique' : 'Épurée'}
                    </button>
                </div>

                {/* Sheet music staves */}
                <div className={styles.paper}>
                    {song.composer && (
                        <div className={styles.composer}>~ {song.composer}</div>
                    )}

                    <div ref={paperRef}>
                        {rowWidth > 0 && systems.map((system, index) => (
                            <SheetSystem
                                key={system.items[0].number}
                                system={system}
                                first={index === 0}
                                last={index === systems.length - 1}
                                musicalWidth={Math.max(0, (rowWidth - headerWidth) / systemSize)}
                                headerWidth={headerWidth}
                                beatsPerMeasure={beatsPerMeasure}
                                upperShift={upperShift}
                                lowerShift={lowerShift}
                                keySig={song.key}
                                timeSignature={song.timeSignature}
                                handMode={handMode}
                                currentMeasure={system.items.some((item) => item.number === currentMeasure) ? currentMeasure : 0}
                                isPlaying={playing || previewPlaying}
                                playheadRef={playheadRef}
                                sheetTheme={sheetTheme}
                                showDetails={showDetails}
                                onMeasureClick={handleMeasureClick}
                            />
                        ))}
                    </div>
                </div>

                {/* Hand toggle pills */}
                <div className={styles.handToggles}>
                    <ToggleHandPill
                        hand="left"
                        label="Main G."
                        active={handMode !== 'right'}
                        onClick={() => setHandMode(handMode === 'left' ? 'both' : 'left')}
                    />
                    <ToggleHandPill
                        hand="right"
                        label="Main D."
                        active={handMode !== 'left'}
                        onClick={() => setHandMode(handMode === 'right' ? 'both' : 'right')}
                    />
                </div>
            </div>

            {/* Shared PlaybackDock — fixed to viewport bottom */}
            <div className="workspace-playback">
            <PlaybackDock
                playing={playing}
                onPlayPause={handlePlayPause}
                onRestart={handleRestart}
                speed={speed}
                onSpeed={setSpeed}
                handMode={handMode}
                onHandMode={setHandMode}
                metronome={metronome}
                onMetronome={() => setMetronome((m) => !m)}
                metronomeSubdivision={metronomeSubdivision}
                onMetronomeSubdivisionChange={setMetronomeSubdivision}
                loop={loop}
                onLoop={() => setLoop((l) => !l)}
                loopRange={loopRange[1] > 1 ? loopRange : [1, totalMeasures]}
                onLoopRange={setLoopRange}
                loopEditorOpen={loopEditorOpen}
                onToggleLoopEditor={() => setLoopEditorOpen((o) => !o)}
                totalMeasures={totalMeasures}
                phrases={phraseMeasureRanges}
                onPrev={() => setCurrentMeasure((m) => Math.max(1, m - 1))}
                onNext={() => setCurrentMeasure((m) => Math.min(totalMeasures, m + 1))}
            />
            </div>
        </div>
    );
}

// ─── Sub-components ──────────────────────────────────────────────────────────

/** True while the element is on screen or about to be scrolled into view. */
function useNearViewport(ref) {
    const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
    useEffect(() => {
        if (typeof IntersectionObserver === 'undefined') return;
        const observer = new IntersectionObserver(
            (entries) => setNear(entries.at(-1).isIntersecting),
            { rootMargin: '800px 0px' },
        );
        observer.observe(ref.current);
        return () => observer.disconnect();
    }, [ref]);
    return near;
}

const SheetSystem = React.memo(function SheetSystem({
    system, first, last, musicalWidth, headerWidth, currentMeasure, isPlaying, onMeasureClick, ...shared
}) {
    const rowRef = useRef(null);
    const near = useNearViewport(rowRef);
    const { layout, items } = system;
    const measures = useMemo(() => items.map((item, i) => {
        const header = i === 0 ? headerWidth : 0;
        const width = header + musicalWidth;
        const area = computeNoteArea({
            width, lineSpacing: layout.lineSpacing, plan: item.plan, headerWidth: header,
            clefChange: item.nextClefs.some(Boolean), beatsPerMeasure: shared.beatsPerMeasure,
        });
        return { plan: item.plan, area, width };
    }), [items, layout, headerWidth, musicalWidth, shared.beatsPerMeasure]);
    return (
        <div ref={rowRef} style={{ display: 'flex', height: layout.height, marginBottom: 14 }}>
            {/* Off-screen systems keep their height but own no canvas. */}
            {near && items.map((item, i) => (
                <SystemMeasure
                    key={item.number}
                    {...shared}
                    item={item}
                    layout={layout}
                    showClefs={i === 0}
                    showTimeSig={first && i === 0}
                    finalBar={last && i === items.length - 1}
                    headerWidth={i === 0 ? headerWidth : 0}
                    width={measures[i].width}
                    area={measures[i].area}
                    previous={measures[i - 1]}
                    next={measures[i + 1]}
                    isCurrent={item.number === currentMeasure}
                    isPlaying={isPlaying && item.number === currentMeasure}
                    onMeasureClick={onMeasureClick}
                />
            ))}
        </div>
    );
});

const EMPTY_STAFF = { chords: [], beams: [], rests: [], tuplets: [] };

const SystemMeasure = React.memo(function SystemMeasure({
    item, layout, width, area, previous, next, headerWidth, showClefs, showTimeSig, finalBar, beatsPerMeasure,
    upperShift, lowerShift, keySig, timeSignature, handMode, isCurrent, isPlaying, playheadRef,
    sheetTheme, showDetails, onMeasureClick,
}) {
    const canvasRef = useRef(null);
    const { height, lineSpacing, upperY, lowerY } = layout;

    useLayoutEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || width <= 0) return;
        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.ceil(width * dpr);
        canvas.height = Math.ceil(height * dpr);
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        // The hand filter hides notes without moving the staves.
        const plan = item.plan.map((staff, i) => (
            handMode === (i === 0 ? 'left' : 'right') ? { ...staff, ...EMPTY_STAFF } : staff
        ));
        renderMeasure(ctx, {
            width, plan, layout,
            measureNumber: item.number,
            nextClefs: item.nextClefs,
            beatsPerMeasure, keySig, timeSignature,
            showClefs, showTimeSig, headerWidth, finalBar,
            upperOctaveShift: upperShift,
            lowerOctaveShift: lowerShift,
            theme: sheetTheme,
            showStems: showDetails,
            previous, next,
        });
    }, [
        item, layout, width, previous, next, height, headerWidth, showClefs, showTimeSig, finalBar, beatsPerMeasure,
        upperShift, lowerShift, keySig, timeSignature, handMode, sheetTheme, showDetails,
    ]);

    return (
        <div
            onClick={() => onMeasureClick(item.number)}
            style={{ width, height, flex: '0 0 auto', position: 'relative', cursor: 'pointer' }}
        >
            <canvas ref={canvasRef} style={{ display: 'block', width, height }} />
            {isCurrent && (
                <div style={{
                    position: 'absolute',
                    inset: 0,
                    background: 'var(--accent-dim)',
                    boxShadow: 'inset 2px 0 0 0 var(--accent)',
                    pointerEvents: 'none',
                }} />
            )}
            {isPlaying && (
                <div
                    ref={playheadRef}
                    // Same geometry as the notes, so the playhead crosses them on time.
                    data-points={JSON.stringify(area.points)}
                    style={{
                        position: 'absolute',
                        left: -1, top: upperY, width: 2, height: lowerY + 4 * lineSpacing - upperY,
                        background: 'var(--accent)',
                        boxShadow: '0 0 0 7px var(--accent-dim)',
                        transform: `translateX(${area.start}px)`,
                        pointerEvents: 'none',
                    }}
                />
            )}
        </div>
    );
});

function ToggleHandPill({ hand, label, active, onClick }) {
    const isRight = hand === 'right';
    const color = isRight ? 'var(--hand-right)' : 'var(--hand-left)';
    const dim = isRight ? 'var(--hand-right-dim)' : 'var(--hand-left-dim)';
    const border = isRight ? 'var(--hand-right-border)' : 'var(--hand-left-border)';
    return (
        <button
            onClick={onClick}
            style={{
                flex: 1,
                padding: '8px 10px',
                borderRadius: 'var(--r-md)',
                background: active ? dim : 'var(--surface-2)',
                color: active ? color : 'var(--text-tertiary)',
                border: `1px solid ${active ? border : 'var(--border)'}`,
                fontSize: 12,
                fontWeight: 600,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                transition: 'background-color var(--t-fast), border-color var(--t-fast), color var(--t-fast)',
                cursor: 'pointer',
                minHeight: 0,
            }}
        >
            <HandIcon hand={hand} />
            {label}
        </button>
    );
}

function HandIcon({ hand }) {
    // Simple hand SVG (mirrored for left)
    return (
        <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={hand === 'left' ? { transform: 'scaleX(-1)' } : undefined}
            aria-hidden
        >
            <path d="M9 11v-7a2 2 0 1 1 4 0v7" />
            <path d="M13 11v-2a2 2 0 1 1 4 0v6" />
            <path d="M17 14v-1a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 18V5a2 2 0 1 1 4 0v6" />
        </svg>
    );
}

function EmptyState({ isMobile, hasSong, title }) {
    return (
        <div
            style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                minHeight: isMobile ? 'calc(100vh - 120px)' : '60vh',
                padding: '2rem 1.5rem',
                gap: '1rem',
                textAlign: 'center',
                color: 'var(--text-secondary)',
            }}
        >
            <div
                aria-hidden="true"
                style={{
                    width: 120,
                    height: 80,
                    border: '1.5px solid var(--border)',
                    borderRadius: 6,
                    background:
                        'linear-gradient(to bottom, transparent 0 18%, var(--border) 18% 22%, transparent 22% 38%, var(--border) 38% 42%, transparent 42% 58%, var(--border) 58% 62%, transparent 62% 78%, var(--border) 78% 82%, transparent 82%)',
                    opacity: 0.5,
                }}
            />
            <h2 style={{ margin: 0, color: 'var(--text-primary)', fontSize: '1.25rem' }}>
                Partition
            </h2>
            <p style={{ margin: 0, fontSize: '0.875rem', maxWidth: 360, lineHeight: 1.5 }}>
                {hasSong
                    ? <>Le morceau <strong>{title}</strong> n'a pas encore de notes.<br />Ajoute des phrases dans l'éditeur pour voir la partition.</>
                    : <>Apprentissage en lecture sur portée musicale.<br />Charge un morceau dans la Bibliothèque pour voir sa partition.</>
                }
            </p>
        </div>
    );
}
