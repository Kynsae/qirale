import { constants, eciToEcf, eciToGeodetic, gstime } from "satellite.js";
import {
    ORBIT_PREDICTION_DEFAULT_REVOLUTIONS,
    ORBIT_PREDICTION_MAX_REVOLUTIONS,
    ORBIT_PREDICTION_MIN_REVOLUTIONS,
    SATELLITE_ORBIT_POSITION_STRIDE,
    SATELLITE_POSITION_SAMPLE_COUNT,
    SATELLITE_POSITION_STRIDE,
    SATELLITE_POSITION_TEXTURE_TEXELS_PER_SATELLITE,
    type SatelliteOrbit,
    type SatelliteOrbitBatch,
    type SatellitePositionChunk,
    type SatellitePositionSnapshot,
    type SatellitePositionStreamEvent
} from "../orbit/satellite-position.model";
import {
    getSatellitePositionProgress,
    interpolateSatelliteOrbitPosition,
    interpolateSatellitePosition,
    type InterpolatedSatellitePosition
} from "../orbit/satellite-position-interpolation";
import { findSatellitePositionIndex } from "../orbit/satellite-position-index";
import { earthFixedToMercator, latitudeFromMercatorY, mercatorY } from "../geometry/projection";
import type { MapShaderSources } from "../assets/map-assets.model";
import type { MapCameraView } from "./map-camera";
import { clamp } from "../../../../core/utils/math";
import type { SatelliteCoveragePosition } from "./satellite-coverage-layer";
import { WebGLBindings } from "./webgl-bindings";
import { createShaderProgram } from "./shader-program";
import { SATELLITE_APPEARANCE, getSatelliteParticleAppearance } from "../satellite-appearance";
import type { SatelliteDecayPrediction } from "../../../satellite-decay/satellite-decay.model";

const SATELLITE_APPEARANCE_SMOOTHING_MS = 200;
const SATELLITE_HOVER_HIT_RADIUS_CSS_PIXELS = 15;
const SATELLITE_HOVER_RING_GAP_CSS_PIXELS = SATELLITE_APPEARANCE.hoverRing.gapCssPixels;
const SATELLITE_HOVER_RING_WIDTH_CSS_PIXELS = SATELLITE_APPEARANCE.hoverRing.widthCssPixels;
const SATELLITE_HOVER_CHECK_INTERVAL_MS = 1000 / 10;
const SATELLITE_STATE_STRIDE = 4;
const SELECTED_ORBIT_LINE_WIDTH_CSS_PIXELS = 3.5;
const SELECTED_ORBIT_REVEAL_DURATION_MS = 800;
const ALL_ORBIT_REVEAL_DURATION_MS = 600;
const ALL_ORBIT_SELECTION_TRANSITION_DURATION_MS = 250;
const SELECTED_ORBIT_HIGHLIGHT_TRAVEL_MS = 3000;
const SELECTED_ORBIT_HIGHLIGHT_SPEED_VARIATION = 0.4;
const ORBIT_SEGMENT_VERTEX_STRIDE = 13;
const ORBIT_QUAD_CORNERS: ReadonlyArray<readonly [number, number]> = [
    [0, -1],
    [0, 1],
    [1, -1],
    [1, -1],
    [0, 1],
    [1, 1]
];

/**
 * Describes the orbit mesh contract.
 */
interface OrbitMesh {
    buffer: WebGLBuffer;
    vertexArray: WebGLVertexArrayObject;
    vertexCount: number;
    bufferCapacityBytes: number;
    segmentVertices: Float32Array;
    progressStep: number;
    catalogIndex: number;
    sampleTime: number;
    durationMs: number;
    periodMs: number;
    revolutions: number;
    positions: Float32Array<ArrayBufferLike>;
    pathPositions: Float32Array<ArrayBufferLike>;
    mode: MapCameraView["mode"];
}

/** GPU buffers used to draw every active satellite orbit in one indexed draw. */
interface AllOrbitMesh {
    batch: SatelliteOrbitBatch;
    revealStartedAt: number;
    vertexArray: WebGLVertexArrayObject;
    vertexBuffer: WebGLBuffer;
    indexBuffer: WebGLBuffer;
    catalogIndexBuffer: WebGLBuffer;
    indexCount: number;
}

/**
 * Describes the hover options contract.
 */
interface HoverOptions {
    clientX?: number | null;
    clientY?: number | null;
    applyHoverState?: boolean;
    emphasizedOnly?: boolean;
    hitRadiusCssPixels?: number;
}

/**
 * Owns satellite and selected-orbit GPU resources, drawing, and picking.
 */
export class SatelliteLayer {
    /**
     * GPU RESOURCES
     */
    private satelliteProgram?: WebGLProgram;
    private orbitProgram?: WebGLProgram;
    private allOrbitsProgram?: WebGLProgram;
    private readonly satelliteVertexArray: WebGLVertexArrayObject;
    private readonly satelliteDrawOrderBuffer: WebGLBuffer;
    private readonly satelliteSamplesTextures: [WebGLTexture, WebGLTexture];
    private readonly satelliteStateBuffer: WebGLBuffer;
    private readonly satelliteOpacityBuffer: WebGLBuffer;
    private readonly satelliteTimingBuffer: WebGLBuffer;
    private readonly satelliteColorBuffer: WebGLBuffer;
    private readonly satelliteColorTexture: WebGLTexture;
    private readonly satelliteSamplesPerTextureRow: number;
    private readonly satelliteSamplesTextureWidth: number;
    private readonly maxTextureSize: number;

    /**
     * SATELLITE STATE
     */
    private selectedOrbit?: OrbitMesh;
    private allOrbitMeshes: AllOrbitMesh[] = [];
    private decayPrediction: SatelliteDecayPrediction | null = null;
    private readonly interpolatedOrbitPositionScratch: InterpolatedSatellitePosition = {
        globeX: 0,
        globeY: 0,
        globeZ: 0,
        longitude: 0,
        mercatorY: 0
    };
    private cachedOrbitPositionOrbit?: OrbitMesh;
    private cachedOrbitPositionTime = Number.NaN;
    private cachedOrbitPosition: InterpolatedSatellitePosition | null = null;
    private selectedOrbitRevealStartedAt = 0;
    private satelliteCount = 0;
    private satelliteStateRevision = -1;
    private satellitePositions: Float32Array<ArrayBufferLike> = new Float32Array(0);
    private satelliteState = new Float32Array(0);
    private satelliteOpacities = new Float32Array(0);
    private satelliteTargetPointSizes = new Float32Array(0);
    private activeSatelliteMask: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
    private satelliteValidPositionMask: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
    private satelliteCatalogIndices: Uint32Array<ArrayBufferLike> = new Uint32Array(0);
    private catalogColors: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
    private activeSatelliteCatalogIndices: ReadonlySet<number> | null = null;
    private hiddenSatelliteCatalogIndices: ReadonlySet<number> = new Set();
    private satelliteDrawOrderPositions = new Uint32Array(0);
    private selectedSatelliteCatalogIndex: number | null = null;
    private previousSelectedOrbitCatalogIndex: number | null = null;
    private orbitSelectionTransitionStartedAt = 0;
    private lastSatelliteAppearanceFrameTime = 0;
    private satelliteSamplesTextureHeightCapacity = [0, 0];
    private satelliteSamplesTextureUploadBuffer = new Float32Array(0);
    private activeSatelliteSamplesTextureIndex = 0;
    private satelliteStateBufferCapacityBytes = 0;
    private satelliteOpacityBufferCapacityBytes = 0;
    private satelliteTimingBufferCapacityBytes = 0;
    private appearanceAnimationActive = false;
    private appearanceAnimationIndices: number[] = [];
    private appearanceAnimationMask: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
    private satelliteSampleTime = 0;
    private satelliteSampleDurationMs = 1000;
    private satelliteSampleTimings: Float32Array<ArrayBufferLike> = new Float32Array(0);
    private colorizeEnabled = false;
    private satelliteColorTextureWidth = 1;
    private satelliteColorTextureHeight = 1;
    private satelliteColorTextureAllocated = false;
    private satellitePositionBatchId = -1;
    private simulationTime = Date.now();
    private predictionRevolutions = ORBIT_PREDICTION_DEFAULT_REVOLUTIONS;

    /**
     * HOVER STATE
     */
    private hoveredSatelliteIndex = -1;
    private lastHoverCheckTime = 0;
    private hoverCheckPending = false;
    private pointerClientX: number | null = null;
    private pointerClientY: number | null = null;

    /**
     * DEPENDENCIES
     */
    /**
     * Creates a new satellite layer instance.
     * @param onInvalidate - Callback invoked by this operation.
     * @param onSatelliteClick - Callback invoked by this operation.
     */
    public constructor(
        private readonly gl: WebGL2RenderingContext,
        private readonly canvas: HTMLCanvasElement,
        private readonly bindings: WebGLBindings,
        private readonly onInvalidate: () => void,
        private readonly onSatelliteClick: (catalogIndex: number | null) => void
    ) {
        this.maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE));
        this.satelliteSamplesPerTextureRow = Math.floor(
            this.maxTextureSize / SATELLITE_POSITION_TEXTURE_TEXELS_PER_SATELLITE
        );
        if (this.satelliteSamplesPerTextureRow < 1) {
            throw new Error("The WebGL2 texture size is too small for satellite positions.");
        }
        this.satelliteSamplesTextureWidth =
            this.satelliteSamplesPerTextureRow * SATELLITE_POSITION_TEXTURE_TEXELS_PER_SATELLITE;
        const resources = this.createSatelliteResources();
        this.satelliteVertexArray = resources.vertexArray;
        this.satelliteDrawOrderBuffer = resources.drawOrderBuffer;
        this.satelliteSamplesTextures = resources.samplesTextures;
        this.satelliteStateBuffer = resources.stateBuffer;
        this.satelliteOpacityBuffer = resources.opacityBuffer;
        this.satelliteTimingBuffer = resources.timingBuffer;
        this.satelliteColorBuffer = resources.colorBuffer;
        const satelliteColorTexture = gl.createTexture();
        if (!satelliteColorTexture) {
            throw new Error("Could not allocate the satellite color texture.");
        }
        this.satelliteColorTexture = satelliteColorTexture;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, satelliteColorTexture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D, null);
        this.uploadSatelliteColorTexture();
    }

    /**
     * Checks whether the rendering resources are ready.
     */
    public get isReady(): boolean {
        return Boolean(this.satelliteProgram && this.orbitProgram && this.allOrbitsProgram);
    }

    /**
     * Checks whether satellites is available.
     */
    public get hasSatellites(): boolean {
        return this.satelliteCount > 0;
    }

    /**
     * Checks whether selected orbit is available.
     */
    public get hasSelectedOrbit(): boolean {
        return (
            this.selectedOrbit !== undefined &&
            !this.hiddenSatelliteCatalogIndices.has(this.selectedOrbit.catalogIndex)
        );
    }

    /**
     * Checks whether active animations is available.
     */
    public get hasActiveAnimations(): boolean {
        if (this.appearanceAnimationActive) return true;
        const time = performance.now();
        if (
            this.allOrbitMeshes.length > 0 &&
            time - this.orbitSelectionTransitionStartedAt <
            ALL_ORBIT_SELECTION_TRANSITION_DURATION_MS
        ) {
            return true;
        }
        return this.allOrbitMeshes.some(
            (mesh) => time - mesh.revealStartedAt < ALL_ORBIT_REVEAL_DURATION_MS
        );
    }

    /**
     * Sets simulation time.
     */
    public setSimulationTime(timestamp: number, mode: MapCameraView["mode"]): void {
        const orbit = this.selectedOrbit;
        if (this.simulationTime === timestamp && (!orbit || orbit.mode === mode)) return;
        this.simulationTime = timestamp;
        if (!orbit) return;

        const pathPositions = createOrbitPathPositions(
            orbit,
            timestamp,
            mode,
            this.predictionRevolutions,
            this.decayPrediction,
            orbit.pathPositions
        );
        this.updateOrbitPath(orbit, pathPositions, mode);
    }

    /** Sets the predicted decay point used to clip the selected orbit path. */
    public setDecayPrediction(prediction: SatelliteDecayPrediction | null): void {
        if (this.decayPrediction === prediction) return;
        this.decayPrediction = prediction;

        const orbit = this.selectedOrbit;
        if (!orbit) return;

        const pathPositions = createOrbitPathPositions(
            orbit,
            this.simulationTime,
            orbit.mode,
            this.predictionRevolutions,
            prediction,
            orbit.pathPositions
        );
        this.updateOrbitPath(orbit, pathPositions, orbit.mode);
        this.onInvalidate();
    }

    /**
     * Sets the visible future orbit horizon without requesting new propagation samples.
     */
    public setOrbitRevolutions(revolutions: number): void {
        if (!Number.isFinite(revolutions)) return;

        const boundedRevolutions = Math.min(
            ORBIT_PREDICTION_MAX_REVOLUTIONS,
            Math.max(ORBIT_PREDICTION_MIN_REVOLUTIONS, revolutions)
        );
        if (boundedRevolutions === this.predictionRevolutions) return;

        this.predictionRevolutions = boundedRevolutions;
        const orbit = this.selectedOrbit;
        if (!orbit) return;

        const pathPositions = createOrbitPathPositions(
            orbit,
            this.simulationTime,
            orbit.mode,
            boundedRevolutions,
            this.decayPrediction,
            orbit.pathPositions
        );
        this.updateOrbitPath(orbit, pathPositions, orbit.mode);
        this.onInvalidate();
    }

    /**
     * Updates orbit path.
     */
    private updateOrbitPath(
        orbit: OrbitMesh,
        pathPositions: Float32Array,
        mode: MapCameraView["mode"]
    ): void {
        const segmentVertices = createOrbitSegmentVertices(pathPositions, orbit.segmentVertices);
        orbit.segmentVertices = segmentVertices;
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, orbit.buffer);
        if (segmentVertices.byteLength > orbit.bufferCapacityBytes) {
            this.gl.bufferData(this.gl.ARRAY_BUFFER, segmentVertices, this.gl.DYNAMIC_DRAW);
            orbit.bufferCapacityBytes = segmentVertices.byteLength;
        } else {
            this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, segmentVertices);
        }
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, null);
        orbit.vertexCount = segmentVertices.length / ORBIT_SEGMENT_VERTEX_STRIDE;
        const pathSegmentCount = pathPositions.length / SATELLITE_ORBIT_POSITION_STRIDE - 1;
        orbit.progressStep = pathSegmentCount > 0 ? 1 / pathSegmentCount : 1;
        orbit.pathPositions = pathPositions;
        orbit.mode = mode;
    }

    /**
     * Returns orbit position.
     * @param catalogIndex - Index of the item to process.
     */
    public getOrbitPosition(
        catalogIndex: number
    ): ReturnType<typeof interpolateSatelliteOrbitPosition> {
        if (this.hiddenSatelliteCatalogIndices.has(catalogIndex)) return null;
        const orbit = this.selectedOrbit;
        if (!orbit || orbit.catalogIndex !== catalogIndex) return null;
        if (
            this.cachedOrbitPositionOrbit !== orbit ||
            this.cachedOrbitPositionTime !== this.simulationTime
        ) {
            this.cachedOrbitPositionOrbit = orbit;
            this.cachedOrbitPositionTime = this.simulationTime;
            this.cachedOrbitPosition = interpolateSatelliteOrbitPosition(
                orbit,
                this.simulationTime,
                this.interpolatedOrbitPositionScratch
            );
        }
        return this.cachedOrbitPosition;
    }

    /**
     * Loads the map assets required by this layer.
     */
    public loadAssets(shaders: MapShaderSources): void {
        this.satelliteProgram = createShaderProgram(
            this.gl,
            shaders.satelliteVertex,
            shaders.satelliteFragment
        );
        this.orbitProgram = createShaderProgram(
            this.gl,
            shaders.orbitVertex,
            shaders.orbitFragment
        );
        this.allOrbitsProgram = createShaderProgram(
            this.gl,
            shaders.allOrbitsVertex,
            shaders.allOrbitsFragment
        );
    }

    /** Installs compact path data for all currently active satellites. */
    public setAllOrbits(batches: readonly SatelliteOrbitBatch[]): void {
        const nextMeshes: AllOrbitMesh[] = [];
        for (const batch of batches) {
            const existingMesh = this.allOrbitMeshes.find((mesh) => mesh.batch === batch);
            if (existingMesh) {
                nextMeshes.push(existingMesh);
                continue;
            }

            const mesh = this.createAllOrbitMesh(batch);
            if (mesh) nextMeshes.push(mesh);
        }

        for (const mesh of this.allOrbitMeshes) {
            if (!nextMeshes.includes(mesh)) this.deleteAllOrbitMeshResources(mesh);
        }
        this.allOrbitMeshes = nextMeshes;
        this.onInvalidate();
    }

    private createAllOrbitMesh(batch: SatelliteOrbitBatch): AllOrbitMesh | null {
        if (batch.catalogIndices.length === 0) return null;

        if (
            batch.orbitSampleOffsets.length !== batch.catalogIndices.length ||
            batch.orbitSampleCounts.length !== batch.catalogIndices.length ||
            batch.positions.length % SATELLITE_ORBIT_POSITION_STRIDE !== 0 ||
            !this.allOrbitsProgram
        ) {
            return null;
        }

        const vertexCount = batch.positions.length / SATELLITE_ORBIT_POSITION_STRIDE;
        for (let orbitIndex = 0; orbitIndex < batch.catalogIndices.length; orbitIndex += 1) {
            const sampleOffset = batch.orbitSampleOffsets[orbitIndex];
            const sampleCount = batch.orbitSampleCounts[orbitIndex];
            if (sampleCount < 2 || sampleOffset + sampleCount > vertexCount) return null;
        }

        const vertexArray = this.gl.createVertexArray();
        const vertexBuffer = this.gl.createBuffer();
        const indexBuffer = this.gl.createBuffer();
        const catalogIndexBuffer = this.gl.createBuffer();
        if (!vertexArray || !vertexBuffer || !indexBuffer || !catalogIndexBuffer) {
            if (vertexArray) this.gl.deleteVertexArray(vertexArray);
            if (vertexBuffer) this.gl.deleteBuffer(vertexBuffer);
            if (indexBuffer) this.gl.deleteBuffer(indexBuffer);
            if (catalogIndexBuffer) this.gl.deleteBuffer(catalogIndexBuffer);
            throw new Error("Could not allocate active satellite orbit buffers.");
        }

        this.gl.bindVertexArray(vertexArray);
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, vertexBuffer);
        this.gl.bufferData(this.gl.ARRAY_BUFFER, batch.positions, this.gl.STATIC_DRAW);
        const stride = SATELLITE_ORBIT_POSITION_STRIDE * Float32Array.BYTES_PER_ELEMENT;
        const program = this.allOrbitsProgram;
        const eciLocation = this.bindings.getAttributeLocation(program, "a_eci");
        const mapLocation = this.bindings.getAttributeLocation(program, "a_map");
        this.gl.enableVertexAttribArray(eciLocation);
        this.gl.vertexAttribPointer(eciLocation, 3, this.gl.FLOAT, false, stride, 0);
        this.gl.enableVertexAttribArray(mapLocation);
        this.gl.vertexAttribPointer(
            mapLocation,
            2,
            this.gl.FLOAT,
            false,
            stride,
            3 * Float32Array.BYTES_PER_ELEMENT
        );
        const catalogIndexLocation = this.bindings.getAttributeLocation(program, "a_catalogIndex");
        const catalogIndicesByVertex = new Uint32Array(vertexCount);
        for (let orbitIndex = 0; orbitIndex < batch.catalogIndices.length; orbitIndex += 1) {
            const start = batch.orbitSampleOffsets[orbitIndex];
            const end = start + batch.orbitSampleCounts[orbitIndex];
            catalogIndicesByVertex.fill(batch.catalogIndices[orbitIndex], start, end);
        }
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, catalogIndexBuffer);
        this.gl.bufferData(this.gl.ARRAY_BUFFER, catalogIndicesByVertex, this.gl.STATIC_DRAW);
        this.gl.enableVertexAttribArray(catalogIndexLocation);
        this.gl.vertexAttribIPointer(catalogIndexLocation, 1, this.gl.UNSIGNED_INT, 0, 0);
        this.gl.bindBuffer(this.gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
        this.gl.bindVertexArray(null);
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, null);

        const mesh = {
            batch,
            revealStartedAt: performance.now(),
            vertexArray,
            vertexBuffer,
            indexBuffer,
            catalogIndexBuffer,
            indexCount: 0
        };
        this.uploadAllOrbitIndices(mesh);
        return mesh;
    }

    /** Sets RGB colors indexed by satellite catalog index. */
    public setSatelliteColors(colors: Uint8Array, colorizeEnabled: boolean): void {
        const colorsChanged = this.catalogColors !== colors;
        if (!colorsChanged && this.colorizeEnabled === colorizeEnabled) return;
        this.catalogColors = colors;
        this.colorizeEnabled = colorizeEnabled;
        if (colorsChanged) {
            this.uploadSatelliteColors();
            this.uploadSatelliteColorTexture();
        }
        this.onInvalidate();
    }

    public setActiveSatelliteCatalogIndices(indices: ReadonlySet<number>): void {
        if (
            this.activeSatelliteCatalogIndices &&
            sameNumberSet(this.activeSatelliteCatalogIndices, indices)
        ) {
            return;
        }
        this.activeSatelliteCatalogIndices = new Set(indices);
        this.uploadSatelliteColorTexture();
        this.onInvalidate();
    }

    private uploadSatelliteColorTexture(): void {
        let colorCount = Math.max(1, Math.floor(this.catalogColors.length / 3));
        if (this.activeSatelliteCatalogIndices) {
            for (const catalogIndex of this.activeSatelliteCatalogIndices) {
                colorCount = Math.max(colorCount, catalogIndex + 1);
            }
        }
        const width = Math.min(colorCount, this.maxTextureSize);
        const height = Math.ceil(colorCount / width);
        if (height > this.maxTextureSize) {
            throw new Error("The satellite color texture exceeds the WebGL2 texture size limit.");
        }

        const textureColors = new Uint8Array(width * height * 4);
        textureColors.fill(255);
        for (let catalogIndex = 0; catalogIndex < colorCount; catalogIndex += 1) {
            const colorOffset = catalogIndex * 3;
            const textureOffset = catalogIndex * 4;
            if (colorOffset + 2 < this.catalogColors.length) {
                textureColors[textureOffset] = this.catalogColors[colorOffset]!;
                textureColors[textureOffset + 1] = this.catalogColors[colorOffset + 1]!;
                textureColors[textureOffset + 2] = this.catalogColors[colorOffset + 2]!;
            }
            textureColors[textureOffset + 3] =
                this.activeSatelliteCatalogIndices === null ||
                this.activeSatelliteCatalogIndices.has(catalogIndex)
                    ? 255
                    : 0;
        }
        this.gl.activeTexture(this.gl.TEXTURE0);
        this.gl.bindTexture(this.gl.TEXTURE_2D, this.satelliteColorTexture);
        this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, 1);
        if (
            this.satelliteColorTextureAllocated &&
            width === this.satelliteColorTextureWidth &&
            height === this.satelliteColorTextureHeight
        ) {
            this.gl.texSubImage2D(
                this.gl.TEXTURE_2D,
                0,
                0,
                0,
                width,
                height,
                this.gl.RGBA,
                this.gl.UNSIGNED_BYTE,
                textureColors
            );
        } else {
            this.gl.texImage2D(
                this.gl.TEXTURE_2D,
                0,
                this.gl.RGBA8,
                width,
                height,
                0,
                this.gl.RGBA,
                this.gl.UNSIGNED_BYTE,
                textureColors
            );
            this.satelliteColorTextureAllocated = true;
        }
        this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, 4);
        this.gl.bindTexture(this.gl.TEXTURE_2D, null);
        this.satelliteColorTextureWidth = width;
        this.satelliteColorTextureHeight = height;
    }

    private getOrbitColor(catalogIndex: number): readonly [number, number, number] {
        if (!this.colorizeEnabled) return [0.25, 0.72, 1];
        const offset = catalogIndex * 3;
        if (offset + 2 >= this.catalogColors.length) return [128 / 255, 128 / 255, 128 / 255];
        return [
            this.catalogColors[offset]! / 255,
            this.catalogColors[offset + 1]! / 255,
            this.catalogColors[offset + 2]! / 255
        ];
    }

    private uploadSatelliteColors(): void {
        const colors = new Uint8Array(this.satelliteCount * 3);
        colors.fill(255);
        for (let index = 0; index < this.satelliteCount; index += 1) {
            const catalogOffset = this.satelliteCatalogIndices[index]! * 3;
            if (catalogOffset + 2 >= this.catalogColors.length) continue;
            colors.set(this.catalogColors.subarray(catalogOffset, catalogOffset + 3), index * 3);
        }
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.satelliteColorBuffer);
        this.gl.bufferData(this.gl.ARRAY_BUFFER, colors, this.gl.DYNAMIC_DRAW);
    }

    /**
     * Replaces the satellite position data used by the layer.
     */
    public setPositions(snapshot: SatellitePositionSnapshot | null): void {
        if (!snapshot || snapshot.positions.length === 0) {
            this.satelliteCount = 0;
            this.satellitePositions = new Float32Array(0);
            this.satelliteState = new Float32Array(0);
            this.satelliteOpacities = new Float32Array(0);
            this.activeSatelliteMask = new Uint8Array(0);
            this.satelliteValidPositionMask = new Uint8Array(0);
            this.satelliteCatalogIndices = new Uint32Array(0);
            this.satelliteDrawOrderPositions = new Uint32Array(0);
            this.satelliteSampleTimings = new Float32Array(0);
            this.satelliteStateRevision = -1;
            this.satellitePositionBatchId = -1;
            this.resetAppearanceAnimations(0);
            this.resetHover();
            this.onInvalidate();
            return;
        }

        if (snapshot.positions.length % SATELLITE_POSITION_STRIDE !== 0) {
            console.error("Received an invalid satellite position buffer.");
            return;
        }

        const snapshotSatelliteCount = snapshot.positions.length / SATELLITE_POSITION_STRIDE;
        const requiredTextureRows = Math.ceil(
            snapshotSatelliteCount / this.satelliteSamplesPerTextureRow
        );
        if (requiredTextureRows > this.maxTextureSize) {
            console.error("The satellite catalog exceeds the WebGL2 position texture capacity.");
            return;
        }
        if (snapshot.activeSatelliteMask.length !== snapshotSatelliteCount) {
            console.error("Received an invalid active-state mask.");
            return;
        }
        if (snapshot.validPositionMask.length !== snapshotSatelliteCount) {
            console.error("Received an invalid satellite position-validity mask.");
            return;
        }
        if (snapshot.catalogIndices.length !== snapshotSatelliteCount) {
            console.error("Received an invalid satellite catalog-index buffer.");
            return;
        }
        if (snapshot.sampleTimings.length !== snapshotSatelliteCount * 2) {
            console.error("Received invalid satellite sample timing data.");
            return;
        }

        // Catalog replacement clears the snapshot first, so an unchanged row count keeps the
        // same catalog order. Avoid scanning every catalog index on each worker update.
        const satelliteLayoutUnchanged = this.satelliteCount === snapshotSatelliteCount;
        const activeDrawOrderChanged =
            !satelliteLayoutUnchanged ||
            snapshot.activeSatelliteMask.some(
                (isActive, index) => this.activeSatelliteMask[index] > 0 !== isActive > 0
            );
        if (!satelliteLayoutUnchanged) {
            this.resetAppearanceAnimations(snapshotSatelliteCount);
            this.hoveredSatelliteIndex = -1;
            this.lastHoverCheckTime = 0;
            this.hoverCheckPending = true;
        }

        const satelliteState = satelliteLayoutUnchanged
            ? this.satelliteState
            : new Float32Array(snapshotSatelliteCount * SATELLITE_STATE_STRIDE);
        const opacities = satelliteLayoutUnchanged
            ? this.satelliteOpacities
            : new Float32Array(snapshotSatelliteCount);
        const targetPointSizes = satelliteLayoutUnchanged
            ? this.satelliteTargetPointSizes
            : new Float32Array(snapshotSatelliteCount);
        const activeStateChanged =
            !satelliteLayoutUnchanged || this.satelliteStateRevision !== snapshot.revision;
        let satelliteStateChanged = !satelliteLayoutUnchanged;
        const opacityChanged = !satelliteLayoutUnchanged;
        for (let satellite = 0; satellite < snapshotSatelliteCount; satellite += 1) {
            const stateOffset = satellite * SATELLITE_STATE_STRIDE;
            if (activeStateChanged) {
                const catalogIndex = snapshot.catalogIndices[satellite];
                const isSelected = this.selectedSatelliteCatalogIndex === catalogIndex;
                const isActive = snapshot.activeSatelliteMask[satellite] > 0;
                const isEmphasized =
                    this.selectedSatelliteCatalogIndex === null ? isActive : isSelected;
                const targetEmphasis = isEmphasized ? 1 : 0;
                const targetSelection = isSelected ? 1 : 0;
                const targetPointSize = this.getPointSize(isSelected, isEmphasized);
                const targetOpacity = this.getOpacity(isSelected, isEmphasized);
                if (
                    satelliteLayoutUnchanged &&
                    (satelliteState[stateOffset] !== targetEmphasis ||
                        satelliteState[stateOffset + 2] !== targetSelection ||
                        Math.abs(satelliteState[stateOffset + 1] - targetPointSize) >= 0.002 ||
                        Math.abs(opacities[satellite] - targetOpacity) >= 0.002)
                ) {
                    this.queueAppearanceAnimation(satellite);
                }
                if (
                    satelliteState[stateOffset] !== targetEmphasis ||
                    satelliteState[stateOffset + 2] !== targetSelection
                ) {
                    satelliteStateChanged = true;
                }
                satelliteState[stateOffset] = targetEmphasis;
                satelliteState[stateOffset + 2] = targetSelection;
                targetPointSizes[satellite] = targetPointSize;
                if (
                    !satelliteLayoutUnchanged ||
                    Math.abs(satelliteState[stateOffset + 1] - targetPointSize) < 0.002
                ) {
                    if (satelliteState[stateOffset + 1] !== targetPointSize) {
                        satelliteState[stateOffset + 1] = targetPointSize;
                        satelliteStateChanged = true;
                    }
                }
                if (!satelliteLayoutUnchanged) {
                    opacities[satellite] = targetOpacity;
                }
            }
            const validPosition =
                snapshot.validPositionMask[satellite] &&
                !this.hiddenSatelliteCatalogIndices.has(snapshot.catalogIndices[satellite])
                    ? 1
                    : 0;
            if (satelliteState[stateOffset + 3] !== validPosition) {
                satelliteState[stateOffset + 3] = validPosition;
                satelliteStateChanged = true;
            }
        }

        if (opacityChanged) {
            this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.satelliteOpacityBuffer);
            if (opacities.byteLength > this.satelliteOpacityBufferCapacityBytes) {
                this.satelliteOpacityBufferCapacityBytes = opacities.byteLength;
                this.gl.bufferData(
                    this.gl.ARRAY_BUFFER,
                    this.satelliteOpacityBufferCapacityBytes,
                    this.gl.DYNAMIC_DRAW
                );
            }
            this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, opacities);
        }

        this.uploadSatellitePositionTexture(snapshot.positions, snapshotSatelliteCount);

        if (satelliteStateChanged) {
            this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.satelliteStateBuffer);
            if (satelliteState.byteLength > this.satelliteStateBufferCapacityBytes) {
                this.satelliteStateBufferCapacityBytes = satelliteState.byteLength;
                this.gl.bufferData(
                    this.gl.ARRAY_BUFFER,
                    this.satelliteStateBufferCapacityBytes,
                    this.gl.DYNAMIC_DRAW
                );
            }
            this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, satelliteState);
        }
        this.satelliteCount = snapshotSatelliteCount;
        // Keep the worker's transferred snapshot directly; avoid copying every orbital field
        // into an interleaved render buffer on each update.
        this.satellitePositions = snapshot.positions;
        this.satelliteState = satelliteState;
        this.satelliteOpacities = opacities;
        this.satelliteTargetPointSizes = targetPointSizes;
        this.activeSatelliteMask = snapshot.activeSatelliteMask;
        this.satelliteValidPositionMask = snapshot.validPositionMask;
        this.satelliteCatalogIndices = snapshot.catalogIndices;
        if (!satelliteLayoutUnchanged) this.uploadSatelliteColors();
        this.satelliteStateRevision = snapshot.revision;
        this.satelliteSampleTime = snapshot.sampleTime;
        this.satelliteSampleDurationMs = snapshot.sampleDurationMs;
        this.satelliteSampleTimings = snapshot.sampleTimings;
        this.uploadSatelliteTimings(snapshot.sampleTimings, snapshotSatelliteCount);
        if (activeDrawOrderChanged) {
            this.updateSatelliteDrawOrder(snapshot.activeSatelliteMask);
        }
        this.satellitePositionBatchId = -1;
        this.onInvalidate();
    }

    /**
     * Sets position stream event.
     * @param event - Event that triggered this operation.
     */
    public setPositionStreamEvent(event: SatellitePositionStreamEvent): void {
        if (event.type === "activeMask") {
            this.applyActiveSatelliteMask(event.activeSatelliteMask, event.revision);
            return;
        }

        if (event.type === "batchStarted") {
            if (
                event.satelliteCount !== this.satelliteCount ||
                event.sampleTimings.length !== this.satelliteCount * 2
            ) {
                return;
            }

            this.satellitePositionBatchId = event.batchId;
            this.satelliteSampleTime = event.sampleTime;
            this.satelliteSampleDurationMs = event.sampleDurationMs;
            this.satelliteSampleTimings = event.sampleTimings;
            this.uploadSatelliteTimings(event.sampleTimings, this.satelliteCount);
            this.onInvalidate();
            return;
        }

        this.applyPositionChunk(event);
    }

    /**
     * Applies position chunk.
     */
    private applyPositionChunk(chunk: SatellitePositionChunk): void {
        const satelliteCount = chunk.positions.length / SATELLITE_POSITION_STRIDE;
        if (
            chunk.batchId !== this.satellitePositionBatchId ||
            chunk.revision !== this.satelliteStateRevision ||
            chunk.start < 0 ||
            chunk.start + satelliteCount > this.satelliteCount ||
            chunk.validPositionMask.length !== satelliteCount ||
            chunk.activeSatelliteMask.length !== satelliteCount ||
            chunk.catalogIndices.length !== satelliteCount
        ) {
            return;
        }

        const positionOffset = chunk.start * SATELLITE_POSITION_STRIDE;
        let activeDrawOrderChanged = false;
        for (let satellite = 0; satellite < satelliteCount; satellite += 1) {
            if (
                this.activeSatelliteMask[chunk.start + satellite] > 0 !==
                chunk.activeSatelliteMask[satellite] > 0
            ) {
                activeDrawOrderChanged = true;
                break;
            }
        }
        this.satellitePositions.set(chunk.positions, positionOffset);
        this.satelliteValidPositionMask.set(chunk.validPositionMask, chunk.start);
        this.activeSatelliteMask.set(chunk.activeSatelliteMask, chunk.start);
        const catalogIndicesChanged = chunk.catalogIndices.some(
            (index, offset) => this.satelliteCatalogIndices[chunk.start + offset] !== index
        );
        this.satelliteCatalogIndices.set(chunk.catalogIndices, chunk.start);
        if (catalogIndicesChanged) this.uploadSatelliteColors();

        let stateChanged = false;
        for (let satellite = 0; satellite < satelliteCount; satellite += 1) {
            const stateOffset = (chunk.start + satellite) * SATELLITE_STATE_STRIDE + 3;
            const validPosition =
                chunk.validPositionMask[satellite] &&
                !this.hiddenSatelliteCatalogIndices.has(chunk.catalogIndices[satellite])
                    ? 1
                    : 0;
            if (this.satelliteState[stateOffset] !== validPosition) {
                this.satelliteState[stateOffset] = validPosition;
                stateChanged = true;
            }
        }
        if (stateChanged) {
            const stateOffset = chunk.start * SATELLITE_STATE_STRIDE;
            this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.satelliteStateBuffer);
            this.gl.bufferSubData(
                this.gl.ARRAY_BUFFER,
                stateOffset * Float32Array.BYTES_PER_ELEMENT,
                this.satelliteState.subarray(
                    stateOffset,
                    (chunk.start + satelliteCount) * SATELLITE_STATE_STRIDE
                )
            );
        }

        const timingOffset = chunk.start * 2;
        this.uploadSatelliteTimings(
            this.satelliteSampleTimings.subarray(timingOffset, timingOffset + satelliteCount * 2),
            satelliteCount,
            timingOffset * Float32Array.BYTES_PER_ELEMENT
        );
        this.uploadSatellitePositionTextureChunk(chunk.positions, chunk.start, satelliteCount);
        if (activeDrawOrderChanged) {
            this.updateSatelliteDrawOrder(this.activeSatelliteMask);
        }
        this.onInvalidate();
    }

    /**
     * Returns satellite position progress.
     */
    private getSatellitePositionProgress(satelliteIndex: number): number {
        const timingOffset = satelliteIndex * 2;
        const sampleTimeOffset = this.satelliteSampleTimings[timingOffset] ?? 0;
        const sampleDuration =
            this.satelliteSampleTimings[timingOffset + 1] || this.satelliteSampleDurationMs;
        return getSatellitePositionProgress(
            this.simulationTime,
            this.satelliteSampleTime + sampleTimeOffset,
            sampleDuration
        );
    }

    /**
     * Sets selected satellite catalog index.
     * @param catalogIndex - Index of the item to process.
     */
    public setSelectedSatelliteCatalogIndex(catalogIndex: number | null): void {
        if (this.selectedSatelliteCatalogIndex === catalogIndex) return;
        this.previousSelectedOrbitCatalogIndex = this.selectedSatelliteCatalogIndex;
        this.orbitSelectionTransitionStartedAt = performance.now();
        this.selectedSatelliteCatalogIndex = catalogIndex;
        this.hoveredSatelliteIndex = -1;
        this.lastHoverCheckTime = 0;
        this.hoverCheckPending = true;

        this.updateSatelliteAppearanceTargets();
    }

    /** Updates which catalog entries are hidden after a simulated decay crossing. */
    public setHiddenSatelliteCatalogIndices(catalogIndices: ReadonlySet<number>): void {
        if (sameNumberSet(this.hiddenSatelliteCatalogIndices, catalogIndices)) return;

        this.hiddenSatelliteCatalogIndices = new Set(catalogIndices);
        let stateChanged = false;
        for (let satellite = 0; satellite < this.satelliteCount; satellite += 1) {
            const stateOffset = satellite * SATELLITE_STATE_STRIDE + 3;
            const validPosition =
                this.satelliteValidPositionMask[satellite] &&
                !this.hiddenSatelliteCatalogIndices.has(this.satelliteCatalogIndices[satellite])
                    ? 1
                    : 0;
            if (this.satelliteState[stateOffset] === validPosition) continue;
            this.satelliteState[stateOffset] = validPosition;
            stateChanged = true;
        }

        if (stateChanged) {
            this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.satelliteStateBuffer);
            this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.satelliteState);
            this.gl.bindBuffer(this.gl.ARRAY_BUFFER, null);
        }

        if (
            this.hoveredSatelliteIndex >= 0 &&
            this.hiddenSatelliteCatalogIndices.has(
                this.satelliteCatalogIndices[this.hoveredSatelliteIndex]
            )
        ) {
            this.resetHover();
        }
        for (const mesh of this.allOrbitMeshes) this.uploadAllOrbitIndices(mesh);
        this.hoverCheckPending = true;
        this.onInvalidate();
    }

    /** Rebuilds visible orbit segment indexes after hidden satellites change. */
    private uploadAllOrbitIndices(mesh: AllOrbitMesh): void {
        const { batch } = mesh;
        let indexCount = 0;
        for (let orbitIndex = 0; orbitIndex < batch.catalogIndices.length; orbitIndex += 1) {
            if (this.hiddenSatelliteCatalogIndices.has(batch.catalogIndices[orbitIndex])) continue;
            indexCount += (batch.orbitSampleCounts[orbitIndex] - 1) * 2;
        }

        const indices = new Uint32Array(indexCount);
        let indexOffset = 0;
        for (let orbitIndex = 0; orbitIndex < batch.catalogIndices.length; orbitIndex += 1) {
            if (this.hiddenSatelliteCatalogIndices.has(batch.catalogIndices[orbitIndex])) continue;
            const orbitVertexStart = batch.orbitSampleOffsets[orbitIndex];
            const segmentsPerOrbit = batch.orbitSampleCounts[orbitIndex] - 1;
            for (let segment = 0; segment < segmentsPerOrbit; segment += 1) {
                indices[indexOffset] = orbitVertexStart + segment;
                indices[indexOffset + 1] = orbitVertexStart + segment + 1;
                indexOffset += 2;
            }
        }

        this.gl.bindVertexArray(mesh.vertexArray);
        this.gl.bindBuffer(this.gl.ELEMENT_ARRAY_BUFFER, mesh.indexBuffer);
        this.gl.bufferData(this.gl.ELEMENT_ARRAY_BUFFER, indices, this.gl.STATIC_DRAW);
        this.gl.bindVertexArray(null);
        mesh.indexCount = indexCount;
    }

    private deleteAllOrbitMeshes(): void {
        for (const mesh of this.allOrbitMeshes) this.deleteAllOrbitMeshResources(mesh);
        this.allOrbitMeshes = [];
    }

    private deleteAllOrbitMeshResources(mesh: AllOrbitMesh): void {
        this.gl.deleteVertexArray(mesh.vertexArray);
        this.gl.deleteBuffer(mesh.vertexBuffer);
        this.gl.deleteBuffer(mesh.indexBuffer);
        this.gl.deleteBuffer(mesh.catalogIndexBuffer);
    }

    /**
     * Applies active satellite mask.
     */
    private applyActiveSatelliteMask(mask: Uint8Array, revision: number): void {
        if (mask.length !== this.satelliteCount || revision < this.satelliteStateRevision) return;
        const activeDrawOrderChanged = mask.some(
            (isActive, index) => this.activeSatelliteMask[index] > 0 !== isActive > 0
        );
        this.activeSatelliteMask = mask;
        this.satelliteStateRevision = revision;
        if (activeDrawOrderChanged) this.updateSatelliteDrawOrder(mask);
        this.updateSatelliteAppearanceTargets();
    }

    /**
     * Updates satellite draw order.
     */
    private updateSatelliteDrawOrder(activeSatelliteMask: Uint8Array): void {
        const drawOrder = new Uint32Array(this.satelliteCount);
        const drawOrderPositions = new Uint32Array(this.satelliteCount);
        let inactivePosition = 0;

        for (let satellite = 0; satellite < this.satelliteCount; satellite += 1) {
            if (activeSatelliteMask[satellite] === 0) {
                drawOrder[inactivePosition] = satellite;
                drawOrderPositions[satellite] = inactivePosition;
                inactivePosition += 1;
            }
        }

        let activePosition = inactivePosition;
        for (let satellite = 0; satellite < this.satelliteCount; satellite += 1) {
            if (activeSatelliteMask[satellite] > 0) {
                drawOrder[activePosition] = satellite;
                drawOrderPositions[satellite] = activePosition;
                activePosition += 1;
            }
        }

        this.satelliteDrawOrderPositions = drawOrderPositions;
        this.gl.bindVertexArray(this.satelliteVertexArray);
        this.gl.bindBuffer(this.gl.ELEMENT_ARRAY_BUFFER, this.satelliteDrawOrderBuffer);
        this.gl.bufferData(this.gl.ELEMENT_ARRAY_BUFFER, drawOrder, this.gl.DYNAMIC_DRAW);
        this.gl.bindVertexArray(null);
    }

    /**
     * Updates satellite appearance targets.
     */
    private updateSatelliteAppearanceTargets(): void {
        let satelliteStateChanged = false;
        let opacityChanged = false;
        for (let index = 0; index < this.satelliteCount; index += 1) {
            const stateOffset = index * SATELLITE_STATE_STRIDE;
            const isSelected =
                this.selectedSatelliteCatalogIndex !== null &&
                this.satelliteCatalogIndices[index] === this.selectedSatelliteCatalogIndex;
            const isActive = (this.activeSatelliteMask[index] ?? 0) > 0;
            const isEmphasized =
                this.selectedSatelliteCatalogIndex === null ? isActive : isSelected;
            const selectedFlag = isSelected ? 1 : 0;
            const targetOpacity = this.getOpacity(isSelected, isEmphasized);
            const targetPointSize = this.getPointSize(isSelected, isEmphasized);
            let appearanceNeedsAnimation = false;
            if (Math.abs(this.satelliteOpacities[index] - targetOpacity) >= 0.002) {
                appearanceNeedsAnimation = true;
            } else if (this.satelliteOpacities[index] !== targetOpacity) {
                this.satelliteOpacities[index] = targetOpacity;
                opacityChanged = true;
            }
            if (Math.abs(this.satelliteState[stateOffset + 1] - targetPointSize) >= 0.002) {
                appearanceNeedsAnimation = true;
            } else if (this.satelliteState[stateOffset + 1] !== targetPointSize) {
                this.satelliteState[stateOffset + 1] = targetPointSize;
                satelliteStateChanged = true;
            }
            this.satelliteTargetPointSizes[index] = targetPointSize;
            if (appearanceNeedsAnimation) this.queueAppearanceAnimation(index);
            if (
                this.satelliteState[stateOffset] === (isEmphasized ? 1 : 0) &&
                this.satelliteState[stateOffset + 2] === selectedFlag
            ) {
                continue;
            }
            this.satelliteState[stateOffset] = isEmphasized ? 1 : 0;
            this.satelliteState[stateOffset + 2] = selectedFlag;
            satelliteStateChanged = true;
        }

        if (satelliteStateChanged) {
            this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.satelliteStateBuffer);
            this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.satelliteState);
        }
        if (opacityChanged) {
            this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.satelliteOpacityBuffer);
            this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.satelliteOpacities);
        }
        this.onInvalidate();
    }

    /**
     * Sets selected orbit.
     */
    public setSelectedOrbit(orbit: SatelliteOrbit | null, mode: MapCameraView["mode"]): void {
        const isSameSatellite =
            orbit !== null && this.selectedOrbit?.catalogIndex === orbit.catalogIndex;
        if (!orbit) {
            if (this.selectedOrbit) {
                this.gl.deleteVertexArray(this.selectedOrbit.vertexArray);
                this.gl.deleteBuffer(this.selectedOrbit.buffer);
            }
            this.selectedOrbit = undefined;
            this.cachedOrbitPositionOrbit = undefined;
            this.cachedOrbitPositionTime = Number.NaN;
            this.cachedOrbitPosition = null;
            this.selectedOrbitRevealStartedAt = 0;
            this.onInvalidate();
            return;
        }

        if (
            orbit.positions.length < 3 * SATELLITE_ORBIT_POSITION_STRIDE ||
            orbit.positions.length % SATELLITE_ORBIT_POSITION_STRIDE !== 0
        ) {
            return;
        }

        const currentOrbit = this.selectedOrbit;
        const pathPositions = createOrbitPathPositions(
            orbit,
            this.simulationTime,
            mode,
            this.predictionRevolutions,
            this.decayPrediction,
            isSameSatellite ? currentOrbit?.pathPositions : undefined
        );

        // Refresh the active path in place so the sample at the current simulation time stays
        // aligned with the live dot, without restarting its reveal animation.
        if (isSameSatellite && currentOrbit) {
            this.updateOrbitPath(currentOrbit, pathPositions, mode);
            currentOrbit.sampleTime = orbit.sampleTime;
            currentOrbit.durationMs = orbit.durationMs;
            currentOrbit.periodMs = orbit.periodMs;
            currentOrbit.revolutions = orbit.revolutions;
            currentOrbit.positions = orbit.positions;
            this.cachedOrbitPositionTime = Number.NaN;
            this.cachedOrbitPosition = null;
            this.onInvalidate();
            return;
        }

        const segmentVertices = createOrbitSegmentVertices(pathPositions);
        const vertexCount = segmentVertices.length / ORBIT_SEGMENT_VERTEX_STRIDE;
        const pathSegmentCount = pathPositions.length / SATELLITE_ORBIT_POSITION_STRIDE - 1;
        const progressStep = pathSegmentCount > 0 ? 1 / pathSegmentCount : 1;
        const buffer = this.gl.createBuffer();
        const vertexArray = this.gl.createVertexArray();
        if (!buffer || !vertexArray) {
            if (buffer) this.gl.deleteBuffer(buffer);
            if (vertexArray) this.gl.deleteVertexArray(vertexArray);
            throw new Error("Could not allocate the selected satellite orbit mesh.");
        }

        const program = this.orbitProgram;
        if (!program) {
            this.gl.deleteVertexArray(vertexArray);
            this.gl.deleteBuffer(buffer);
            throw new Error("The selected satellite orbit program is unavailable.");
        }

        this.gl.bindVertexArray(vertexArray);
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buffer);
        this.gl.bufferData(this.gl.ARRAY_BUFFER, segmentVertices, this.gl.DYNAMIC_DRAW);
        const stride = ORBIT_SEGMENT_VERTEX_STRIDE * Float32Array.BYTES_PER_ELEMENT;
        const orbitAttributes: Array<{ name: string; size: number; offset: number }> = [
            { name: "a_startEci", size: 3, offset: 0 },
            { name: "a_startMap", size: 2, offset: 3 * Float32Array.BYTES_PER_ELEMENT },
            { name: "a_endEci", size: 3, offset: 5 * Float32Array.BYTES_PER_ELEMENT },
            { name: "a_endMap", size: 2, offset: 8 * Float32Array.BYTES_PER_ELEMENT },
            { name: "a_endpoint", size: 1, offset: 10 * Float32Array.BYTES_PER_ELEMENT },
            { name: "a_side", size: 1, offset: 11 * Float32Array.BYTES_PER_ELEMENT },
            { name: "a_pathProgress", size: 1, offset: 12 * Float32Array.BYTES_PER_ELEMENT }
        ];
        for (const { name, size, offset } of orbitAttributes) {
            const location = this.bindings.getAttributeLocation(program, name);
            this.gl.enableVertexAttribArray(location);
            this.gl.vertexAttribPointer(location, size, this.gl.FLOAT, false, stride, offset);
        }
        this.gl.bindVertexArray(null);
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, null);

        const previousOrbit = this.selectedOrbit;
        this.selectedOrbit = {
            buffer,
            vertexArray,
            vertexCount,
            bufferCapacityBytes: segmentVertices.byteLength,
            segmentVertices,
            progressStep,
            catalogIndex: orbit.catalogIndex,
            sampleTime: orbit.sampleTime,
            durationMs: orbit.durationMs,
            periodMs: orbit.periodMs,
            revolutions: orbit.revolutions,
            positions: orbit.positions,
            pathPositions,
            mode
        };
        this.cachedOrbitPositionOrbit = undefined;
        this.cachedOrbitPositionTime = Number.NaN;
        this.cachedOrbitPosition = null;
        if (previousOrbit) {
            this.gl.deleteVertexArray(previousOrbit.vertexArray);
            this.gl.deleteBuffer(previousOrbit.buffer);
        }
        this.selectedOrbitRevealStartedAt = performance.now();
        this.onInvalidate();
    }

    /**
     * Sets pointer position.
     */
    public setPointerPosition(clientX: number, clientY: number): void {
        this.pointerClientX = clientX;
        this.pointerClientY = clientY;
        this.hoverCheckPending = true;
        this.onInvalidate();
    }

    /**
     * Returns selected screen position.
     */
    public getSelectedScreenPosition(view: MapCameraView): { x: number; y: number } | null {
        if (
            this.selectedSatelliteCatalogIndex === null ||
            this.hiddenSatelliteCatalogIndices.has(this.selectedSatelliteCatalogIndex)
        ) {
            return null;
        }
        const satelliteIndex = findSatellitePositionIndex(
            this.satelliteCatalogIndices,
            this.selectedSatelliteCatalogIndex
        );
        if (satelliteIndex < 0) return null;

        const position =
            this.getOrbitPosition(this.selectedSatelliteCatalogIndex) ??
            (this.satelliteValidPositionMask[satelliteIndex]
                ? interpolateSatellitePosition(
                      this.satellitePositions,
                      satelliteIndex * SATELLITE_POSITION_STRIDE,
                      this.getSatellitePositionProgress(satelliteIndex)
                  )
                : null);
        if (!position) return null;

        if (view.mode === "globe") {
            const worldX = position.globeX;
            const worldY = position.globeY;
            const worldZ = position.globeZ;
            const rotation = view.rotation;
            const viewX = rotation[0] * worldX + rotation[3] * worldY + rotation[6] * worldZ;
            const viewY = rotation[1] * worldX + rotation[4] * worldY + rotation[7] * worldZ;
            const viewZ = rotation[2] * worldX + rotation[5] * worldY + rotation[8] * worldZ;
            const projectedRadiusSquared = viewX ** 2 + viewY ** 2;
            const outsideEarthSilhouette = projectedRadiusSquared > 1;
            const inFrontOfEarth =
                viewZ >= Math.sqrt(Math.max(0, 1 - projectedRadiusSquared)) - 0.0001;
            if (!outsideEarthSilhouette && !inFrontOfEarth) return null;

            return {
                x:
                    (viewX * view.globeScaleX * view.width) / 2 +
                    view.width / 2 +
                    view.centerOffsetX,
                y:
                    view.height / 2 -
                    (viewY * view.globeScaleY * view.height) / 2 -
                    view.centerOffsetY
            };
        }

        const mapX = position.longitude;
        const mapY = position.mercatorY;
        let screenPosition: { x: number; y: number } | null = null;
        let closestCenterDistanceSquared = Number.POSITIVE_INFINITY;

        for (const wrapOffset of view.wrapOffsets) {
            const relativeLongitude = mapX + wrapOffset - view.centerLongitude;

            const candidate = {
                x:
                    (relativeLongitude * view.mapScaleX * view.width) / 2 +
                    view.width / 2 +
                    view.centerOffsetX,
                y:
                    view.height / 2 -
                    ((mapY - view.centerMercatorY) * view.mapScaleY * view.height) / 2 -
                    view.centerOffsetY
            };
            if (
                candidate.x < 0 ||
                candidate.x > view.width ||
                candidate.y < 0 ||
                candidate.y > view.height
            ) {
                continue;
            }

            const centerDistanceSquared =
                (candidate.x - (view.width / 2 + view.centerOffsetX)) ** 2 +
                (candidate.y - (view.height / 2 - view.centerOffsetY)) ** 2;
            if (centerDistanceSquared < closestCenterDistanceSquared) {
                screenPosition = candidate;
                closestCenterDistanceSquared = centerDistanceSquared;
            }
        }

        return screenPosition;
    }

    /**
     * Returns selected coverage position.
     */
    public getSelectedCoveragePosition(): SatelliteCoveragePosition | null {
        if (
            this.selectedSatelliteCatalogIndex === null ||
            this.hiddenSatelliteCatalogIndices.has(this.selectedSatelliteCatalogIndex)
        ) {
            return null;
        }
        const satelliteIndex = findSatellitePositionIndex(
            this.satelliteCatalogIndices,
            this.selectedSatelliteCatalogIndex
        );
        if (satelliteIndex < 0) return null;

        const position =
            this.getOrbitPosition(this.selectedSatelliteCatalogIndex) ??
            (this.satelliteValidPositionMask[satelliteIndex]
                ? interpolateSatellitePosition(
                      this.satellitePositions,
                      satelliteIndex * SATELLITE_POSITION_STRIDE,
                      this.getSatellitePositionProgress(satelliteIndex)
                  )
                : null);
        if (!position) return null;

        return {
            globePosition: {
                x: position.globeX,
                y: position.globeY,
                z: position.globeZ
            },
            longitudeRadians: position.longitude,
            latitudeRadians: (latitudeFromMercatorY(position.mercatorY) * Math.PI) / 180
        };
    }

    /**
     * Clears pointer position.
     */
    public clearPointerPosition(): void {
        this.pointerClientX = null;
        this.pointerClientY = null;
        const shouldRedraw = this.hoveredSatelliteIndex >= 0;
        this.resetHover();
        if (shouldRedraw) this.onInvalidate();
    }

    /**
     * Prepares frame.
     * @param time - Time used by this operation.
     */
    public prepareFrame(view: MapCameraView, time: number): void {
        this.updateHoveredSatellite(view);
        this.advanceAppearance(time);
    }

    /**
     * Draws orbit.
     * @param time - Time used by this operation.
     */
    public drawOrbit(view: MapCameraView, time: number): void {
        this.drawAllOrbits(view, time);

        const orbit = this.selectedOrbit;
        const program = this.orbitProgram;
        if (!orbit || !program || this.hiddenSatelliteCatalogIndices.has(orbit.catalogIndex)) {
            return;
        }

        if (orbit.mode !== view.mode) {
            this.updateOrbitPath(
                orbit,
                createOrbitPathPositions(
                    orbit,
                    this.simulationTime,
                    view.mode,
                    this.predictionRevolutions,
                    this.decayPrediction,
                    orbit.pathPositions
                ),
                view.mode
            );
        }

        this.gl.useProgram(program);
        const currentGmst = gstime(new Date(this.simulationTime));
        this.bindings.setUniform1i(program, "u_isGlobe", view.mode === "globe" ? 1 : 0);
        this.bindings.setUniform1f(program, "u_globeGmst", currentGmst);
        this.bindings.setUniformMatrix3fv(program, "u_rotation", view.rotation);
        this.bindings.setUniform2f(program, "u_globeScale", view.globeScaleX, view.globeScaleY);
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
        this.bindings.setUniform1f(
            program,
            "u_revealProgress",
            smoothstep(
                clamp(
                    (time - this.selectedOrbitRevealStartedAt) / SELECTED_ORBIT_REVEAL_DURATION_MS,
                    0,
                    1
                )
            )
        );
        this.bindings.setUniform1f(program, "u_segmentProgressStep", orbit.progressStep);
        const orbitElapsedTime = Math.max(0, time - this.selectedOrbitRevealStartedAt);
        const highlightCycleTime = orbitElapsedTime % SELECTED_ORBIT_HIGHLIGHT_TRAVEL_MS;
        const orbitProgress = highlightCycleTime / SELECTED_ORBIT_HIGHLIGHT_TRAVEL_MS;
        const easedOrbitProgress =
            orbitProgress -
            (SELECTED_ORBIT_HIGHLIGHT_SPEED_VARIATION * Math.sin(orbitProgress * Math.PI * 2)) /
                (Math.PI * 2);
        this.bindings.setUniform1f(program, "u_orbitPhase", easedOrbitProgress);
        this.bindings.setUniform1f(program, "u_highlightOpacity", 1);
        const orbitColor = this.getOrbitColor(orbit.catalogIndex);
        this.bindings.setUniform3f(
            program,
            "u_orbitColor",
            orbitColor[0],
            orbitColor[1],
            orbitColor[2]
        );
        this.bindings.setUniform1f(
            program,
            "u_lineWidth",
            view.pixelRatio * SELECTED_ORBIT_LINE_WIDTH_CSS_PIXELS
        );

        this.gl.bindVertexArray(orbit.vertexArray);
        this.gl.enable(this.gl.BLEND);
        this.gl.blendFunc(this.gl.SRC_ALPHA, this.gl.ONE_MINUS_SRC_ALPHA);
        const wrapOffsets =
            view.mode === "globe" ? [0] : getOrbitWrapOffsets(view, orbit.pathPositions);
        for (const offset of wrapOffsets) {
            this.bindings.setUniform1f(program, "u_wrapOffset", offset);
            this.gl.drawArrays(this.gl.TRIANGLES, 0, orbit.vertexCount);
        }
        this.gl.disable(this.gl.BLEND);
        this.gl.bindVertexArray(null);
    }

    /** Draws cached catalog paths beneath the selected path, shifted to the current Earth rotation. */
    private drawAllOrbits(view: MapCameraView, time: number): void {
        const program = this.allOrbitsProgram;
        if (!program || this.allOrbitMeshes.length === 0) return;

        const currentGmst = gstime(new Date(this.simulationTime));
        this.gl.useProgram(program);
        this.bindings.setUniform1i(program, "u_isGlobe", view.mode === "globe" ? 1 : 0);
        this.bindings.setUniform1f(program, "u_globeGmst", currentGmst);
        this.bindings.setUniformMatrix3fv(program, "u_rotation", view.rotation);
        this.bindings.setUniform2f(program, "u_globeScale", view.globeScaleX, view.globeScaleY);
        this.bindings.setUniform2f(program, "u_mapScale", view.mapScaleX, view.mapScaleY);
        this.bindings.setUniform2f(program, "u_center", view.centerLongitude, 0);
        this.bindings.setUniform2f(
            program,
            "u_centerOffset",
            view.centerOffsetClipX,
            view.centerOffsetClipY
        );
        this.bindings.setUniform1f(program, "u_centerMercatorY", view.centerMercatorY);
        this.bindings.setUniform2f(program, "u_viewportSize", view.width, view.height);
        this.bindings.setUniform1i(program, "u_satelliteColors", 0);
        this.bindings.setUniform1i(program, "u_colorTextureWidth", this.satelliteColorTextureWidth);
        this.bindings.setUniform1i(program, "u_colorizeEnabled", this.colorizeEnabled ? 1 : 0);
        this.bindings.setUniform1i(
            program,
            "u_previousSelectedCatalogIndex",
            this.previousSelectedOrbitCatalogIndex ?? -1
        );
        this.bindings.setUniform1i(
            program,
            "u_selectedCatalogIndex",
            this.selectedSatelliteCatalogIndex ?? -1
        );
        this.bindings.setUniform1f(
            program,
            "u_selectionTransition",
            smoothstep(
                clamp(
                    (time - this.orbitSelectionTransitionStartedAt) /
                        ALL_ORBIT_SELECTION_TRANSITION_DURATION_MS,
                    0,
                    1
                )
            )
        );

        this.gl.activeTexture(this.gl.TEXTURE0);
        this.gl.bindTexture(this.gl.TEXTURE_2D, this.satelliteColorTexture);
        this.gl.enable(this.gl.BLEND);
        this.gl.blendFunc(this.gl.SRC_ALPHA, this.gl.ONE_MINUS_SRC_ALPHA);
        for (const mesh of this.allOrbitMeshes) {
            if (mesh.indexCount === 0) continue;
            this.bindings.setUniform1f(
                program,
                "u_revealProgress",
                clamp((time - mesh.revealStartedAt) / ALL_ORBIT_REVEAL_DURATION_MS, 0, 1)
            );
            const batchGmst = gstime(new Date(mesh.batch.sampleTime));
            const gmstDelta = Math.atan2(
                Math.sin(currentGmst - batchGmst),
                Math.cos(currentGmst - batchGmst)
            );
            const longitudeShift = -gmstDelta;
            this.bindings.setUniform1f(program, "u_gmstDelta", gmstDelta);
            this.gl.bindVertexArray(mesh.vertexArray);
            const wrapOffsets =
                view.mode === "globe"
                    ? [0]
                    : getOrbitWrapOffsetsForLongitudeRange(
                          view,
                          mesh.batch.minLongitude + longitudeShift,
                          mesh.batch.maxLongitude + longitudeShift
                      );
            for (const offset of wrapOffsets) {
                this.bindings.setUniform1f(program, "u_wrapOffset", offset);
                this.gl.drawElements(
                    this.gl.LINES,
                    mesh.indexCount,
                    this.gl.UNSIGNED_INT,
                    0
                );
            }
        }
        this.gl.disable(this.gl.BLEND);
        this.gl.bindVertexArray(null);
        this.gl.bindTexture(this.gl.TEXTURE_2D, null);
    }

    /**
     * Draws markers.
     */
    public drawMarkers(view: MapCameraView): void {
        const orbitDrivenIndex = this.getOrbitDrivenSatelliteIndex();
        if (orbitDrivenIndex < 0) {
            this.drawSatellitePoints(view, 0, this.satelliteCount, undefined, true);
            return;
        }

        const orbitDrivenOrderPosition = this.satelliteDrawOrderPositions[orbitDrivenIndex] ?? -1;
        if (orbitDrivenOrderPosition < 0) return;
        this.drawSatellitePoints(view, 0, orbitDrivenOrderPosition, undefined, true);
        this.drawSatellitePoints(
            view,
            orbitDrivenOrderPosition + 1,
            this.satelliteCount - orbitDrivenOrderPosition - 1,
            undefined,
            true
        );
    }

    /**
     * Draws selected marker.
     */
    public drawSelectedMarker(view: MapCameraView): void {
        const catalogIndex = this.selectedSatelliteCatalogIndex;
        if (catalogIndex === null || this.hiddenSatelliteCatalogIndices.has(catalogIndex)) return;

        const satelliteIndex = findSatellitePositionIndex(
            this.satelliteCatalogIndices,
            catalogIndex
        );
        if (satelliteIndex < 0) return;

        const orbitPosition = this.getOrbitPosition(catalogIndex);
        if (orbitPosition) {
            this.drawSatellitePoints(view, satelliteIndex, 1, orbitPosition);
            return;
        }
        if (this.satelliteValidPositionMask[satelliteIndex] === 0) {
            return;
        }

        this.drawSatellitePoints(view, satelliteIndex, 1);
    }

    /**
     * Returns orbit driven satellite index.
     */
    private getOrbitDrivenSatelliteIndex(): number {
        const catalogIndex = this.selectedSatelliteCatalogIndex;
        if (catalogIndex === null || !this.getOrbitPosition(catalogIndex)) return -1;
        const satelliteIndex = findSatellitePositionIndex(
            this.satelliteCatalogIndices,
            catalogIndex
        );
        if (satelliteIndex < 0) return -1;
        return satelliteIndex;
    }

    /**
     * Draws satellite points.
     */
    private drawSatellitePoints(
        view: MapCameraView,
        first: number,
        count: number,
        positionOverride?: NonNullable<ReturnType<typeof interpolateSatelliteOrbitPosition>>,
        useDrawOrder = false
    ): void {
        const program = this.satelliteProgram;
        if (!program || count === 0) return;
        this.gl.useProgram(program);
        this.gl.activeTexture(this.gl.TEXTURE0);
        this.gl.bindTexture(
            this.gl.TEXTURE_2D,
            this.satelliteSamplesTextures[this.activeSatelliteSamplesTextureIndex]
        );
        this.bindings.setUniform1i(program, "u_satelliteSamples", 0);
        this.bindings.setUniform1i(
            program,
            "u_satellitesPerTextureRow",
            this.satelliteSamplesPerTextureRow
        );
        this.bindings.setUniform1i(
            program,
            "u_texelsPerSatellite",
            SATELLITE_POSITION_TEXTURE_TEXELS_PER_SATELLITE
        );
        this.bindings.setUniform1i(program, "u_sampleCount", SATELLITE_POSITION_SAMPLE_COUNT);
        this.bindings.setUniform1i(
            program,
            "u_positionOverrideIndex",
            positionOverride ? first : -1
        );
        this.bindings.setUniform4fComponents(
            program,
            "u_positionOverride",
            positionOverride?.globeX ?? 0,
            positionOverride?.globeY ?? 0,
            positionOverride?.globeZ ?? 0,
            positionOverride?.longitude ?? 0
        );
        this.bindings.setUniform1f(
            program,
            "u_positionOverrideMercatorY",
            positionOverride?.mercatorY ?? 0
        );
        this.bindings.setUniform1i(program, "u_isGlobe", view.mode === "globe" ? 1 : 0);
        this.bindings.setUniformMatrix3fv(program, "u_rotation", view.rotation);
        this.bindings.setUniform2f(program, "u_globeScale", view.globeScaleX, view.globeScaleY);
        this.bindings.setUniform2f(program, "u_mapScale", view.mapScaleX, view.mapScaleY);
        this.bindings.setUniform2f(
            program,
            "u_centerOffset",
            view.centerOffsetClipX,
            view.centerOffsetClipY
        );
        this.bindings.setUniform2f(program, "u_center", view.centerLongitude, view.centerLatitude);
        this.bindings.setUniform1f(program, "u_centerMercatorY", view.centerMercatorY);
        this.bindings.setUniform1f(
            program,
            "u_elapsedSinceSampleEpoch",
            this.simulationTime - this.satelliteSampleTime
        );
        this.bindings.setUniform1f(program, "u_pixelRatio", view.pixelRatio);
        this.bindings.setUniform1i(program, "u_hoveredSatelliteIndex", this.hoveredSatelliteIndex);
        this.bindings.setUniform1f(
            program,
            "u_hoverRingGap",
            view.pixelRatio * SATELLITE_HOVER_RING_GAP_CSS_PIXELS
        );
        this.bindings.setUniform1f(
            program,
            "u_hoverRingWidth",
            view.pixelRatio * SATELLITE_HOVER_RING_WIDTH_CSS_PIXELS
        );

        this.gl.bindVertexArray(this.satelliteVertexArray);
        this.gl.enable(this.gl.BLEND);
        this.gl.blendFunc(this.gl.SRC_ALPHA, this.gl.ONE_MINUS_SRC_ALPHA);
        for (const offset of view.mode === "globe" ? [0] : view.wrapOffsets) {
            this.bindings.setUniform1f(program, "u_wrapOffset", offset);
            if (useDrawOrder) {
                this.gl.drawElements(
                    this.gl.POINTS,
                    count,
                    this.gl.UNSIGNED_INT,
                    first * Uint32Array.BYTES_PER_ELEMENT
                );
            } else {
                this.gl.drawArrays(this.gl.POINTS, first, count);
            }
        }
        this.gl.disable(this.gl.BLEND);
        this.gl.bindVertexArray(null);
        this.gl.bindTexture(this.gl.TEXTURE_2D, null);
    }

    /**
     * Handles click.
     */
    public handleClick(view: MapCameraView, clientX: number, clientY: number): number | null {
        if (this.satelliteCount === 0) {
            this.onSatelliteClick(null);
            return null;
        }

        const markerIndex = this.updateHoveredSatellite(view, {
            clientX,
            clientY,
            applyHoverState: false
        });
        if (markerIndex < 0) {
            this.onSatelliteClick(null);
            return null;
        }

        const catalogIndex = this.satelliteCatalogIndices[markerIndex];
        this.onSatelliteClick(catalogIndex ?? null);
        return catalogIndex ?? null;
    }

    /**
     * Releases resources held by this object.
     */
    public destroy(): void {
        if (this.satelliteProgram) this.gl.deleteProgram(this.satelliteProgram);
        if (this.orbitProgram) this.gl.deleteProgram(this.orbitProgram);
        if (this.allOrbitsProgram) this.gl.deleteProgram(this.allOrbitsProgram);
        this.gl.deleteVertexArray(this.satelliteVertexArray);
        this.gl.deleteBuffer(this.satelliteDrawOrderBuffer);
        for (const texture of this.satelliteSamplesTextures) this.gl.deleteTexture(texture);
        this.gl.deleteBuffer(this.satelliteStateBuffer);
        this.gl.deleteBuffer(this.satelliteOpacityBuffer);
        this.gl.deleteBuffer(this.satelliteTimingBuffer);
        this.gl.deleteBuffer(this.satelliteColorBuffer);
        this.gl.deleteTexture(this.satelliteColorTexture);
        if (this.selectedOrbit) {
            this.gl.deleteVertexArray(this.selectedOrbit.vertexArray);
            this.gl.deleteBuffer(this.selectedOrbit.buffer);
        }
        this.deleteAllOrbitMeshes();
    }

    /**
     * Updates hovered satellite.
     */
    private updateHoveredSatellite(view: MapCameraView, options: HoverOptions = {}): number {
        const {
            clientX = this.pointerClientX,
            clientY = this.pointerClientY,
            applyHoverState = true,
            emphasizedOnly = true,
            hitRadiusCssPixels = SATELLITE_HOVER_HIT_RADIUS_CSS_PIXELS
        } = options;
        if (clientX === null || clientY === null || this.satelliteCount === 0) {
            if (applyHoverState) this.resetHover();
            return -1;
        }

        const now = performance.now();
        if (applyHoverState) {
            if (
                !this.hoverCheckPending &&
                now - this.lastHoverCheckTime < SATELLITE_HOVER_CHECK_INTERVAL_MS
            ) {
                return this.hoveredSatelliteIndex;
            }
            this.lastHoverCheckTime = now;
            this.hoverCheckPending = false;
        }

        const bounds = this.canvasBounds();
        const pixelRatioX = view.width / Math.max(bounds.width, 1);
        const pixelRatioY = view.height / Math.max(bounds.height, 1);
        const pointerX = (clientX - bounds.left) * pixelRatioX;
        const pointerY = (clientY - bounds.top) * pixelRatioY;
        if (pointerX < 0 || pointerX > view.width || pointerY < 0 || pointerY > view.height) {
            if (applyHoverState) this.resetHover();
            return -1;
        }

        const hitRadiusSquared = hitRadiusCssPixels ** 2;
        let nearestIndex = -1;
        let nearestDistanceSquared = hitRadiusSquared;

        for (let index = 0; index < this.satelliteCount; index += 1) {
            const offset = index * SATELLITE_POSITION_STRIDE;
            const catalogIndex = this.satelliteCatalogIndices[index];
            if (this.hiddenSatelliteCatalogIndices.has(catalogIndex)) continue;
            const orbitPosition =
                catalogIndex === this.selectedSatelliteCatalogIndex
                    ? this.getOrbitPosition(catalogIndex)
                    : null;
            if (this.satelliteValidPositionMask[index] === 0 && !orbitPosition) continue;
            if (emphasizedOnly && this.satelliteState[index * SATELLITE_STATE_STRIDE] < 0.5) {
                continue;
            }
            const position =
                orbitPosition ??
                interpolateSatellitePosition(
                    this.satellitePositions,
                    offset,
                    this.getSatellitePositionProgress(index)
                );
            let screenX: number;
            let screenY: number;

            if (view.mode === "globe") {
                const worldX = position.globeX;
                const worldY = position.globeY;
                const worldZ = position.globeZ;
                const rotation = view.rotation;
                const viewX = rotation[0] * worldX + rotation[3] * worldY + rotation[6] * worldZ;
                const viewY = rotation[1] * worldX + rotation[4] * worldY + rotation[7] * worldZ;
                const viewZ = rotation[2] * worldX + rotation[5] * worldY + rotation[8] * worldZ;
                const projectedRadiusSquared = viewX ** 2 + viewY ** 2;
                const outsideEarthSilhouette = projectedRadiusSquared > 1;
                const inFrontOfEarth =
                    viewZ >= Math.sqrt(Math.max(0, 1 - projectedRadiusSquared)) - 0.0001;
                if (!outsideEarthSilhouette && !inFrontOfEarth) continue;

                screenX =
                    (viewX * view.globeScaleX * view.width) / 2 +
                    view.width / 2 +
                    view.centerOffsetX;
                screenY =
                    view.height / 2 -
                    (viewY * view.globeScaleY * view.height) / 2 -
                    view.centerOffsetY;
            } else {
                const mapX = position.longitude;
                const mapY = position.mercatorY;
                let closestWrapDistanceSquared = Number.POSITIVE_INFINITY;
                let closestWrapX = 0;
                let closestWrapY = 0;

                for (const wrapOffset of view.wrapOffsets) {
                    const relativeLongitude = mapX + wrapOffset - view.centerLongitude;
                    const wrappedX =
                        (relativeLongitude * view.mapScaleX * view.width) / 2 +
                        view.width / 2 +
                        view.centerOffsetX;
                    const wrappedY =
                        view.height / 2 -
                        ((mapY - view.centerMercatorY) * view.mapScaleY * view.height) / 2 -
                        view.centerOffsetY;
                    if (
                        wrappedX < 0 ||
                        wrappedX > view.width ||
                        wrappedY < 0 ||
                        wrappedY > view.height
                    ) {
                        continue;
                    }
                    const wrapDistanceSquared =
                        ((wrappedX - pointerX) / pixelRatioX) ** 2 +
                        ((wrappedY - pointerY) / pixelRatioY) ** 2;
                    if (wrapDistanceSquared < closestWrapDistanceSquared) {
                        closestWrapDistanceSquared = wrapDistanceSquared;
                        closestWrapX = wrappedX;
                        closestWrapY = wrappedY;
                    }
                }

                if (!Number.isFinite(closestWrapDistanceSquared)) continue;
                screenX = closestWrapX;
                screenY = closestWrapY;
            }

            const distanceSquared =
                ((screenX - pointerX) / pixelRatioX) ** 2 +
                ((screenY - pointerY) / pixelRatioY) ** 2;
            if (distanceSquared < nearestDistanceSquared) {
                nearestIndex = index;
                nearestDistanceSquared = distanceSquared;
            }
        }

        if (!applyHoverState) return nearestIndex;
        if (this.hoveredSatelliteIndex !== nearestIndex) {
            this.hoveredSatelliteIndex = nearestIndex;
        }
        return nearestIndex;
    }

    /**
     * Advances appearance.
     */
    private advanceAppearance(time: number): void {
        const elapsed = Math.max(0, time - this.lastSatelliteAppearanceFrameTime);
        this.lastSatelliteAppearanceFrameTime = time;
        if (elapsed === 0 || this.satelliteCount === 0 || !this.appearanceAnimationActive) return;

        const blend = 1 - Math.exp(-elapsed / SATELLITE_APPEARANCE_SMOOTHING_MS);
        const changedIndices: number[] = [];
        const changedPointSizeIndices: number[] = [];
        let cursor = 0;
        while (cursor < this.appearanceAnimationIndices.length) {
            const index = this.appearanceAnimationIndices[cursor];
            if (index === undefined) break;
            const stateOffset = index * SATELLITE_STATE_STRIDE;
            const isEmphasized = this.satelliteState[stateOffset] > 0.5;
            const isSelected = this.satelliteState[stateOffset + 2] > 0.5;
            const targetOpacity = this.getOpacity(isSelected, isEmphasized);
            const targetPointSize = this.satelliteTargetPointSizes[index];
            const currentOpacity = this.satelliteOpacities[index];
            const remainingOpacity = targetOpacity - currentOpacity;
            const nextOpacity =
                Math.abs(remainingOpacity) < 0.002
                    ? targetOpacity
                    : currentOpacity + remainingOpacity * blend;
            const currentPointSize = this.satelliteState[stateOffset + 1];
            const remainingPointSize = targetPointSize - currentPointSize;
            const nextPointSize =
                Math.abs(remainingPointSize) < 0.002
                    ? targetPointSize
                    : currentPointSize + remainingPointSize * blend;
            if (nextOpacity !== currentOpacity) {
                this.satelliteOpacities[index] = nextOpacity;
                changedIndices.push(index);
            }
            if (nextPointSize !== currentPointSize) {
                this.satelliteState[stateOffset + 1] = nextPointSize;
                changedPointSizeIndices.push(index);
            }

            if (
                Math.abs(targetOpacity - nextOpacity) < 0.002 &&
                Math.abs(targetPointSize - nextPointSize) < 0.002
            ) {
                this.satelliteOpacities[index] = targetOpacity;
                this.satelliteState[stateOffset + 1] = targetPointSize;
                this.appearanceAnimationMask[index] = 0;
                const lastIndex = this.appearanceAnimationIndices.pop();
                if (cursor < this.appearanceAnimationIndices.length && lastIndex !== undefined) {
                    this.appearanceAnimationIndices[cursor] = lastIndex;
                }
            } else {
                cursor += 1;
            }
        }

        this.appearanceAnimationActive = this.appearanceAnimationIndices.length > 0;
        if (changedIndices.length === 0 && changedPointSizeIndices.length === 0) return;

        if (changedPointSizeIndices.length > 0) {
            this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.satelliteStateBuffer);
            if (changedPointSizeIndices.length <= 16) {
                for (const index of changedPointSizeIndices) {
                    const stateOffset = index * SATELLITE_STATE_STRIDE + 1;
                    this.gl.bufferSubData(
                        this.gl.ARRAY_BUFFER,
                        stateOffset * Float32Array.BYTES_PER_ELEMENT,
                        this.satelliteState.subarray(stateOffset, stateOffset + 1)
                    );
                }
            } else {
                this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.satelliteState);
            }
        }

        if (changedIndices.length > 0) {
            this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.satelliteOpacityBuffer);
        }
        if (changedIndices.length > 0 && changedIndices.length <= 16) {
            for (const index of changedIndices) {
                this.gl.bufferSubData(
                    this.gl.ARRAY_BUFFER,
                    index * Float32Array.BYTES_PER_ELEMENT,
                    this.satelliteOpacities.subarray(index, index + 1)
                );
            }
        } else if (changedIndices.length > 16) {
            this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.satelliteOpacities);
        }
    }

    /**
     * Queues appearance animation.
     */
    private queueAppearanceAnimation(index: number): void {
        if (index < 0 || index >= this.satelliteCount) return;
        if (this.appearanceAnimationMask.length !== this.satelliteCount) {
            this.resetAppearanceAnimations(this.satelliteCount);
        }
        if (this.appearanceAnimationMask[index]) return;
        this.appearanceAnimationMask[index] = 1;
        this.appearanceAnimationIndices.push(index);
        this.appearanceAnimationActive = true;
    }

    /**
     * Resets appearance animations.
     */
    private resetAppearanceAnimations(satelliteCount: number): void {
        this.appearanceAnimationIndices = [];
        this.appearanceAnimationMask = new Uint8Array(satelliteCount);
        this.appearanceAnimationActive = false;
    }

    /**
     * Returns opacity.
     */
    private getOpacity(isSelected: boolean, isEmphasized: boolean): number {
        return getSatelliteParticleAppearance(isSelected, isEmphasized).opacity;
    }

    /**
     * Returns point size.
     */
    private getPointSize(isSelected: boolean, isEmphasized: boolean): number {
        return getSatelliteParticleAppearance(isSelected, isEmphasized).pointSizeCssPixels;
    }

    /**
     * Resets hover.
     */
    private resetHover(): void {
        this.hoveredSatelliteIndex = -1;
        this.lastHoverCheckTime = 0;
        this.hoverCheckPending = false;
    }

    /**
     * Uploads satellite timings.
     */
    private uploadSatelliteTimings(
        timings: Float32Array<ArrayBufferLike>,
        satelliteCount: number,
        byteOffset = 0
    ): void {
        const requiredByteLength = this.satelliteCount * 2 * Float32Array.BYTES_PER_ELEMENT;
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.satelliteTimingBuffer);
        if (requiredByteLength > this.satelliteTimingBufferCapacityBytes) {
            this.satelliteTimingBufferCapacityBytes = requiredByteLength;
            this.gl.bufferData(this.gl.ARRAY_BUFFER, requiredByteLength, this.gl.DYNAMIC_DRAW);
        }
        if (satelliteCount > 0) {
            this.gl.bufferSubData(this.gl.ARRAY_BUFFER, byteOffset, timings);
        }
    }

    /**
     * Uploads satellite position texture chunk.
     */
    private uploadSatellitePositionTextureChunk(
        positions: Float32Array<ArrayBufferLike>,
        start: number,
        satelliteCount: number
    ): void {
        const textureIndex = this.activeSatelliteSamplesTextureIndex;
        const texture = this.satelliteSamplesTextures[textureIndex];
        // A snapshot allocates and initializes the active texture before any chunks arrive.
        this.gl.activeTexture(this.gl.TEXTURE0);
        this.gl.bindTexture(this.gl.TEXTURE_2D, texture);

        let sourceSatelliteOffset = 0;
        let destinationSatellite = start;
        while (sourceSatelliteOffset < satelliteCount) {
            const textureRow = Math.floor(
                destinationSatellite / this.satelliteSamplesPerTextureRow
            );
            const firstSatelliteInRow =
                destinationSatellite - textureRow * this.satelliteSamplesPerTextureRow;
            const satellitesInRow = Math.min(
                satelliteCount - sourceSatelliteOffset,
                this.satelliteSamplesPerTextureRow - firstSatelliteInRow
            );
            const firstFloat = sourceSatelliteOffset * SATELLITE_POSITION_STRIDE;
            const lastFloat = (sourceSatelliteOffset + satellitesInRow) * SATELLITE_POSITION_STRIDE;
            this.gl.texSubImage2D(
                this.gl.TEXTURE_2D,
                0,
                firstSatelliteInRow * SATELLITE_POSITION_TEXTURE_TEXELS_PER_SATELLITE,
                textureRow,
                satellitesInRow * SATELLITE_POSITION_TEXTURE_TEXELS_PER_SATELLITE,
                1,
                this.gl.RGBA,
                this.gl.FLOAT,
                positions.subarray(firstFloat, lastFloat)
            );
            sourceSatelliteOffset += satellitesInRow;
            destinationSatellite += satellitesInRow;
        }
        this.gl.bindTexture(this.gl.TEXTURE_2D, null);
    }

    /**
     * Uploads satellite position texture.
     */
    private uploadSatellitePositionTexture(
        positions: Float32Array<ArrayBufferLike>,
        satelliteCount: number
    ): void {
        const activeRows = Math.ceil(satelliteCount / this.satelliteSamplesPerTextureRow);
        const textureIndex = (this.activeSatelliteSamplesTextureIndex + 1) % 2;
        const texture = this.satelliteSamplesTextures[textureIndex];
        this.gl.activeTexture(this.gl.TEXTURE0);
        this.gl.bindTexture(this.gl.TEXTURE_2D, texture);

        const needsAllocation =
            activeRows > this.satelliteSamplesTextureHeightCapacity[textureIndex];
        const uploadRows = needsAllocation
            ? Math.min(this.maxTextureSize, 2 ** Math.ceil(Math.log2(activeRows)))
            : activeRows;
        const uploadFloatCount = this.satelliteSamplesTextureWidth * uploadRows * 4;
        let uploadPositions: Float32Array<ArrayBufferLike>;
        if (positions.length === uploadFloatCount) {
            uploadPositions = positions;
        } else {
            if (this.satelliteSamplesTextureUploadBuffer.length < uploadFloatCount) {
                this.satelliteSamplesTextureUploadBuffer = new Float32Array(uploadFloatCount);
            }
            uploadPositions = this.satelliteSamplesTextureUploadBuffer.subarray(
                0,
                uploadFloatCount
            );
            uploadPositions.fill(0);
            uploadPositions.set(positions);
        }

        if (needsAllocation) {
            this.gl.texImage2D(
                this.gl.TEXTURE_2D,
                0,
                this.gl.RGBA32F,
                this.satelliteSamplesTextureWidth,
                uploadRows,
                0,
                this.gl.RGBA,
                this.gl.FLOAT,
                uploadPositions
            );
            this.satelliteSamplesTextureHeightCapacity[textureIndex] = uploadRows;
        } else {
            this.gl.texSubImage2D(
                this.gl.TEXTURE_2D,
                0,
                0,
                0,
                this.satelliteSamplesTextureWidth,
                uploadRows,
                this.gl.RGBA,
                this.gl.FLOAT,
                uploadPositions
            );
        }
        this.gl.bindTexture(this.gl.TEXTURE_2D, null);
        this.activeSatelliteSamplesTextureIndex = textureIndex;
    }

    /**
     * Creates satellite resources.
     */
    private createSatelliteResources(): {
        vertexArray: WebGLVertexArrayObject;
        drawOrderBuffer: WebGLBuffer;
        samplesTextures: [WebGLTexture, WebGLTexture];
        stateBuffer: WebGLBuffer;
        opacityBuffer: WebGLBuffer;
        timingBuffer: WebGLBuffer;
        colorBuffer: WebGLBuffer;
    } {
        const vertexArray = this.gl.createVertexArray();
        const firstSamplesTexture = this.gl.createTexture();
        const secondSamplesTexture = this.gl.createTexture();
        const drawOrderBuffer = this.gl.createBuffer();
        const stateBuffer = this.gl.createBuffer();
        const opacityBuffer = this.gl.createBuffer();
        const timingBuffer = this.gl.createBuffer();
        const colorBuffer = this.gl.createBuffer();
        if (
            !vertexArray ||
            !firstSamplesTexture ||
            !secondSamplesTexture ||
            !drawOrderBuffer ||
            !stateBuffer ||
            !opacityBuffer ||
            !timingBuffer ||
            !colorBuffer
        ) {
            if (vertexArray) this.gl.deleteVertexArray(vertexArray);
            if (firstSamplesTexture) this.gl.deleteTexture(firstSamplesTexture);
            if (secondSamplesTexture) this.gl.deleteTexture(secondSamplesTexture);
            if (drawOrderBuffer) this.gl.deleteBuffer(drawOrderBuffer);
            if (stateBuffer) this.gl.deleteBuffer(stateBuffer);
            if (opacityBuffer) this.gl.deleteBuffer(opacityBuffer);
            if (timingBuffer) this.gl.deleteBuffer(timingBuffer);
            if (colorBuffer) this.gl.deleteBuffer(colorBuffer);
            throw new Error("Could not allocate the WebGL2 satellite marker resources.");
        }

        this.gl.activeTexture(this.gl.TEXTURE0);
        const samplesTextures: [WebGLTexture, WebGLTexture] = [
            firstSamplesTexture,
            secondSamplesTexture
        ];
        for (const texture of samplesTextures) {
            this.gl.bindTexture(this.gl.TEXTURE_2D, texture);
            this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MIN_FILTER, this.gl.NEAREST);
            this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MAG_FILTER, this.gl.NEAREST);
            this.gl.texParameteri(
                this.gl.TEXTURE_2D,
                this.gl.TEXTURE_WRAP_S,
                this.gl.CLAMP_TO_EDGE
            );
            this.gl.texParameteri(
                this.gl.TEXTURE_2D,
                this.gl.TEXTURE_WRAP_T,
                this.gl.CLAMP_TO_EDGE
            );
        }
        this.gl.bindTexture(this.gl.TEXTURE_2D, null);

        this.gl.bindVertexArray(vertexArray);
        this.gl.bindBuffer(this.gl.ELEMENT_ARRAY_BUFFER, drawOrderBuffer);
        this.gl.bufferData(this.gl.ELEMENT_ARRAY_BUFFER, 0, this.gl.DYNAMIC_DRAW);
        const bytesPerFloat = Float32Array.BYTES_PER_ELEMENT;
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, stateBuffer);
        this.gl.bufferData(this.gl.ARRAY_BUFFER, 0, this.gl.DYNAMIC_DRAW);
        const stateStride = SATELLITE_STATE_STRIDE * bytesPerFloat;
        this.configureSatelliteAttribute(0, 4, 0, stateStride);
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, opacityBuffer);
        this.gl.bufferData(this.gl.ARRAY_BUFFER, 0, this.gl.DYNAMIC_DRAW);
        this.configureSatelliteAttribute(1, 1, 0, bytesPerFloat);
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, timingBuffer);
        this.gl.bufferData(this.gl.ARRAY_BUFFER, 0, this.gl.DYNAMIC_DRAW);
        this.configureSatelliteAttribute(2, 2, 0, 2 * bytesPerFloat);
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, colorBuffer);
        this.gl.bufferData(this.gl.ARRAY_BUFFER, 0, this.gl.DYNAMIC_DRAW);
        this.gl.enableVertexAttribArray(3);
        this.gl.vertexAttribPointer(3, 3, this.gl.UNSIGNED_BYTE, true, 3, 0);
        this.gl.bindVertexArray(null);
        return {
            vertexArray,
            drawOrderBuffer,
            samplesTextures,
            stateBuffer,
            opacityBuffer,
            timingBuffer,
            colorBuffer
        };
    }

    /**
     * Configures satellite attribute.
     */
    private configureSatelliteAttribute(
        location: number,
        size: number,
        offset: number,
        stride: number
    ): void {
        this.gl.enableVertexAttribArray(location);
        this.gl.vertexAttribPointer(location, size, this.gl.FLOAT, false, stride, offset);
    }

    /**
     * Checks whether vas bounds is possible.
     */
    private canvasBounds(): DOMRect {
        // The canvas is only used by this layer for converting client points to buffer pixels.
        return this.canvas.getBoundingClientRect();
    }
}

/**
 * Creates orbit segment vertices.
 */
function createOrbitSegmentVertices(positions: Float32Array, reuse?: Float32Array): Float32Array {
    const pointCount = positions.length / SATELLITE_ORBIT_POSITION_STRIDE;
    const segmentCount = pointCount - 1;
    const requiredLength = segmentCount * ORBIT_QUAD_CORNERS.length * ORBIT_SEGMENT_VERTEX_STRIDE;
    const vertices = reuse?.length === requiredLength ? reuse : new Float32Array(requiredLength);
    return writeOrbitSegmentVertices(positions, vertices);
}

/**
 * Writes orbit segment vertices.
 */
function writeOrbitSegmentVertices(positions: Float32Array, vertices: Float32Array): Float32Array {
    const pointCount = positions.length / SATELLITE_ORBIT_POSITION_STRIDE;
    const segmentCount = pointCount - 1;
    let vertexOffset = 0;

    for (let segment = 0; segment < pointCount - 1; segment += 1) {
        const startOffset = segment * SATELLITE_ORBIT_POSITION_STRIDE;
        const endOffset = startOffset + SATELLITE_ORBIT_POSITION_STRIDE;
        for (const [endpoint, side] of ORBIT_QUAD_CORNERS) {
            for (let component = 0; component < SATELLITE_ORBIT_POSITION_STRIDE; component += 1) {
                vertices[vertexOffset + component] = positions[startOffset + component];
                vertices[vertexOffset + 5 + component] = positions[endOffset + component];
            }
            vertices[vertexOffset + 10] = endpoint;
            vertices[vertexOffset + 11] = side;
            vertices[vertexOffset + 12] = (segment + (endpoint === 1 ? 1 : 0)) / segmentCount;
            vertexOffset += ORBIT_SEGMENT_VERTEX_STRIDE;
        }
    }

    return vertices;
}

/**
 * Builds a render path beginning at the live satellite position for the active projection.
 */
function createOrbitPathPositions(
    orbit: SatelliteOrbit,
    simulationTime: number,
    mode: MapCameraView["mode"],
    revolutions: number,
    decayPrediction: SatelliteDecayPrediction | null,
    reuse?: Float32Array
): Float32Array {
    const pointCount = orbit.positions.length / SATELLITE_ORBIT_POSITION_STRIDE;
    const intervalCount = pointCount - 1;
    const revolutionIntervalCount = (intervalCount * orbit.periodMs) / orbit.durationMs;
    const startProgress = clamp((simulationTime - orbit.sampleTime) / orbit.durationMs, 0, 1);
    const startSampleProgress = startProgress * intervalCount;
    const availableFutureSampleProgress = Math.min(
        Math.min(orbit.revolutions, revolutions) * revolutionIntervalCount,
        intervalCount - startSampleProgress
    );
    const decayEndSampleProgress = decayPrediction
        ? ((decayPrediction.crossingTime - orbit.sampleTime) / orbit.durationMs) * intervalCount
        : Number.POSITIVE_INFINITY;
    const decayFutureSampleProgress = decayEndSampleProgress - startSampleProgress;
    const futureSampleProgress = Math.min(
        availableFutureSampleProgress,
        Math.max(0, decayFutureSampleProgress)
    );
    const pathEndsAtDecay =
        decayPrediction !== null &&
        decayFutureSampleProgress >= 0 &&
        decayFutureSampleProgress <= availableFutureSampleProgress;
    const pathSegmentCount = Math.ceil(futureSampleProgress);
    const extraMapSegment = futureSampleProgress > 0 && mode !== "globe" ? 1 : 0;
    const pathPointCount = pathSegmentCount + extraMapSegment + 1;
    const requiredLength = pathPointCount * SATELLITE_ORBIT_POSITION_STRIDE;
    const positions = reuse?.length === requiredLength ? reuse : new Float32Array(requiredLength);
    const outputSegmentCount = pathPointCount - 1;
    const sampleProgressStep =
        outputSegmentCount > 0 ? futureSampleProgress / outputSegmentCount : 0;
    const futureRevolutions =
        revolutionIntervalCount > 0 ? futureSampleProgress / revolutionIntervalCount : 0;
    let previousLongitude: number | null = null;
    const sampleDate = new Date(0);

    for (let point = 0; point < pathPointCount; point += 1) {
        // The buffered source window lets this path advance without wrapping its samples.
        const sampleProgress = Math.min(
            intervalCount,
            startSampleProgress + point * sampleProgressStep
        );
        const startSample = Math.floor(sampleProgress);
        const endSample = Math.min(startSample + 1, intervalCount);
        const interpolation = sampleProgress - startSample;
        const startOffset = startSample * SATELLITE_ORBIT_POSITION_STRIDE;
        const endOffset = endSample * SATELLITE_ORBIT_POSITION_STRIDE;
        const outputOffset = point * SATELLITE_ORBIT_POSITION_STRIDE;
        let eciX = interpolateOrbitComponent(
            orbit.positions,
            startOffset,
            endOffset,
            0,
            interpolation
        );
        let eciY = interpolateOrbitComponent(
            orbit.positions,
            startOffset,
            endOffset,
            1,
            interpolation
        );
        let eciZ = interpolateOrbitComponent(
            orbit.positions,
            startOffset,
            endOffset,
            2,
            interpolation
        );
        let longitude: number;
        let projectedLatitude: number;

        if (pathEndsAtDecay && point === pathPointCount - 1 && decayPrediction) {
            eciX = decayPrediction.impactPositionEciKm[0] / constants.earthRadius;
            eciY = decayPrediction.impactPositionEciKm[1] / constants.earthRadius;
            eciZ = decayPrediction.impactPositionEciKm[2] / constants.earthRadius;
            longitude = (decayPrediction.impactCenter[1] * Math.PI) / 180;
            projectedLatitude = mercatorY(decayPrediction.impactCenter[0]);
        } else if (point === 0) {
            // Match the marker's current interpolated map coordinates exactly.
            longitude = interpolateOrbitComponent(
                orbit.positions,
                startOffset,
                endOffset,
                3,
                interpolation
            );
            projectedLatitude = interpolateOrbitComponent(
                orbit.positions,
                startOffset,
                endOffset,
                4,
                interpolation
            );
        } else if (mode === "globe") {
            const sampleTime =
                simulationTime + (orbit.periodMs * futureRevolutions * point) / outputSegmentCount;
            sampleDate.setTime(sampleTime);
            const geodetic = eciToGeodetic(
                {
                    x: eciX * constants.earthRadius,
                    y: eciY * constants.earthRadius,
                    z: eciZ * constants.earthRadius
                },
                gstime(sampleDate)
            );
            longitude = geodetic.longitude;
            projectedLatitude = mercatorY((geodetic.latitude * 180) / Math.PI);
        } else {
            const sampleTime =
                simulationTime + (orbit.periodMs * futureRevolutions * point) / outputSegmentCount;
            sampleDate.setTime(sampleTime);
            const earthFixed = eciToEcf(
                {
                    x: eciX * constants.earthRadius,
                    y: eciY * constants.earthRadius,
                    z: eciZ * constants.earthRadius
                },
                gstime(sampleDate)
            );
            const mapPosition = earthFixedToMercator(earthFixed.x, earthFixed.y, earthFixed.z);
            longitude = mapPosition.longitude;
            projectedLatitude = mapPosition.mercatorY;
        }

        if (previousLongitude !== null) {
            while (longitude - previousLongitude > Math.PI) longitude -= Math.PI * 2;
            while (longitude - previousLongitude < -Math.PI) longitude += Math.PI * 2;
        }

        positions[outputOffset] = eciX;
        positions[outputOffset + 1] = eciY;
        positions[outputOffset + 2] = eciZ;
        positions[outputOffset + 3] = longitude;
        positions[outputOffset + 4] = projectedLatitude;
        previousLongitude = longitude;
    }

    return positions;
}

/**
 * Select world copies that put the unwrapped ground track inside the visible map.
 */
function getOrbitWrapOffsets(view: MapCameraView, positions: Float32Array): number[] {
    const pointCount = positions.length / SATELLITE_ORBIT_POSITION_STRIDE;
    if (pointCount === 0) return [];

    let minLongitude = Number.POSITIVE_INFINITY;
    let maxLongitude = Number.NEGATIVE_INFINITY;
    for (let point = 0; point < pointCount; point += 1) {
        const longitude = positions[point * SATELLITE_ORBIT_POSITION_STRIDE + 3];
        minLongitude = Math.min(minLongitude, longitude);
        maxLongitude = Math.max(maxLongitude, longitude);
    }

    return getOrbitWrapOffsetsForLongitudeRange(view, minLongitude, maxLongitude);
}

function getOrbitWrapOffsetsForLongitudeRange(
    view: MapCameraView,
    minLongitude: number,
    maxLongitude: number
): number[] {
    const minVisibleRelativeLongitude = (-1 - view.centerOffsetClipX) / view.mapScaleX;
    const maxVisibleRelativeLongitude = (1 - view.centerOffsetClipX) / view.mapScaleX;
    const firstWrap = Math.ceil(
        (view.centerLongitude + minVisibleRelativeLongitude - maxLongitude) / (2 * Math.PI)
    );
    const lastWrap = Math.floor(
        (view.centerLongitude + maxVisibleRelativeLongitude - minLongitude) / (2 * Math.PI)
    );
    const offsets: number[] = [];
    for (let wrap = firstWrap; wrap <= lastWrap; wrap += 1) {
        offsets.push(wrap * 2 * Math.PI);
    }
    return offsets;
}

/**
 * Interpolates orbit component.
 */
function interpolateOrbitComponent(
    positions: Float32Array<ArrayBufferLike>,
    startOffset: number,
    endOffset: number,
    component: number,
    progress: number
): number {
    const start = positions[startOffset + component];
    return start + (positions[endOffset + component] - start) * progress;
}

/**
 * Applies smoothstep interpolation to a normalized value.
 */
function smoothstep(value: number): number {
    const clampedValue = clamp(value, 0, 1);
    return clampedValue * clampedValue * (3 - 2 * clampedValue);
}

function sameNumberSet(first: ReadonlySet<number>, second: ReadonlySet<number>): boolean {
    if (first.size !== second.size) return false;
    for (const value of first) {
        if (!second.has(value)) return false;
    }
    return true;
}
