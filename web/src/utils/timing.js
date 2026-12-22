/** All stored note times and the audio clock are measured in quarter notes. */
export function quarterNotesPerMeasure(timeSignature) {
    const numerator = Number(timeSignature?.numerator ?? 4);
    const denominator = Number(timeSignature?.denominator ?? 4);
    return Number.isFinite(numerator) && numerator > 0 && Number.isFinite(denominator) && denominator > 0
        ? numerator * 4 / denominator : 4;
}

/** Length of the felt pulse in quarter notes: a dotted quarter in 6/8. */
export function pulseLength(timeSignature) {
    const numerator = Number(timeSignature?.numerator) || 4;
    const denominator = Number(timeSignature?.denominator) || 4;
    return (4 / denominator) * (denominator === 8 && numerator > 3 && numerator % 3 === 0 ? 3 : 1);
}
