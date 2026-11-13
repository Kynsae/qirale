import assert from "node:assert/strict";
import test from "node:test";
import { LINE_ART_VERTEX_SHADER } from "../dist/shaders.js";
import {
    DEFAULT_LINE_ART_OPTIONS,
    MAX_CREASE_THRESHOLD_DEGREES,
    MIN_CREASE_THRESHOLD_DEGREES,
    normalizeOptions
} from "../dist/options.js";

test("defines documented defaults and inclusive threshold bounds", () => {
    assert.equal(DEFAULT_LINE_ART_OPTIONS.creaseThresholdDegrees, 90);
    assert.equal(DEFAULT_LINE_ART_OPTIONS.lineWidth, 1.5);
    assert.equal(DEFAULT_LINE_ART_OPTIONS.visibleOpacity, 1);
    assert.equal(DEFAULT_LINE_ART_OPTIONS.occludedOpacity, 0.3);
    assert.equal(MIN_CREASE_THRESHOLD_DEGREES, 0);
    assert.equal(MAX_CREASE_THRESHOLD_DEGREES, 180);
});

test("validates option updates and preserves other settings", () => {
    const updated = normalizeOptions(DEFAULT_LINE_ART_OPTIONS, { creaseThresholdDegrees: 120 });
    assert.equal(updated.creaseThresholdDegrees, 120);
    assert.equal(updated.lineWidth, DEFAULT_LINE_ART_OPTIONS.lineWidth);
    assert.deepEqual(updated.color, DEFAULT_LINE_ART_OPTIONS.color);
});

test("rejects out-of-range thresholds, opacities, colors, and widths", () => {
    assert.throws(() => normalizeOptions(DEFAULT_LINE_ART_OPTIONS, { creaseThresholdDegrees: -1 }));
    assert.throws(() =>
        normalizeOptions(DEFAULT_LINE_ART_OPTIONS, { creaseThresholdDegrees: 181 })
    );
    assert.throws(() => normalizeOptions(DEFAULT_LINE_ART_OPTIONS, { lineWidth: 0 }));
    assert.throws(() => normalizeOptions(DEFAULT_LINE_ART_OPTIONS, { visibleOpacity: 1.1 }));
    assert.throws(() => normalizeOptions(DEFAULT_LINE_ART_OPTIONS, { occludedOpacity: -0.1 }));
    assert.throws(() => normalizeOptions(DEFAULT_LINE_ART_OPTIONS, { color: [0, 0, 2] }));
    assert.throws(() => normalizeOptions(DEFAULT_LINE_ART_OPTIONS, { color: [0, 0] }));
});

test("keeps contours independent of crease threshold in the vertex shader", () => {
    assert.match(LINE_ART_VERTEX_SHADER, /bool contour = a_isBoundary/);
    assert.match(LINE_ART_VERTEX_SHADER, /v_visible = contour \? 1\.0 : creaseVisible/);
    assert.match(LINE_ART_VERTEX_SHADER, /step\(u_creaseThresholdDegrees, a_creaseAngleDegrees\)/);
});
