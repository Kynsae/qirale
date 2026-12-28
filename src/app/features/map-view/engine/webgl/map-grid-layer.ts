import type { MapCameraView } from "./map-camera";
import { mercatorY } from "../geometry/projection";
import { createShaderProgram } from "./shader-program";
import { WebGLBindings } from "./webgl-bindings";
import type { MapShaderSources } from "../assets/map-assets.model";

const GRID_INTERVAL_LEVELS_DEGREES = [5, 10, 15, 20, 30, 45, 90];
const GRID_TARGET_SPACING_CSS_PIXELS = 280;
const GRID_SAMPLE_STEP_DEGREES = 1;
const GRID_MIN_LONGITUDE_DEGREES = -180;
const GRID_MAX_LONGITUDE_DEGREES = 180;
const GRID_MAX_LATITUDE_DEGREES = 85;
const GRID_COLOR: [number, number, number, number] = [1, 1, 1, 0.2];

/**
 * Describes the grid positions contract.
 */
interface GridPositions {
    globe: Float32Array;
    mercator: Float32Array;
    lineData: Float32Array;
}

/**
 * Draws a latitude/longitude graticule in globe and Mercator views.
 */
export class MapGridLayer {
    private globeProgram?: WebGLProgram;
    private mercatorProgram?: WebGLProgram;
    private readonly globeBuffer: WebGLBuffer;
    private readonly mercatorBuffer: WebGLBuffer;
    private readonly lineDataBuffer: WebGLBuffer;
    private vertexCount = 0;
    private gridIntervalDegrees = 0;

    /**
     * Creates a new map grid layer instance.
     */
    public constructor(
        private readonly gl: WebGL2RenderingContext,
        private readonly bindings: WebGLBindings
    ) {
        const globeBuffer = gl.createBuffer();
        const mercatorBuffer = gl.createBuffer();
        const lineDataBuffer = gl.createBuffer();
        if (!globeBuffer || !mercatorBuffer || !lineDataBuffer) {
            if (globeBuffer) gl.deleteBuffer(globeBuffer);
            if (mercatorBuffer) gl.deleteBuffer(mercatorBuffer);
            if (lineDataBuffer) gl.deleteBuffer(lineDataBuffer);
            throw new Error("Could not allocate the WebGL2 map grid.");
        }
        this.globeBuffer = globeBuffer;
        this.mercatorBuffer = mercatorBuffer;
        this.lineDataBuffer = lineDataBuffer;
    }

    /**
     * Compiles the grid shaders.
     */
    public loadShaders(shaders: MapShaderSources): void {
        const globeProgram = createShaderProgram(
            this.gl,
            shaders.gridGlobeVertex,
            shaders.gridGlobeFragment
        );
        try {
            this.mercatorProgram = createShaderProgram(
                this.gl,
                shaders.gridMercatorVertex,
                shaders.gridMercatorFragment
            );
            this.globeProgram = globeProgram;
        } catch (error) {
            this.gl.deleteProgram(globeProgram);
            throw error;
        }
    }

    /**
     * Draws the current layer.
     */
    public draw(view: MapCameraView): void {
        if (!this.globeProgram || !this.mercatorProgram) return;
        const gridIntervalDegrees = selectGridInterval(view);
        if (gridIntervalDegrees !== this.gridIntervalDegrees) {
            this.updateGridPositions(gridIntervalDegrees);
        }

        this.gl.enable(this.gl.BLEND);
        this.gl.blendFunc(this.gl.SRC_ALPHA, this.gl.ONE_MINUS_SRC_ALPHA);
        this.gl.lineWidth(1.5 * view.pixelRatio);
        if (view.mode === "globe") this.drawGlobe(view);
        else this.drawMercator(view);
        this.gl.disable(this.gl.BLEND);
    }

    /**
     * Releases resources held by this object.
     */
    public destroy(): void {
        this.gl.deleteBuffer(this.globeBuffer);
        this.gl.deleteBuffer(this.mercatorBuffer);
        this.gl.deleteBuffer(this.lineDataBuffer);
        if (this.globeProgram) this.gl.deleteProgram(this.globeProgram);
        if (this.mercatorProgram) this.gl.deleteProgram(this.mercatorProgram);
    }

    /**
     * Updates grid positions.
     */
    private updateGridPositions(intervalDegrees: number): void {
        const positions = createGridPositions(intervalDegrees);
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.globeBuffer);
        this.gl.bufferData(this.gl.ARRAY_BUFFER, positions.globe, this.gl.DYNAMIC_DRAW);
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.mercatorBuffer);
        this.gl.bufferData(this.gl.ARRAY_BUFFER, positions.mercator, this.gl.DYNAMIC_DRAW);
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.lineDataBuffer);
        this.gl.bufferData(this.gl.ARRAY_BUFFER, positions.lineData, this.gl.DYNAMIC_DRAW);
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, null);
        this.vertexCount = positions.globe.length / 3;
        this.gridIntervalDegrees = intervalDegrees;
    }

    /**
     * Draws globe.
     */
    private drawGlobe(view: MapCameraView): void {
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
        this.bindings.setUniform4f(program, "u_color", GRID_COLOR);
        this.bindings.setUniform1f(program, "u_dashPeriod", this.gridIntervalDegrees / 16);
        this.bindings.bindMesh(program, this.globeBuffer, "a_spherePosition", 3);
        this.bindings.bindMesh(program, this.lineDataBuffer, "a_lineData", 2);
        this.gl.drawArrays(this.gl.LINES, 0, this.vertexCount);
    }

    /**
     * Draws mercator.
     */
    private drawMercator(view: MapCameraView): void {
        const program = this.mercatorProgram;
        if (!program) return;
        this.gl.useProgram(program);
        this.bindings.setUniform2f(program, "u_center", view.centerLongitude, view.centerLatitude);
        this.bindings.setUniform2f(program, "u_mapScale", view.mapScaleX, view.mapScaleY);
        this.bindings.setUniform2f(
            program,
            "u_centerOffset",
            view.centerOffsetClipX,
            view.centerOffsetClipY
        );
        this.bindings.setUniform1f(program, "u_centerMercatorY", view.centerMercatorY);
        this.bindings.setUniform4f(program, "u_color", GRID_COLOR);
        this.bindings.setUniform1f(program, "u_dashPeriod", this.gridIntervalDegrees / 4);
        this.bindings.bindMesh(program, this.mercatorBuffer, "a_mapPosition", 2);
        this.bindings.bindMesh(program, this.lineDataBuffer, "a_lineData", 2);
        for (const offset of view.wrapOffsets) {
            this.bindings.setUniform1f(program, "u_wrapOffset", offset);
            this.gl.drawArrays(this.gl.LINES, 0, this.vertexCount);
        }
    }
}

/**
 * Creates grid positions.
 */
function createGridPositions(intervalDegrees: number): GridPositions {
    const globe: number[] = [];
    const mercator: number[] = [];
    const lineData: number[] = [];

    for (
        let longitude = GRID_MIN_LONGITUDE_DEGREES;
        longitude < GRID_MAX_LONGITUDE_DEGREES;
        longitude += intervalDegrees
    ) {
        const isSolid = longitude === 0 ? 1 : 0;
        for (
            let latitude = -GRID_MAX_LATITUDE_DEGREES;
            latitude < GRID_MAX_LATITUDE_DEGREES;
            latitude += GRID_SAMPLE_STEP_DEGREES
        ) {
            appendSegment(
                globe,
                mercator,
                lineData,
                longitude,
                latitude,
                longitude,
                latitude + GRID_SAMPLE_STEP_DEGREES,
                latitude,
                latitude + GRID_SAMPLE_STEP_DEGREES,
                isSolid
            );
        }
    }

    const firstParallel = Math.ceil(-GRID_MAX_LATITUDE_DEGREES / intervalDegrees) * intervalDegrees;
    for (
        let latitude = firstParallel;
        latitude <= GRID_MAX_LATITUDE_DEGREES;
        latitude += intervalDegrees
    ) {
        const isSolid = latitude === 0 ? 1 : 0;
        for (
            let longitude = GRID_MIN_LONGITUDE_DEGREES;
            longitude < GRID_MAX_LONGITUDE_DEGREES;
            longitude += GRID_SAMPLE_STEP_DEGREES
        ) {
            appendSegment(
                globe,
                mercator,
                lineData,
                longitude,
                latitude,
                longitude + GRID_SAMPLE_STEP_DEGREES,
                latitude,
                longitude,
                longitude + GRID_SAMPLE_STEP_DEGREES,
                isSolid
            );
        }
    }

    return {
        globe: new Float32Array(globe),
        mercator: new Float32Array(mercator),
        lineData: new Float32Array(lineData)
    };
}

/**
 * Selects grid interval.
 */
function selectGridInterval(view: MapCameraView): number {
    const projectionScalePixels =
        view.mode === "globe" ? view.globeRadiusPixels : view.mapScalePixels;
    const pixelsPerDegree = (projectionScalePixels * Math.PI) / 180;
    const targetSpacingPixels = GRID_TARGET_SPACING_CSS_PIXELS * view.pixelRatio;
    const desiredInterval = targetSpacingPixels / Math.max(pixelsPerDegree, 0.001);

    return GRID_INTERVAL_LEVELS_DEGREES.reduce((closest, candidate) =>
        Math.abs(Math.log(candidate / desiredInterval)) <
        Math.abs(Math.log(closest / desiredInterval))
            ? candidate
            : closest
    );
}

/**
 * Adds a segment to the output buffer.
 */
function appendSegment(
    globe: number[],
    mercator: number[],
    lineData: number[],
    firstLongitude: number,
    firstLatitude: number,
    secondLongitude: number,
    secondLatitude: number,
    firstDashPosition: number,
    secondDashPosition: number,
    isSolid: number
): void {
    appendPoint(
        globe,
        mercator,
        lineData,
        firstLongitude,
        firstLatitude,
        firstDashPosition,
        isSolid
    );
    appendPoint(
        globe,
        mercator,
        lineData,
        secondLongitude,
        secondLatitude,
        secondDashPosition,
        isSolid
    );
}

/**
 * Adds a point to the output buffer.
 */
function appendPoint(
    globe: number[],
    mercator: number[],
    lineData: number[],
    longitudeDegrees: number,
    latitudeDegrees: number,
    dashPosition: number,
    isSolid: number
): void {
    const longitude = (longitudeDegrees * Math.PI) / 180;
    const latitude = (latitudeDegrees * Math.PI) / 180;
    const cosLatitude = Math.cos(latitude);
    globe.push(
        cosLatitude * Math.sin(longitude),
        Math.sin(latitude),
        cosLatitude * Math.cos(longitude)
    );
    const mercatorYPosition = mercatorY(latitudeDegrees);
    mercator.push(longitude, mercatorYPosition);
    lineData.push(dashPosition, isSolid);
}
