import type { LineArtOptions, LineArtOptionsUpdate } from "./types.js";

export const MIN_CREASE_THRESHOLD_DEGREES = 0;
export const MAX_CREASE_THRESHOLD_DEGREES = 180;

export const DEFAULT_LINE_ART_OPTIONS: Readonly<LineArtOptions> = Object.freeze({
    creaseThresholdDegrees: 90,
    color: Object.freeze([0.52, 0.52, 0.52]) as readonly [number, number, number],
    lineWidth: 1.5,
    visibleOpacity: 1,
    occludedOpacity: 0.3
});

export function normalizeOptions(
    current: Readonly<LineArtOptions>,
    update: LineArtOptionsUpdate
): LineArtOptions {
    const color = update.color ?? current.color;
    const options: LineArtOptions = {
        creaseThresholdDegrees: update.creaseThresholdDegrees ?? current.creaseThresholdDegrees,
        color: [color[0], color[1], color[2]],
        lineWidth: update.lineWidth ?? current.lineWidth,
        visibleOpacity: update.visibleOpacity ?? current.visibleOpacity,
        occludedOpacity: update.occludedOpacity ?? current.occludedOpacity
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
    if (!Array.isArray(options.color) || options.color.length !== 3) {
        throw new TypeError("color must contain exactly three normalized RGB components.");
    }
    for (const component of options.color) {
        if (!Number.isFinite(component) || component < 0 || component > 1) {
            throw new RangeError("Color components must be between 0 and 1.");
        }
    }
    return options;
}

function validateOpacity(name: string, value: number): void {
    if (!Number.isFinite(value) || value < 0 || value > 1) {
        throw new RangeError(`${name} must be between 0 and 1.`);
    }
}
