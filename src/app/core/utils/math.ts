/**
 * Clamps a value between its minimum and maximum bounds.
 * @param value - Value to use for this operation.
 */
export function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}
