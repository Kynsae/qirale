import type { MapCameraView } from "./map-camera";
import { createShaderProgram } from "./shader-program";
import { WebGLBindings } from "./webgl-bindings";
import type { MapShaderSources } from "../assets/map-assets.model";

type CoverageColor = [number, number, number, number];

const COVERAGE_COLOR: CoverageColor = [0.25, 0.72, 1, 0.2];
const COVERAGE_STROKE_OPACITY = 0.3;
const COVERAGE_STROKE_WIDTH_CSS_PIXELS = 1.5;
const COVERAGE_TRANSITION_DURATION_MS = 220;
const COVERAGE_MIN_SCALE = 0.8;
const EARTH_MEAN_RADIUS_KM = 6371.0088;

const COVERAGE_VERTEX_SHADER = `#version 300 es
precision highp float;

in vec2 a_position;

void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}`;

/**
 * Describes the satellite coverage position contract.
 */
export interface SatelliteCoveragePosition {
    globePosition: { x: number; y: number; z: number };
    longitudeRadians: number;
    latitudeRadians: number;
}

/**
 * Draws only Earth surface pixels inside the selected satellite's line-of-sight footprint.
 */
export class SatelliteCoverageLayer {
    private globeProgram?: WebGLProgram;
    private mercatorProgram?: WebGLProgram;
    private opacity = 0;
    private transitionStartOpacity = 0;
    private targetOpacity = 0;
    private transitionStartTime: number | null = null;

    /**
     * Checks whether the coverage layer is visible.
     */
    public get isVisible(): boolean {
        return this.opacity > 0;
    }

    /**
     * Creates a new satellite coverage layer instance.
     */
    public constructor(
        private readonly gl: WebGL2RenderingContext,
        private readonly bindings: WebGLBindings,
        private readonly screenQuadBuffer: WebGLBuffer
    ) {}

    /**
     * Compiles the coverage shaders.
     */
    public loadShaders(shaders: MapShaderSources): void {
        const globeProgram = createShaderProgram(
            this.gl,
            COVERAGE_VERTEX_SHADER,
            shaders.coverageGlobeFragment
        );
        try {
            const mercatorProgram = createShaderProgram(
                this.gl,
                COVERAGE_VERTEX_SHADER,
                shaders.coverageMercatorFragment
            );
            this.globeProgram = globeProgram;
            this.mercatorProgram = mercatorProgram;
        } catch (error) {
            this.gl.deleteProgram(globeProgram);
            throw error;
        }
    }

    /**
     * Shows or hides the layer according to the supplied state.
     * @param time - Time used by this operation.
     */
    public setEnabled(enabled: boolean, time: number): void {
        const targetOpacity = enabled ? 1 : 0;
        if (this.targetOpacity === targetOpacity) return;

        this.transitionStartOpacity = this.getOpacityAt(time);
        this.opacity = this.transitionStartOpacity;
        this.targetOpacity = targetOpacity;
        this.transitionStartTime = time;
    }

    /**
     * Reveals coverage for a newly selected satellite.
     * @param time - Time used by this operation.
     */
    public reveal(time: number): void {
        if (this.targetOpacity === 0) return;

        this.transitionStartOpacity = 0;
        this.opacity = 0;
        this.targetOpacity = 1;
        this.transitionStartTime = time;
    }

    /**
     * Advances transition.
     * @param time - Time used by this operation.
     */
    public advanceTransition(time: number): boolean {
        if (this.transitionStartTime === null) return false;

        const progress = Math.min(
            1,
            Math.max(0, (time - this.transitionStartTime) / COVERAGE_TRANSITION_DURATION_MS)
        );
        const easedProgress = progress * progress * (3 - 2 * progress);
        this.opacity =
            this.transitionStartOpacity +
            (this.targetOpacity - this.transitionStartOpacity) * easedProgress;

        if (progress >= 1) {
            this.opacity = this.targetOpacity;
            this.transitionStartTime = null;
            return false;
        }

        return true;
    }

    /**
     * Draws the current layer.
     */
    public draw(view: MapCameraView, position: SatelliteCoveragePosition | null): void {
        if (!position || !this.isVisible) return;

        const radius = Math.hypot(
            position.globePosition.x,
            position.globePosition.y,
            position.globePosition.z
        );
        if (!Number.isFinite(radius) || radius <= 1.000001) return;

        const coverageAngle = Math.acos(1 / radius);
        const scale = COVERAGE_MIN_SCALE + (1 - COVERAGE_MIN_SCALE) * this.opacity;
        const coverageCosine = Math.cos(coverageAngle * scale);
        const innerCoverageCosine = Math.cos(Math.acos(coverageCosine) * 0.1);
        this.drawCircle(view, position, coverageCosine, innerCoverageCosine, this.opacity);
    }

    /** Draws a fixed-radius Earth surface circle with the coverage layer's appearance. */
    public drawFixedRadius(
        view: MapCameraView,
        position: SatelliteCoveragePosition | null,
        radiusKm: number,
        color: CoverageColor = COVERAGE_COLOR,
        strokeOpacity = COVERAGE_STROKE_OPACITY
    ): void {
        if (!position || !Number.isFinite(radiusKm) || radiusKm <= 0) return;

        const angle = Math.min(Math.PI, radiusKm / EARTH_MEAN_RADIUS_KM);
        const coverageCosine = Math.cos(angle);
        this.drawCircle(view, position, coverageCosine, coverageCosine, 1, color, strokeOpacity);
    }

    /** Draws only the outline of a fixed-radius Earth surface circle. */
    public drawFixedRadiusOutline(
        view: MapCameraView,
        position: SatelliteCoveragePosition | null,
        radiusKm: number,
        color: CoverageColor,
        strokeOpacity = COVERAGE_STROKE_OPACITY
    ): void {
        if (!position || !Number.isFinite(radiusKm) || radiusKm <= 0) return;

        const angle = Math.min(Math.PI, radiusKm / EARTH_MEAN_RADIUS_KM);
        const coverageCosine = Math.cos(angle);
        this.drawCircle(
            view,
            position,
            coverageCosine,
            coverageCosine,
            1,
            [color[0], color[1], color[2], 0],
            strokeOpacity
        );
    }

    /** Draws a rounded hull joining two endpoint circles with tangent sides. */
    public drawVariableRadiusCorridor(
        view: MapCameraView,
        start: SatelliteCoveragePosition | null,
        end: SatelliteCoveragePosition | null,
        startRadiusKm: number,
        endRadiusKm: number,
        color: CoverageColor = COVERAGE_COLOR,
        strokeOpacity = COVERAGE_STROKE_OPACITY
    ): void {
        if (
            !start ||
            !end ||
            !Number.isFinite(startRadiusKm) ||
            startRadiusKm <= 0 ||
            !Number.isFinite(endRadiusKm) ||
            endRadiusKm <= 0
        ) {
            return;
        }

        const startCosine = Math.cos(Math.min(Math.PI, startRadiusKm / EARTH_MEAN_RADIUS_KM));
        const endCosine = Math.cos(Math.min(Math.PI, endRadiusKm / EARTH_MEAN_RADIUS_KM));
        this.drawSegment(
            view,
            start,
            end,
            startCosine,
            endCosine,
            startCosine,
            endCosine,
            1,
            color,
            strokeOpacity
        );
    }

    /** Draws only the outer boundary of a rounded hull joining two endpoint circles. */
    public drawVariableRadiusCorridorOutline(
        view: MapCameraView,
        start: SatelliteCoveragePosition | null,
        end: SatelliteCoveragePosition | null,
        startRadiusKm: number,
        endRadiusKm: number,
        color: CoverageColor,
        strokeOpacity = COVERAGE_STROKE_OPACITY
    ): void {
        if (
            !start ||
            !end ||
            !Number.isFinite(startRadiusKm) ||
            startRadiusKm <= 0 ||
            !Number.isFinite(endRadiusKm) ||
            endRadiusKm <= 0
        ) {
            return;
        }

        const startCosine = Math.cos(Math.min(Math.PI, startRadiusKm / EARTH_MEAN_RADIUS_KM));
        const endCosine = Math.cos(Math.min(Math.PI, endRadiusKm / EARTH_MEAN_RADIUS_KM));
        this.drawSegment(
            view,
            start,
            end,
            startCosine,
            endCosine,
            startCosine,
            endCosine,
            1,
            [color[0], color[1], color[2], 0],
            strokeOpacity
        );
    }

    private drawCircle(
        view: MapCameraView,
        position: SatelliteCoveragePosition,
        coverageCosine: number,
        innerCoverageCosine: number,
        opacity: number,
        color: CoverageColor = COVERAGE_COLOR,
        strokeOpacity = COVERAGE_STROKE_OPACITY
    ): void {
        this.drawSegment(
            view,
            position,
            position,
            coverageCosine,
            coverageCosine,
            innerCoverageCosine,
            innerCoverageCosine,
            opacity,
            color,
            strokeOpacity
        );
    }

    private drawSegment(
        view: MapCameraView,
        start: SatelliteCoveragePosition,
        end: SatelliteCoveragePosition,
        startCoverageCosine: number,
        endCoverageCosine: number,
        startInnerCoverageCosine: number,
        endInnerCoverageCosine: number,
        opacity: number,
        color: CoverageColor,
        strokeOpacity: number
    ): void {
        if (view.mode === "globe" ? !this.globeProgram : !this.mercatorProgram) return;
        this.gl.enable(this.gl.BLEND);
        this.gl.blendFunc(this.gl.SRC_ALPHA, this.gl.ONE_MINUS_SRC_ALPHA);
        const startRadiusKm = chordRadiusKmFromCoverageCosine(startCoverageCosine);
        const endRadiusKm = chordRadiusKmFromCoverageCosine(endCoverageCosine);
        const startInnerRadiusKm = chordRadiusKmFromCoverageCosine(startInnerCoverageCosine);
        const endInnerRadiusKm = chordRadiusKmFromCoverageCosine(endInnerCoverageCosine);
        if (view.mode === "globe") {
            const radius = Math.hypot(
                start.globePosition.x,
                start.globePosition.y,
                start.globePosition.z
            );
            const endRadius = Math.hypot(
                end.globePosition.x,
                end.globePosition.y,
                end.globePosition.z
            );
            if (
                !Number.isFinite(radius) ||
                radius <= 0 ||
                !Number.isFinite(endRadius) ||
                endRadius <= 0
            ) {
                this.gl.disable(this.gl.BLEND);
                return;
            }
            this.drawGlobe(
                view,
                start,
                end,
                startRadiusKm,
                endRadiusKm,
                startInnerRadiusKm,
                endInnerRadiusKm,
                radius,
                endRadius,
                opacity,
                color,
                strokeOpacity
            );
        } else {
            this.drawMercator(
                view,
                start,
                end,
                startRadiusKm,
                endRadiusKm,
                startInnerRadiusKm,
                endInnerRadiusKm,
                opacity,
                color,
                strokeOpacity
            );
        }
        this.gl.disable(this.gl.BLEND);
    }

    /**
     * Returns opacity at.
     */
    private getOpacityAt(time: number): number {
        if (this.transitionStartTime === null) return this.opacity;

        const progress = Math.min(
            1,
            Math.max(0, (time - this.transitionStartTime) / COVERAGE_TRANSITION_DURATION_MS)
        );
        const easedProgress = progress * progress * (3 - 2 * progress);
        return (
            this.transitionStartOpacity +
            (this.targetOpacity - this.transitionStartOpacity) * easedProgress
        );
    }

    /**
     * Releases resources held by this object.
     */
    public destroy(): void {
        if (this.globeProgram) this.gl.deleteProgram(this.globeProgram);
        if (this.mercatorProgram) this.gl.deleteProgram(this.mercatorProgram);
    }

    /**
     * Draws globe.
     */
    private drawGlobe(
        view: MapCameraView,
        start: SatelliteCoveragePosition,
        end: SatelliteCoveragePosition,
        startRadiusKm: number,
        endRadiusKm: number,
        startInnerRadiusKm: number,
        endInnerRadiusKm: number,
        startRadius: number,
        endRadius: number,
        opacity: number,
        color: CoverageColor,
        strokeOpacity: number
    ): void {
        const program = this.globeProgram;
        if (!program) return;
        this.gl.useProgram(program);
        this.bindings.setUniformMatrix3fv(program, "u_rotation", view.rotation);
        this.bindings.setUniform2f(program, "u_globeScale", view.globeScaleX, view.globeScaleY);
        this.bindings.setUniform2f(
            program,
            "u_centerOffset",
            view.centerOffsetClipX,
            view.centerOffsetClipY
        );
        this.bindings.setUniform2f(program, "u_viewportSize", view.width, view.height);
        this.bindings.setUniform3f(
            program,
            "u_centerDirection",
            start.globePosition.x / startRadius,
            start.globePosition.y / startRadius,
            start.globePosition.z / startRadius
        );
        this.bindings.setUniform3f(
            program,
            "u_segmentEndDirection",
            end.globePosition.x / endRadius,
            end.globePosition.y / endRadius,
            end.globePosition.z / endRadius
        );
        this.bindings.setUniform1f(program, "u_startRadiusKm", startRadiusKm);
        this.bindings.setUniform1f(program, "u_endRadiusKm", endRadiusKm);
        this.bindings.setUniform1f(program, "u_startInnerRadiusKm", startInnerRadiusKm);
        this.bindings.setUniform1f(program, "u_endInnerRadiusKm", endInnerRadiusKm);
        this.bindings.setUniform4f(program, "u_color", color);
        this.bindings.setUniform1f(program, "u_strokeOpacity", strokeOpacity);
        this.bindings.setUniform1f(program, "u_transitionOpacity", opacity);
        this.bindings.setUniform1f(
            program,
            "u_strokeWidthPixels",
            COVERAGE_STROKE_WIDTH_CSS_PIXELS * view.pixelRatio
        );
        this.bindings.bindMesh(program, this.screenQuadBuffer, "a_position", 2);
        this.gl.drawArrays(this.gl.TRIANGLES, 0, 6);
    }

    /**
     * Draws mercator.
     */
    private drawMercator(
        view: MapCameraView,
        start: SatelliteCoveragePosition,
        end: SatelliteCoveragePosition,
        startRadiusKm: number,
        endRadiusKm: number,
        startInnerRadiusKm: number,
        endInnerRadiusKm: number,
        opacity: number,
        color: CoverageColor,
        strokeOpacity: number
    ): void {
        const program = this.mercatorProgram;
        if (!program) return;
        this.gl.useProgram(program);
        this.bindings.setUniform2f(program, "u_mapScale", view.mapScaleX, view.mapScaleY);
        this.bindings.setUniform2f(
            program,
            "u_centerOffset",
            view.centerOffsetClipX,
            view.centerOffsetClipY
        );
        this.bindings.setUniform2f(program, "u_center", view.centerLongitude, 0);
        this.bindings.setUniform1f(program, "u_centerMercatorY", view.centerMercatorY);
        this.bindings.setUniform2f(program, "u_viewportSize", view.width, view.height);
        this.bindings.setUniform3f(
            program,
            "u_centerDirection",
            Math.cos(start.latitudeRadians) * Math.sin(start.longitudeRadians),
            Math.sin(start.latitudeRadians),
            Math.cos(start.latitudeRadians) * Math.cos(start.longitudeRadians)
        );
        this.bindings.setUniform3f(
            program,
            "u_segmentEndDirection",
            Math.cos(end.latitudeRadians) * Math.sin(end.longitudeRadians),
            Math.sin(end.latitudeRadians),
            Math.cos(end.latitudeRadians) * Math.cos(end.longitudeRadians)
        );
        this.bindings.setUniform1f(program, "u_startRadiusKm", startRadiusKm);
        this.bindings.setUniform1f(program, "u_endRadiusKm", endRadiusKm);
        this.bindings.setUniform1f(program, "u_startInnerRadiusKm", startInnerRadiusKm);
        this.bindings.setUniform1f(program, "u_endInnerRadiusKm", endInnerRadiusKm);
        this.bindings.setUniform4f(program, "u_color", color);
        this.bindings.setUniform1f(program, "u_strokeOpacity", strokeOpacity);
        this.bindings.setUniform1f(program, "u_transitionOpacity", opacity);
        this.bindings.setUniform1f(
            program,
            "u_strokeWidthPixels",
            COVERAGE_STROKE_WIDTH_CSS_PIXELS * view.pixelRatio
        );
        this.bindings.bindMesh(program, this.screenQuadBuffer, "a_position", 2);
        this.gl.drawArrays(this.gl.TRIANGLES, 0, 6);
    }
}

function chordRadiusKmFromCoverageCosine(coverageCosine: number): number {
    // Convert a geodesic cap radius to its equivalent chord radius in Earth-centered space.
    const coverageAngle = Math.acos(Math.min(1, Math.max(-1, coverageCosine)));
    return 2 * EARTH_MEAN_RADIUS_KM * Math.sin(coverageAngle * 0.5);
}
