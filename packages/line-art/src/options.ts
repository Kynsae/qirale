import type { LineArtOptions, LineArtOptionsUpdate } from "./types.js";

/**
 * Minimum crease threshold degrees value.
 */
export const MIN_CREASE_THRESHOLD_DEGREES = 0;
/**
 * Maximum crease threshold degrees value.
 */
export const MAX_CREASE_THRESHOLD_DEGREES = 180;

/**
 * Default line art options value.
 */
export const DEFAULT_LINE_ART_OPTIONS: Readonly<LineArtOptions> = Object.freeze({
    creaseThresholdDegrees: 180,
    color: Object.freeze([0.5, 0.5, 0.5]) as readonly [number, number, number],
    lineWidth: 0.9,
    visibleOpacity: 0.9,
    occludedOpacity: 0.3
});

/**
 * Normalizes options.
 */
export function normalizeOptions(
    current: Readonly<LineArtOptions>,
    update: LineArtOptionsUpdate
): LineArtOptions {
    if (!update || typeof update !== "object") {
        throw new TypeError("Options update must be an object.");
    }
    const color = update.color === undefined ? current.color : update.color;
    if (!Array.isArray(color) || color.length !== 3) {
        throw new TypeError("color must contain exactly three normalized RGB components.");
    }
    const options: LineArtOptions = {
        creaseThresholdDegrees:
            update.creaseThresholdDegrees === undefined
                ? current.creaseThresholdDegrees
                : update.creaseThresholdDegrees,
        color: [color[0], color[1], color[2]],
        lineWidth: update.lineWidth === undefined ? current.lineWidth : update.lineWidth,
        visibleOpacity:
            update.visibleOpacity === undefined ? current.visibleOpacity : update.visibleOpacity,
        occludedOpacity:
            update.occludedOpacity === undefined ? current.occludedOpacity : update.occludedOpacity
    };
    if (
        !Number.isFinite(options.creaseThresholdDegrees) ||
        options.creaseThresholdDegrees < MIN_CREASE_THRESHOLD_DEGREES ||
        options.creaseThresholdDegrees > MAX_CREASE_THRESHOLD_DEGREES
    ) {
        throw new RangeError("creaseThresholdDegrees must be between 0 and 180.");
    }
    if (!Number.isFinite(options.lineWidth) || options.lineWidth <= 0) {
        throw new RangeError("lineWidth must be a positive finite number.");
    }
    validateOpacity("visibleOpacity", options.visibleOpacity);
    validateOpacity("occludedOpacity", options.occludedOpacity);
    for (const component of options.color) {
        if (!Number.isFinite(component) || component < 0 || component > 1) {
            throw new RangeError("Color components must be between 0 and 1.");
        }
    }
    return options;
}

/**
 * Validates opacity.
 * @param value - Value to use for this operation.
 */
function validateOpacity(name: string, value: number): void {
    if (!Number.isFinite(value) || value < 0 || value > 1) {
        throw new RangeError(`${name} must be between 0 and 1.`);
    }
}
