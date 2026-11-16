import {
    SATELLITE_ORBIT_POSITION_STRIDE,
    SATELLITE_POSITION_STRIDE,
    type SatelliteOrbit,
    type SatellitePositionSnapshot
} from "../orbit/satellite-position.model";
import type { MapShaderSources } from "../assets/map-assets.model";
import { clamp, type MapCameraView } from "./map-camera";
import { WebGLBindings } from "./webgl-bindings";
import { createShaderProgram } from "./shader-program";

/** CONSTANTS */
const ACTIVE_SATELLITE_POINT_SIZE_CSS_PIXELS = 10;
const SELECTED_SATELLITE_POINT_SIZE_CSS_PIXELS = 2.5;
const UNSELECTED_SATELLITE_POINT_SIZE_CSS_PIXELS = 2.5;
const UNSELECTED_SATELLITE_OPACITY = 0.45;
const SELECTED_SATELLITE_OPACITY = 0.85;
const HOVERED_SATELLITE_OPACITY = 1;
const SATELLITE_APPEARANCE_SMOOTHING_MS = 200;
const SATELLITE_HOVER_HIT_RADIUS_CSS_PIXELS = 15;
const SATELLITE_HOVER_RING_GAP_CSS_PIXELS = 4;
const SATELLITE_HOVER_RING_WIDTH_CSS_PIXELS = 2;
const SATELLITE_HOVER_DELAY_MS = 30;
const SATELLITE_RENDER_STRIDE = SATELLITE_POSITION_STRIDE + 4;
const SELECTED_ORBIT_LINE_WIDTH_CSS_PIXELS = 3.5;
const SELECTED_ORBIT_REVEAL_DURATION_MS = 800;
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

interface OrbitMesh {
    buffer: WebGLBuffer;
    vertexArray: WebGLVertexArrayObject;
    vertexCount: number;
    progressStep: number;
    catalogIndex: number;
}

interface HoverOptions {
    clientX?: number | null;
    clientY?: number | null;
    applyHoverDelay?: boolean;
    selectedOnly?: boolean;
    hitRadiusCssPixels?: number;
}

/** Owns satellite and selected-orbit GPU resources, drawing, and picking. */
export class SatelliteLayer {
    /** GPU RESOURCES */
    private satelliteProgram?: WebGLProgram;
    private orbitProgram?: WebGLProgram;
    private readonly satelliteVertexArray: WebGLVertexArrayObject;
    private readonly satellitePositionBuffer: WebGLBuffer;

    /** SATELLITE STATE */
    private selectedOrbit?: OrbitMesh;
    private selectedOrbitRevealStartedAt = 0;
    private satelliteCount = 0;
    private satellitePositions = new Float32Array(0);
    private satelliteSearchResultMask: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
    private satelliteCatalogIndices: Uint32Array<ArrayBufferLike> = new Uint32Array(0);
    private activeSatelliteCatalogIndex: number | null = null;
    private lastSatelliteAppearanceFrameTime = 0;
    private satelliteBufferCapacityBytes = 0;
    private satelliteSampleTime = 0;
    private satelliteSampleDurationMs = 1000;

    /** HOVER STATE */
    private hoveredSatelliteIndex = -1;
    private hoverCandidateIndex = -1;
    private hoverCandidateStartedAt = 0;
    private pointerClientX: number | null = null;
    private pointerClientY: number | null = null;

    /** DEPENDENCIES */
    constructor(
        private readonly gl: WebGL2RenderingContext,
        private readonly canvas: HTMLCanvasElement,
        private readonly bindings: WebGLBindings,
        private readonly onInvalidate: () => void,
        private readonly onSatelliteClick: (catalogIndex: number | null) => void
    ) {
        const resources = this.createSatelliteResources();
        this.satelliteVertexArray = resources.vertexArray;
        this.satellitePositionBuffer = resources.positionBuffer;
    }

    get isReady(): boolean {
        return Boolean(this.satelliteProgram && this.orbitProgram);
    }

    get hasSatellites(): boolean {
        return this.satelliteCount > 0;
    }

    get hasSelectedOrbit(): boolean {
        return this.selectedOrbit !== undefined;
    }

    loadAssets(shaders: MapShaderSources): void {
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
    }

    setPositions(snapshot: SatellitePositionSnapshot | null): void {
        if (!snapshot || snapshot.positions.length === 0) {
            this.satelliteCount = 0;
            this.satellitePositions = new Float32Array(0);
            this.satelliteSearchResultMask = new Uint8Array(0);
            this.satelliteCatalogIndices = new Uint32Array(0);
            this.resetHover();
            this.onInvalidate();
            return;
        }

        if (snapshot.positions.length % SATELLITE_POSITION_STRIDE !== 0) {
            console.error("Received an invalid satellite position buffer.");
            return;
        }

        const snapshotSatelliteCount = snapshot.positions.length / SATELLITE_POSITION_STRIDE;
        if (
            snapshot.searchResultMask &&
            snapshot.searchResultMask.length !== snapshotSatelliteCount
        ) {
            console.error("Received an invalid satellite search-result mask.");
            return;
        }
        if (snapshot.catalogIndices && snapshot.catalogIndices.length !== snapshotSatelliteCount) {
            console.error("Received an invalid satellite catalog-index buffer.");
            return;
        }

        const previousAppearanceByCatalogIndex = new Map<
            number,
            { opacity: number; pointSize: number }
        >();
        for (let index = 0; index < this.satelliteCount; index += 1) {
            const previousRenderOffset = index * SATELLITE_RENDER_STRIDE;
            previousAppearanceByCatalogIndex.set(this.satelliteCatalogIndices[index], {
                opacity:
                    this.satellitePositions[previousRenderOffset + SATELLITE_POSITION_STRIDE + 1],
                pointSize:
                    this.satellitePositions[previousRenderOffset + SATELLITE_POSITION_STRIDE + 2]
            });
        }

        const renderPositions = new Float32Array(snapshotSatelliteCount * SATELLITE_RENDER_STRIDE);
        for (let satellite = 0; satellite < snapshotSatelliteCount; satellite += 1) {
            const sourceOffset = satellite * SATELLITE_POSITION_STRIDE;
            const renderOffset = satellite * SATELLITE_RENDER_STRIDE;
            const catalogIndex = snapshot.catalogIndices?.[satellite] ?? satellite;
            const isActive = this.activeSatelliteCatalogIndex === catalogIndex;
            const isSelected =
                this.activeSatelliteCatalogIndex === null
                    ? (snapshot.searchResultMask?.[satellite] ?? 0)
                    : isActive
                      ? 1
                      : 0;
            const previousAppearance = previousAppearanceByCatalogIndex.get(catalogIndex);
            const targetPointSize = this.getPointSize(isActive, isSelected > 0.5);
            renderPositions.set(
                snapshot.positions.subarray(sourceOffset, sourceOffset + SATELLITE_POSITION_STRIDE),
                renderOffset
            );
            renderPositions[renderOffset + SATELLITE_POSITION_STRIDE] = isSelected;
            renderPositions[renderOffset + SATELLITE_POSITION_STRIDE + 1] =
                previousAppearance?.opacity ??
                (isSelected ? SELECTED_SATELLITE_OPACITY : UNSELECTED_SATELLITE_OPACITY);
            renderPositions[renderOffset + SATELLITE_POSITION_STRIDE + 2] =
                previousAppearance?.pointSize ?? targetPointSize;
            renderPositions[renderOffset + SATELLITE_POSITION_STRIDE + 3] = isActive ? 1 : 0;
        }

        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.satellitePositionBuffer);
        if (renderPositions.byteLength > this.satelliteBufferCapacityBytes) {
            this.satelliteBufferCapacityBytes = renderPositions.byteLength;
            this.gl.bufferData(
                this.gl.ARRAY_BUFFER,
                this.satelliteBufferCapacityBytes,
                this.gl.DYNAMIC_DRAW
            );
        }
        this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, renderPositions);
        this.satelliteCount = snapshotSatelliteCount;
        this.satellitePositions = renderPositions;
        this.satelliteSearchResultMask =
            snapshot.searchResultMask ?? new Uint8Array(snapshotSatelliteCount);
        this.satelliteCatalogIndices =
            snapshot.catalogIndices ??
            Uint32Array.from({ length: snapshotSatelliteCount }, (_, index) => index);
        this.satelliteSampleTime = snapshot.sampleTime;
        this.satelliteSampleDurationMs = snapshot.sampleDurationMs;
        this.onInvalidate();
    }

    setActiveCatalogIndex(catalogIndex: number | null): void {
        if (this.activeSatelliteCatalogIndex === catalogIndex) return;
        this.activeSatelliteCatalogIndex = catalogIndex;

        let selectionChanged = false;
        for (let index = 0; index < this.satelliteCount; index += 1) {
            const renderOffset = index * SATELLITE_RENDER_STRIDE;
            const isActive =
                catalogIndex !== null && this.satelliteCatalogIndices[index] === catalogIndex;
            const isSelected =
                catalogIndex === null
                    ? (this.satelliteSearchResultMask[index] ?? 0)
                    : isActive
                      ? 1
                      : 0;
            const selectedFlagOffset = renderOffset + SATELLITE_POSITION_STRIDE;
            const activeFlagOffset = selectedFlagOffset + 3;
            const activeFlag = isActive ? 1 : 0;
            if (
                this.satellitePositions[selectedFlagOffset] === isSelected &&
                this.satellitePositions[activeFlagOffset] === activeFlag
            ) {
                continue;
            }
            this.satellitePositions[selectedFlagOffset] = isSelected;
            this.satellitePositions[activeFlagOffset] = activeFlag;
            selectionChanged = true;
        }

        if (selectionChanged) {
            this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.satellitePositionBuffer);
            this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.satellitePositions);
        }
        this.onInvalidate();
    }

    setSelectedOrbit(orbit: SatelliteOrbit | null): void {
        const isSameSatellite =
            orbit !== null && this.selectedOrbit?.catalogIndex === orbit.catalogIndex;
        if (this.selectedOrbit) {
            this.gl.deleteVertexArray(this.selectedOrbit.vertexArray);
            this.gl.deleteBuffer(this.selectedOrbit.buffer);
        }
        this.selectedOrbit = undefined;
        if (!isSameSatellite) this.selectedOrbitRevealStartedAt = 0;

        if (
            orbit &&
            orbit.positions.length >= 3 * SATELLITE_ORBIT_POSITION_STRIDE &&
            orbit.positions.length % SATELLITE_ORBIT_POSITION_STRIDE === 0
        ) {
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

            const segmentVertices = createOrbitSegmentVertices(orbit.positions);
            this.gl.bindVertexArray(vertexArray);
            this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buffer);
            this.gl.bufferData(this.gl.ARRAY_BUFFER, segmentVertices, this.gl.STATIC_DRAW);
            const stride = ORBIT_SEGMENT_VERTEX_STRIDE * Float32Array.BYTES_PER_ELEMENT;
            const orbitAttributes: Array<{ name: string; size: number; offset: number }> = [
                { name: "a_startGlobe", size: 3, offset: 0 },
                { name: "a_startMap", size: 2, offset: 3 * Float32Array.BYTES_PER_ELEMENT },
                { name: "a_endGlobe", size: 3, offset: 5 * Float32Array.BYTES_PER_ELEMENT },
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
            this.selectedOrbit = {
                buffer,
                vertexArray,
                vertexCount: segmentVertices.length / ORBIT_SEGMENT_VERTEX_STRIDE,
                progressStep: 1 / (orbit.positions.length / SATELLITE_ORBIT_POSITION_STRIDE - 1),
                catalogIndex: orbit.catalogIndex
            };
            if (!isSameSatellite) this.selectedOrbitRevealStartedAt = performance.now();
        }

        this.onInvalidate();
    }

    setPointerPosition(clientX: number, clientY: number): void {
        this.pointerClientX = clientX;
        this.pointerClientY = clientY;
        this.onInvalidate();
    }

    getActiveScreenPosition(view: MapCameraView): { x: number; y: number } | null {
        if (this.activeSatelliteCatalogIndex === null) return null;
        const satelliteIndex = this.satelliteCatalogIndices.indexOf(
            this.activeSatelliteCatalogIndex
        );
        if (satelliteIndex < 0) return null;

        const offset = satelliteIndex * SATELLITE_RENDER_STRIDE;
        const progress = clamp(
            (Date.now() - this.satelliteSampleTime) / Math.max(this.satelliteSampleDurationMs, 1),
            0,
            1
        );

        if (view.mode === "globe") {
            const worldX =
                this.satellitePositions[offset] * (1 - progress) +
                this.satellitePositions[offset + 5] * progress;
            const worldY =
                this.satellitePositions[offset + 1] * (1 - progress) +
                this.satellitePositions[offset + 6] * progress;
            const worldZ =
                this.satellitePositions[offset + 2] * (1 - progress) +
                this.satellitePositions[offset + 7] * progress;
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

        const mapX =
            this.satellitePositions[offset + 3] * (1 - progress) +
            this.satellitePositions[offset + 8] * progress;
        const mapY =
            this.satellitePositions[offset + 4] * (1 - progress) +
            this.satellitePositions[offset + 9] * progress;
        let screenPosition: { x: number; y: number } | null = null;
        let closestCenterDistanceSquared = Number.POSITIVE_INFINITY;

        for (const wrapOffset of view.wrapOffsets) {
            const relativeLongitude = mapX + wrapOffset - view.centerLongitude;
            if (Math.abs(relativeLongitude) > Math.PI + 0.000001) continue;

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

    clearPointerPosition(): void {
        this.pointerClientX = null;
        this.pointerClientY = null;
        const shouldRedraw = this.hoveredSatelliteIndex >= 0 || this.hoverCandidateIndex >= 0;
        this.resetHover();
        if (shouldRedraw) this.onInvalidate();
    }

    prepareFrame(view: MapCameraView, time: number): void {
        this.updateHoveredSatellite(view);
        this.advanceAppearance(time);
    }

    drawOrbit(view: MapCameraView, time: number): void {
        const orbit = this.selectedOrbit;
        const program = this.orbitProgram;
        if (!orbit || !program) return;

        this.gl.useProgram(program);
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
        this.bindings.setUniform1f(
            program,
            "u_lineWidth",
            view.pixelRatio * SELECTED_ORBIT_LINE_WIDTH_CSS_PIXELS
        );

        this.gl.bindVertexArray(orbit.vertexArray);
        this.gl.enable(this.gl.BLEND);
        this.gl.blendFunc(this.gl.SRC_ALPHA, this.gl.ONE_MINUS_SRC_ALPHA);
        for (const offset of view.mode === "globe" ? [0] : view.wrapOffsets) {
            this.bindings.setUniform1f(program, "u_wrapOffset", offset);
            this.gl.drawArrays(this.gl.TRIANGLES, 0, orbit.vertexCount);
        }
        this.gl.disable(this.gl.BLEND);
        this.gl.bindVertexArray(null);
    }

    drawMarkers(view: MapCameraView): void {
        const program = this.satelliteProgram;
        if (!program || this.satelliteCount === 0) return;
        const progress = clamp(
            (Date.now() - this.satelliteSampleTime) / Math.max(this.satelliteSampleDurationMs, 1),
            0,
            1
        );

        this.gl.useProgram(program);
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
        this.bindings.setUniform1f(program, "u_progress", progress);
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
            this.gl.drawArrays(this.gl.POINTS, 0, this.satelliteCount);
        }
        this.gl.disable(this.gl.BLEND);
        this.gl.bindVertexArray(null);
    }

    handleClick(view: MapCameraView, clientX: number, clientY: number): void {
        if (this.satelliteCount === 0) {
            this.onSatelliteClick(null);
            return;
        }

        const markerIndex = this.updateHoveredSatellite(view, {
            clientX,
            clientY,
            applyHoverDelay: false,
            selectedOnly: false,
            hitRadiusCssPixels: SATELLITE_HOVER_HIT_RADIUS_CSS_PIXELS
        });
        if (markerIndex < 0) {
            this.onSatelliteClick(null);
            return;
        }

        const catalogIndex = this.satelliteCatalogIndices[markerIndex];
        if (
            this.activeSatelliteCatalogIndex !== null &&
            catalogIndex !== this.activeSatelliteCatalogIndex
        ) {
            this.onSatelliteClick(null);
            return;
        }
        // Only activate a satellite whose delayed selected-particle outline is visible.
        if (markerIndex !== this.hoveredSatelliteIndex) return;
        this.onSatelliteClick(catalogIndex ?? null);
    }

    destroy(): void {
        if (this.satelliteProgram) this.gl.deleteProgram(this.satelliteProgram);
        if (this.orbitProgram) this.gl.deleteProgram(this.orbitProgram);
        this.gl.deleteVertexArray(this.satelliteVertexArray);
        this.gl.deleteBuffer(this.satellitePositionBuffer);
        if (this.selectedOrbit) {
            this.gl.deleteVertexArray(this.selectedOrbit.vertexArray);
            this.gl.deleteBuffer(this.selectedOrbit.buffer);
        }
    }

    private updateHoveredSatellite(view: MapCameraView, options: HoverOptions = {}): number {
        const {
            clientX = this.pointerClientX,
            clientY = this.pointerClientY,
            applyHoverDelay = true,
            selectedOnly = true,
            hitRadiusCssPixels = SATELLITE_HOVER_HIT_RADIUS_CSS_PIXELS
        } = options;
        if (clientX === null || clientY === null || this.satelliteCount === 0) {
            if (applyHoverDelay) this.resetHover();
            return -1;
        }

        const bounds = this.canvasBounds();
        const pixelRatioX = view.width / Math.max(bounds.width, 1);
        const pixelRatioY = view.height / Math.max(bounds.height, 1);
        const pointerX = (clientX - bounds.left) * pixelRatioX;
        const pointerY = (clientY - bounds.top) * pixelRatioY;
        if (pointerX < 0 || pointerX > view.width || pointerY < 0 || pointerY > view.height) {
            if (applyHoverDelay) this.resetHover();
            return -1;
        }

        const progress = clamp(
            (Date.now() - this.satelliteSampleTime) / Math.max(this.satelliteSampleDurationMs, 1),
            0,
            1
        );
        const hitRadiusSquared = hitRadiusCssPixels ** 2;
        let nearestIndex = -1;
        let nearestDistanceSquared = hitRadiusSquared;

        for (let index = 0; index < this.satelliteCount; index += 1) {
            const offset = index * SATELLITE_RENDER_STRIDE;
            if (selectedOnly && this.satellitePositions[offset + SATELLITE_POSITION_STRIDE] < 0.5) {
                continue;
            }
            let screenX: number;
            let screenY: number;

            if (view.mode === "globe") {
                const worldX =
                    this.satellitePositions[offset] * (1 - progress) +
                    this.satellitePositions[offset + 5] * progress;
                const worldY =
                    this.satellitePositions[offset + 1] * (1 - progress) +
                    this.satellitePositions[offset + 6] * progress;
                const worldZ =
                    this.satellitePositions[offset + 2] * (1 - progress) +
                    this.satellitePositions[offset + 7] * progress;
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
                const mapX =
                    this.satellitePositions[offset + 3] * (1 - progress) +
                    this.satellitePositions[offset + 8] * progress;
                const mapY =
                    this.satellitePositions[offset + 4] * (1 - progress) +
                    this.satellitePositions[offset + 9] * progress;
                let closestWrapDistanceSquared = Number.POSITIVE_INFINITY;
                let closestWrapX = 0;
                let closestWrapY = 0;

                for (const wrapOffset of view.wrapOffsets) {
                    const relativeLongitude = mapX + wrapOffset - view.centerLongitude;
                    if (Math.abs(relativeLongitude) > Math.PI + 0.000001) continue;
                    const wrappedX =
                        (relativeLongitude * view.mapScaleX * view.width) / 2 +
                        view.width / 2 +
                        view.centerOffsetX;
                    const wrappedY =
                        view.height / 2 -
                        ((mapY - view.centerMercatorY) * view.mapScaleY * view.height) / 2 -
                        view.centerOffsetY;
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

        if (!applyHoverDelay) return nearestIndex;
        const now = performance.now();
        if (nearestIndex !== this.hoverCandidateIndex) {
            this.hoverCandidateIndex = nearestIndex;
            this.hoverCandidateStartedAt = now;
        }
        this.hoveredSatelliteIndex =
            nearestIndex >= 0 && now - this.hoverCandidateStartedAt >= SATELLITE_HOVER_DELAY_MS
                ? nearestIndex
                : -1;
        return nearestIndex;
    }

    private advanceAppearance(time: number): void {
        const elapsed = Math.max(0, time - this.lastSatelliteAppearanceFrameTime);
        this.lastSatelliteAppearanceFrameTime = time;
        if (elapsed === 0 || this.satelliteCount === 0) return;

        const blend = 1 - Math.exp(-elapsed / SATELLITE_APPEARANCE_SMOOTHING_MS);
        let appearanceChanged = false;
        for (let index = 0; index < this.satelliteCount; index += 1) {
            const renderOffset = index * SATELLITE_RENDER_STRIDE;
            const selectionOffset = renderOffset + SATELLITE_POSITION_STRIDE;
            const opacityOffset = selectionOffset + 1;
            const pointSizeOffset = selectionOffset + 2;
            const isSelected = this.satellitePositions[selectionOffset] > 0.5;
            const isActive =
                this.activeSatelliteCatalogIndex !== null &&
                this.satelliteCatalogIndices[index] === this.activeSatelliteCatalogIndex;
            const targetOpacity =
                index === this.hoveredSatelliteIndex
                    ? HOVERED_SATELLITE_OPACITY
                    : isSelected
                      ? SELECTED_SATELLITE_OPACITY
                      : UNSELECTED_SATELLITE_OPACITY;
            const targetPointSize = this.getPointSize(isActive, isSelected);
            const currentOpacity = this.satellitePositions[opacityOffset];
            const remainingOpacity = targetOpacity - currentOpacity;
            const nextOpacity =
                Math.abs(remainingOpacity) < 0.002
                    ? targetOpacity
                    : currentOpacity + remainingOpacity * blend;
            const currentPointSize = this.satellitePositions[pointSizeOffset];
            const remainingPointSize = targetPointSize - currentPointSize;
            const nextPointSize =
                Math.abs(remainingPointSize) < 0.01
                    ? targetPointSize
                    : currentPointSize + remainingPointSize * blend;
            if (nextOpacity === currentOpacity && nextPointSize === currentPointSize) continue;
            this.satellitePositions[opacityOffset] = nextOpacity;
            this.satellitePositions[pointSizeOffset] = nextPointSize;
            appearanceChanged = true;
        }

        if (!appearanceChanged) return;
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.satellitePositionBuffer);
        this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.satellitePositions);
    }

    private getPointSize(isActive: boolean, isSelected: boolean): number {
        if (isActive) return ACTIVE_SATELLITE_POINT_SIZE_CSS_PIXELS;
        return isSelected
            ? SELECTED_SATELLITE_POINT_SIZE_CSS_PIXELS
            : UNSELECTED_SATELLITE_POINT_SIZE_CSS_PIXELS;
    }

    private resetHover(): void {
        this.hoveredSatelliteIndex = -1;
        this.hoverCandidateIndex = -1;
        this.hoverCandidateStartedAt = 0;
    }

    private createSatelliteResources(): {
        vertexArray: WebGLVertexArrayObject;
        positionBuffer: WebGLBuffer;
    } {
        const vertexArray = this.gl.createVertexArray();
        const positionBuffer = this.gl.createBuffer();
        if (!vertexArray || !positionBuffer) {
            throw new Error("Could not allocate the WebGL2 satellite marker buffers.");
        }

        this.gl.bindVertexArray(vertexArray);
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, positionBuffer);
        this.gl.bufferData(this.gl.ARRAY_BUFFER, 0, this.gl.DYNAMIC_DRAW);
        this.configureSatelliteAttribute(0, 3, 0);
        this.configureSatelliteAttribute(1, 2, 3 * Float32Array.BYTES_PER_ELEMENT);
        this.configureSatelliteAttribute(2, 3, 5 * Float32Array.BYTES_PER_ELEMENT);
        this.configureSatelliteAttribute(3, 2, 8 * Float32Array.BYTES_PER_ELEMENT);
        this.configureSatelliteAttribute(
            4,
            1,
            SATELLITE_POSITION_STRIDE * Float32Array.BYTES_PER_ELEMENT
        );
        this.configureSatelliteAttribute(
            5,
            1,
            (SATELLITE_POSITION_STRIDE + 1) * Float32Array.BYTES_PER_ELEMENT
        );
        this.configureSatelliteAttribute(
            6,
            1,
            (SATELLITE_POSITION_STRIDE + 2) * Float32Array.BYTES_PER_ELEMENT
        );
        this.configureSatelliteAttribute(
            7,
            1,
            (SATELLITE_POSITION_STRIDE + 3) * Float32Array.BYTES_PER_ELEMENT
        );
        this.gl.bindVertexArray(null);
        return { vertexArray, positionBuffer };
    }

    private configureSatelliteAttribute(location: number, size: number, offset: number): void {
        this.gl.enableVertexAttribArray(location);
        this.gl.vertexAttribPointer(
            location,
            size,
            this.gl.FLOAT,
            false,
            SATELLITE_RENDER_STRIDE * Float32Array.BYTES_PER_ELEMENT,
            offset
        );
    }

    private canvasBounds(): DOMRect {
        // The canvas is only used by this layer for converting client points to buffer pixels.
        return this.canvas.getBoundingClientRect();
    }
}

function createOrbitSegmentVertices(positions: Float32Array): Float32Array {
    const pointCount = positions.length / SATELLITE_ORBIT_POSITION_STRIDE;
    const segmentCount = pointCount - 1;
    const vertices = new Float32Array(
        (pointCount - 1) * ORBIT_QUAD_CORNERS.length * ORBIT_SEGMENT_VERTEX_STRIDE
    );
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

function smoothstep(value: number): number {
    const clampedValue = clamp(value, 0, 1);
    return clampedValue * clampedValue * (3 - 2 * clampedValue);
}
