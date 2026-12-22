import React, { useState } from 'react';
import { getFrenchNoteName } from '../../models/song';
import styles from './HandLines.module.css';

const byMeasure = (a, b) => a.fromMeasure - b.fromMeasure;
const withLine = (separators, line) =>
    [...separators.filter(s => s.fromMeasure !== line.fromMeasure), line].sort(byMeasure);

/** Turns the placing mode on and off. */
export function HandLineButton({ active, onToggle }) {
    return (
        <button
            type="button"
            className={`${styles.button} ${active ? styles.active : ''}`}
            aria-pressed={active}
            onClick={onToggle}
        >
            Ligne MG/MD
        </button>
    );
}

/** One chip per line, to raise, lower or remove it. */
export function HandLineChips({ phrase, keySignature, onChange }) {
    const separators = [...(phrase.handSeparators || [])].sort(byMeasure);
    const lines = separators.filter(s => s.pitch !== null && s.fromMeasure < phrase.length);
    return (
        <div className={styles.panel}>
            <span className={styles.hint}>
                Clique dans la grille : la ligne part de la mesure touchée. Au-dessus, main droite ; en dessous, main gauche.
            </span>
            {lines.map(line => {
                const measure = line.fromMeasure + 1;
                const move = (step) => onChange(withLine(separators, { ...line, pitch: line.pitch + step }));
                return (
                    <span key={line.fromMeasure} className={styles.chip}>
                        Dès la mesure {measure} : MG jusqu’à {getFrenchNoteName(line.pitch, keySignature)}
                        <button type="button" aria-label={`Monter la ligne de la mesure ${measure}`} disabled={line.pitch >= 127} onClick={() => move(1)}>▲</button>
                        <button type="button" aria-label={`Descendre la ligne de la mesure ${measure}`} disabled={line.pitch <= 0} onClick={() => move(-1)}>▼</button>
                        <button type="button" aria-label={`Supprimer la ligne de la mesure ${measure}`} onClick={() => onChange(separators.filter(s => s !== line))}>✕</button>
                    </span>
                );
            })}
        </div>
    );
}

/** The lines over the grid and, while placing, the surface that takes the click. */
export function HandLines({ phrase, keys, cellHeight, measureWidth, placing, onChange }) {
    const [hover, setHover] = useState(null);
    const separators = [...(phrase.handSeparators || [])].sort(byMeasure);
    // `keys` goes from the highest pitch down; a line runs above its pitch.
    const yOf = (pitch) => Math.max(0, Math.min(keys.length, keys[0] - pitch)) * cellHeight;
    const endOf = (from) => separators.find(s => s.fromMeasure > from)?.fromMeasure ?? phrase.length;
    const lineAt = (event) => {
        const box = event.currentTarget.getBoundingClientRect();
        const row = Math.round((event.clientY - box.top) / cellHeight);
        const measure = Math.floor((event.clientX - box.left) / measureWidth);
        return {
            fromMeasure: Math.max(0, Math.min(phrase.length - 1, measure)),
            pitch: Math.max(0, keys[0] - Math.max(0, Math.min(keys.length, row))),
        };
    };
    const segment = (line, className, key) => {
        const end = Math.min(phrase.length, endOf(line.fromMeasure));
        if (line.pitch === null || end <= line.fromMeasure) return null;
        return (
            <div
                key={key}
                className={className}
                style={{
                    left: line.fromMeasure * measureWidth,
                    width: (end - line.fromMeasure) * measureWidth,
                    top: yOf(line.pitch) - 1,
                }}
            />
        );
    };
    return (
        <>
            {separators.map(line => segment(line, styles.line, line.fromMeasure))}
            {placing && (
                <div
                    className={styles.surface}
                    data-testid="hand-line-surface"
                    onPointerMove={(e) => {
                        const next = lineAt(e);
                        if (hover?.fromMeasure !== next.fromMeasure || hover?.pitch !== next.pitch) setHover(next);
                    }}
                    onPointerLeave={() => setHover(null)}
                    onClick={(e) => onChange(withLine(separators, lineAt(e)))}
                >
                    {hover && segment(hover, `${styles.line} ${styles.preview}`)}
                </div>
            )}
        </>
    );
}
