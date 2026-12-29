import type { MapAssets } from "../assets/map-assets.model";
import type { MapViewMode } from "../../models/map-view-mode";
import {
    SATELLITE_POSITION_STRIDE,
    type SatelliteOrbit,
    type SatelliteOrbitBatch,
    type SatellitePositionSnapshot,
    type SatellitePositionStreamEvent
} from "../orbit/satellite-position.model";
import {
    getSatellitePositionProgress,
    interpolateSatellitePosition
} from "../orbit/satellite-position-interpolation";
import { findSatellitePositionIndex } from "../orbit/satellite-position-index";
import { calculateSunDirection } from "../geometry/sun-direction";
import { latitudeFromMercatorY } from "../geometry/projection";
import { MapInputController } from "../input/map-input-controller";
import { createShaderProgram } from "./shader-program";
import { MapCamera, type GlobePoint } from "./map-camera";
import { MapSurfaceLayer } from "./map-surface-layer";
import { MapGridLayer } from "./map-grid-layer";
import { SatelliteLayer } from "./satellite-layer";
import { SatelliteCoverageLayer, type SatelliteCoveragePosition } from "./satellite-coverage-layer";
import type { SatelliteDecayPrediction } from "../../../satellite-decay/satellite-decay.model";
import {
    SATELLITE_DECAY_AREA_END_RADIUS_MULTIPLIER,
    SATELLITE_DECAY_AREA_RADIUS_KM,
    SATELLITE_DECAY_OUTLINE_OFFSET_KM
} from "../../../satellite-decay/satellite-decay.model";
import { SelectedSatelliteLabelLayer } from "./selected-satellite-label-layer";
import { MapLabelLayer } from "./map-label-layer";
import { UserLocationLayer } from "./user-location-layer";
import { SunLayer } from "./sun-layer";
import { WebGLBindings } from "./webgl-bindings";
import type { GPSCoordinates } from "../../../../core/models/geo/gps-coordinates.model";
import { getViewportCenterOffset } from "../../../../core/utils/viewport-center-offset";
import type {
    CameraGoToOptions,
    CameraPan,
    MapCameraState,
    MapCoordinate,
    MapRendererPort
} from "../../state/map-api";
export type { MapViewMode } from "../../models/map-view-mode";

const BACKGROUND_COLOR: [number, number, number, number] = [0.0, 0.0, 0.0, 1];
const SATELLITE_DECAY_AREA_COLOR: [number, number, number, number] = [1, 74 / 255, 33 / 255, 0.3];
const SATELLITE_DECAY_OUTLINE_COLOR: [number, number, number, number] = [1, 74 / 255, 33 / 255, 0];
const SATELLITE_DECAY_OUTLINE_OPACITY = 0.5;
const SATELLITE_DECAY_OUTLINE_TEXT_COLOR = "rgba(255, 74, 33, 0.5)";
const MAX_DEVICE_PIXEL_RATIO = 1.5;
const DEFAULT_SUN_DIRECTION = new Float32Array([0, 0, 1]);

const SCENE_BLIT_VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_position;
out vec2 v_textureCoordinate;

void main() {
  v_textureCoordinate = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}`;
const SCENE_BLIT_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 v_textureCoordinate;
uniform sampler2D u_sceneTexture;
out vec4 outColor;

void main() {
  outColor = texture(u_sceneTexture, v_textureCoordinate);
}`;

/**
 * Coordinates canvas lifetime and draw order for the WebGL map layers.
 */
export class MapRenderer implements MapRendererPort {
    /**
     * RENDERER RESOURCES
     */
    private readonly gl: WebGL2RenderingContext;
    private readonly bindings: WebGLBindings;
    private readonly camera: MapCamera;
    private readonly surfaceLayer: MapSurfaceLayer;
    private readonly gridLayer: MapGridLayer;
    private readonly satelliteLayer: SatelliteLayer;
    private readonly satelliteCoverageLayer: SatelliteCoverageLayer;
    private readonly selectedSatelliteLabelLayer: SelectedSatelliteLabelLayer;
    private readonly labelLayer: MapLabelLayer;
    private readonly userLocationLayer: UserLocationLayer;
    private readonly sunLayer: SunLayer;
    private readonly sceneBlitProgram: WebGLProgram;
    private readonly screenQuadBuffer: WebGLBuffer;
    private readonly sceneFramebuffer: WebGLFramebuffer;
    private readonly sceneTexture: WebGLTexture;
    private multisampleSceneFramebuffer: WebGLFramebuffer | null = null;
    private multisampleColorBuffer: WebGLRenderbuffer | null = null;
    private multisampleSampleCounts: number[] = [];
    private sceneSampleCount = 0;
    private readonly resizeObserver?: ResizeObserver;
    private readonly inputController: MapInputController;

    /**
     * RENDER STATE
     */
    private sceneWidth = 0;
    private sceneHeight = 0;
    private baseSceneDirty = true;
    private dayNightEnabled = false;
    private sunDirection: Float32Array = DEFAULT_SUN_DIRECTION;
    private animationFrame = 0;
    private isDestroyed = false;
    private isFailed = false;
    private isViewActive = true;
    private satellitePositionSnapshot: SatellitePositionSnapshot | null = null;
    private selectedSatelliteCatalogIndex: number | null = null;
    private decayPrediction: SatelliteDecayPrediction | null = null;
    private decayedCatalogIndices: ReadonlySet<number> = new Set();
    private centeredSatelliteCatalogIndex: number | null = null;
    private followedSatelliteCatalogIndex: number | null = null;
    private followTargetInitialized = false;
    private gridEnabled = false;
    private coverageEnabled = false;
    private simulationTime = Date.now();
    /**
     * CONTEXT EVENT HANDLERS
     */
    /**
     * Handles context lost events.
     * @param event - Event that triggered this operation.
     */
    private readonly onContextLost = (event: Event): void => {
        event.preventDefault();
        this.fail();
        this.onError("The map renderer stopped because the WebGL2 context was lost.");
    };
    /**
     * Handles visibility change events.
     */
    private readonly onVisibilityChange = (): void => {
        if (document.hidden) {
            this.cancelScheduledFrame();
            return;
        }
        this.scheduleFrame();
    };

    /**
     * DEPENDENCIES
     */
    /**
     * Creates a new map renderer instance.
     * @param onError - Callback invoked by this operation.
     * @param onSatelliteClick - Callback invoked by this operation.
     * @param onSatelliteDoubleClick - Callback invoked by this operation.
     * @param onFollowCancelled - Callback invoked by this operation.
     * @param getCurrentSimulationTime - Time used by this operation.
     */
    public constructor(
        private readonly canvas: HTMLCanvasElement,
        mapLabelsCanvas: HTMLCanvasElement,
        private readonly viewport: HTMLElement | null,
        private readonly onError: (message: string) => void,
        onSatelliteClick: (catalogIndex: number | null) => void,
        private readonly onSatelliteDoubleClick: (catalogIndex: number) => void,
        private readonly onFollowCancelled: () => void,
        private readonly getCurrentSimulationTime: () => number,
        private readonly isSimulationPlaying: () => boolean
    ) {
        const context = canvas.getContext("webgl2", {
            alpha: false,
            // The scene uses its own multisampled framebuffer; the final screen-space blit has
            // no edges that benefit from multisampling the browser's default framebuffer.
            antialias: false,
            depth: false,
            stencil: false
        });
        if (!context) throw new Error("WebGL2 is unavailable in this browser.");
        this.gl = context;
        this.bindings = new WebGLBindings(context);
        this.gl.clearColor(...BACKGROUND_COLOR);
        this.gl.disable(this.gl.DEPTH_TEST);

        this.screenQuadBuffer = this.createScreenQuadBuffer();
        this.sceneBlitProgram = createShaderProgram(
            this.gl,
            SCENE_BLIT_VERTEX_SHADER,
            SCENE_BLIT_FRAGMENT_SHADER
        );
        const sceneResources = this.createSceneFramebuffer();
        this.sceneFramebuffer = sceneResources.framebuffer;
        this.sceneTexture = sceneResources.texture;
        this.createMultisampleSceneFramebuffer();

        this.camera = new MapCamera(canvas, () => this.invalidate());
        this.surfaceLayer = new MapSurfaceLayer(
            this.gl,
            canvas,
            this.bindings,
            this.screenQuadBuffer
        );
        this.sunLayer = new SunLayer(this.gl, this.bindings, this.screenQuadBuffer);
        this.gridLayer = new MapGridLayer(this.gl, this.bindings);
        this.satelliteLayer = new SatelliteLayer(
            this.gl,
            canvas,
            this.bindings,
            () => this.invalidateMarkers(),
            onSatelliteClick
        );
        this.satelliteLayer.setSimulationTime(this.simulationTime, this.camera.mode);
        this.satelliteCoverageLayer = new SatelliteCoverageLayer(
            this.gl,
            this.bindings,
            this.screenQuadBuffer
        );
        this.selectedSatelliteLabelLayer = new SelectedSatelliteLabelLayer(context, canvas);
        this.labelLayer = new MapLabelLayer(mapLabelsCanvas, canvas, () => this.scheduleFrame());
        this.userLocationLayer = new UserLocationLayer(this.gl, this.bindings);
        this.inputController = new MapInputController(
            canvas,
            (deltaX, deltaY) => this.camera.pan(deltaX, deltaY),
            (factor, clientX, clientY) => this.camera.zoomBy(factor, clientX, clientY),
            (clientX, clientY) => this.satelliteLayer.setPointerPosition(clientX, clientY),
            () => this.satelliteLayer.clearPointerPosition(),
            (clientX, clientY) =>
                this.satelliteLayer.handleClick(this.camera.snapshot(), clientX, clientY),
            (catalogIndex) => this.onSatelliteDoubleClick(catalogIndex),
            () => this.stopFollowingFromManualPan()
        );
        this.canvas.addEventListener("webglcontextlost", this.onContextLost);
        document.addEventListener("visibilitychange", this.onVisibilityChange);

        if (typeof ResizeObserver !== "undefined") {
            this.resizeObserver = new ResizeObserver(() => this.resize());
            this.resizeObserver.observe(this.canvas);
            if (this.viewport) this.resizeObserver.observe(this.viewport);
        } else {
            window.addEventListener("resize", this.resize);
        }

        this.resize();
    }

    /**
     * Loads the map assets required by this layer.
     */
    public loadAssets(assets: MapAssets): void {
        if (this.isDestroyed || this.isFailed) return;
        this.gridLayer.loadShaders(assets.shaders);
        this.satelliteCoverageLayer.loadShaders(assets.shaders);
        this.userLocationLayer.loadShaders(assets.shaders);
        this.surfaceLayer.loadAssets(assets);
        this.satelliteLayer.loadAssets(assets.shaders);
        this.labelLayer.loadAssets(assets.cities, assets.countryLabels);
        this.invalidate();
    }

    /**
     * Sets satellite positions.
     */
    public setSatellitePositions(snapshot: SatellitePositionSnapshot | null): void {
        if (this.isDestroyed || this.isFailed) return;
        this.satellitePositionSnapshot = snapshot;
        this.satelliteLayer.setPositions(snapshot);
    }

    public setSatelliteColors(colors: Uint8Array, colorizeEnabled: boolean): void {
        if (this.isDestroyed || this.isFailed) return;
        this.satelliteLayer.setSatelliteColors(colors, colorizeEnabled);
    }

    /** Updates satellite visibility without rebuilding the cached orbit paths. */
    public setActiveSatelliteCatalogIndices(indices: ReadonlySet<number>): void {
        if (this.isDestroyed || this.isFailed) return;
        this.satelliteLayer.setActiveSatelliteCatalogIndices(indices);
    }

    /** Sets the selected satellite decay estimate and the catalog rows hidden after decay. */
    public setDecayState(
        prediction: SatelliteDecayPrediction | null,
        decayedCatalogIndices: ReadonlySet<number>
    ): void {
        if (this.isDestroyed || this.isFailed) return;
        const predictionChanged = this.decayPrediction !== prediction;
        const hiddenSetChanged = !sameNumberSet(this.decayedCatalogIndices, decayedCatalogIndices);
        if (!predictionChanged && !hiddenSetChanged) return;

        this.decayPrediction = prediction;
        if (predictionChanged) {
            this.satelliteLayer.setDecayPrediction(prediction);
        }
        if (hiddenSetChanged) {
            this.decayedCatalogIndices = new Set(decayedCatalogIndices);
            this.satelliteLayer.setHiddenSatelliteCatalogIndices(this.decayedCatalogIndices);
            if (
                this.followedSatelliteCatalogIndex !== null &&
                this.decayedCatalogIndices.has(this.followedSatelliteCatalogIndex) &&
                !(
                    this.decayPrediction !== null &&
                    this.followedSatelliteCatalogIndex === this.selectedSatelliteCatalogIndex
                )
            ) {
                this.stopFollowingFromManualPan();
            }
            if (
                this.centeredSatelliteCatalogIndex !== null &&
                this.decayedCatalogIndices.has(this.centeredSatelliteCatalogIndex)
            ) {
                this.centeredSatelliteCatalogIndex = null;
            }
        }
        this.invalidateMarkers();
    }

    /**
     * Sets view active.
     */
    public setViewActive(active: boolean): void {
        if (this.isDestroyed || this.isFailed || this.isViewActive === active) return;
        this.isViewActive = active;
        if (!active) {
            this.cancelScheduledFrame();
            return;
        }
        this.baseSceneDirty = true;
        this.scheduleFrame();
    }

    /**
     * Sets satellite position stream event.
     * @param event - Event that triggered this operation.
     */
    public setSatellitePositionStreamEvent(event: SatellitePositionStreamEvent): void {
        if (this.isDestroyed || this.isFailed) return;
        this.satelliteLayer.setPositionStreamEvent(event);
    }

    /**
     * Sets followed satellite.
     * @param catalogIndex - Index of the item to process.
     */
    public setFollowedSatellite(catalogIndex: number | null): void {
        if (this.isDestroyed || this.isFailed) return;
        if (this.followedSatelliteCatalogIndex === catalogIndex) {
            if (catalogIndex !== null && !this.followTargetInitialized) {
                this.updateFollowTarget();
            }
            return;
        }

        this.followedSatelliteCatalogIndex = catalogIndex;
        this.followTargetInitialized = false;
        this.centeredSatelliteCatalogIndex = null;
        this.camera.stopFollowingLocation();
        if (catalogIndex !== null) {
            this.inputController.stopInertia();
            this.updateFollowTarget();
        }
        this.scheduleFrame();
    }

    /**
     * Sets selected satellite catalog index.
     * @param catalogIndex - Index of the item to process.
     */
    public setSelectedSatelliteCatalogIndex(catalogIndex: number | null): void {
        if (this.isFailed || this.isDestroyed) return;
        if (this.selectedSatelliteCatalogIndex === catalogIndex) return;

        this.selectedSatelliteCatalogIndex = catalogIndex;
        this.satelliteLayer.setSelectedSatelliteCatalogIndex(catalogIndex);
        if (catalogIndex !== null && this.coverageEnabled) {
            this.satelliteCoverageLayer.reveal(performance.now());
        }
        this.invalidateMarkers();
    }

    /**
     * Sets selected satellite label.
     */
    public setSelectedSatelliteLabel(label: string): void {
        if (this.isDestroyed || this.isFailed) return;
        this.selectedSatelliteLabelLayer.setLabel(label);
        this.invalidateMarkers();
    }

    /**
     * Sets labels enabled.
     */
    public setLabelsEnabled(enabled: boolean): void {
        if (this.isDestroyed || this.isFailed) return;
        this.labelLayer.setLabelsEnabled(enabled);
    }

    /**
     * Sets grid enabled.
     */
    public setGridEnabled(enabled: boolean): void {
        if (this.isDestroyed || this.isFailed || this.gridEnabled === enabled) return;
        this.gridEnabled = enabled;
        this.invalidate();
    }

    /**
     * Sets coverage enabled.
     */
    public setCoverageEnabled(enabled: boolean): void {
        if (this.isDestroyed || this.isFailed || this.coverageEnabled === enabled) return;
        this.coverageEnabled = enabled;
        this.satelliteCoverageLayer.setEnabled(enabled, performance.now());
        this.invalidateMarkers();
    }

    /**
     * Sets user location.
     */
    public setUserLocation(location: GPSCoordinates | null): void {
        if (this.isDestroyed || this.isFailed) return;
        this.userLocationLayer.setLocation(location);
        this.invalidateMarkers();
    }

    /**
     * Centers the camera on the selected satellite.
     * @param catalogIndex - Index of the item to process.
     */
    public centerOnSatellite(catalogIndex: number, snapshot: SatellitePositionSnapshot): boolean {
        this.assertActive();
        if (snapshot !== this.satellitePositionSnapshot) this.setSatellitePositions(snapshot);
        const position = this.getSatelliteCenterPosition(catalogIndex, snapshot);
        if (!position) return false;

        this.inputController.stopInertia();
        this.setFollowedSatellite(null);
        this.camera.centerOnLocation(
            position.longitude,
            latitudeFromMercatorY(position.mercatorY),
            position.globePosition
        );
        this.centeredSatelliteCatalogIndex = this.camera.isCenterAnimating ? catalogIndex : null;
        return true;
    }

    /**
     * Pans by.
     */
    public panBy(delta: CameraPan): void {
        this.assertActive();
        this.inputController.stopInertia();
        this.stopFollowingFromManualPan();
        this.camera.pan(delta.x, delta.y);
    }

    /**
     * Changes the zoom for by.
     */
    public zoomBy(factor: number): void {
        this.assertActive();
        this.inputController.stopInertia();
        this.camera.zoomBy(factor);
    }

    /**
     * Changes the zoom for to.
     */
    public zoomTo(level: number): void {
        this.assertActive();
        this.inputController.stopInertia();
        this.camera.zoomTo(level);
    }

    /**
     * Moves the camera to the requested location.
     * @param options - Options that configure this operation.
     */
    public goTo(coordinates: MapCoordinate, options?: CameraGoToOptions): void {
        this.assertActive();
        this.inputController.stopInertia();
        this.setFollowedSatellite(null);
        this.centeredSatelliteCatalogIndex = null;
        this.camera.centerOnLocation((coordinates.longitude * Math.PI) / 180, coordinates.latitude);
        if (options?.zoom !== undefined) this.camera.zoomTo(options.zoom);
    }

    /**
     * Returns camera state.
     */
    public getCameraState(): MapCameraState {
        this.assertActive();
        const view = this.camera.snapshot();
        return Object.freeze({
            center: Object.freeze({
                latitude: view.centerLatitudeDegrees,
                longitude: (view.centerLongitude * 180) / Math.PI
            }),
            zoom: view.zoom,
            mode: view.mode
        });
    }

    /**
     * Sets selected orbit.
     */
    public setSelectedOrbit(orbit: SatelliteOrbit | null): void {
        if (this.isDestroyed || this.isFailed) return;
        this.satelliteLayer.setSelectedOrbit(orbit, this.camera.mode);
    }

    /** Sets the active-satellite orbit paths rendered beneath the selected path. */
    public setAllOrbits(batches: readonly SatelliteOrbitBatch[]): void {
        if (this.isDestroyed || this.isFailed) return;
        this.satelliteLayer.setAllOrbits(batches);
    }

    /**
     * Sets the visible future orbit horizon.
     */
    public setOrbitRevolutions(revolutions: number): void {
        if (this.isDestroyed || this.isFailed) return;
        this.satelliteLayer.setOrbitRevolutions(revolutions);
    }

    /**
     * Sets simulation time.
     */
    public setSimulationTime(timestamp: number): void {
        if (this.isDestroyed || this.isFailed || !Number.isFinite(timestamp)) return;
        if (this.simulationTime === timestamp) {
            this.satelliteLayer.setSimulationTime(timestamp, this.camera.mode);
            return;
        }
        this.simulationTime = timestamp;
        this.satelliteLayer.setSimulationTime(timestamp, this.camera.mode);
        if (this.dayNightEnabled) {
            this.sunDirection = calculateSunDirection(new Date(timestamp));
            this.invalidate();
        } else {
            this.invalidateMarkers();
        }
    }

    /**
     * Changes the active map projection mode.
     */
    public setMode(mode: MapViewMode): void {
        if (this.isDestroyed || this.isFailed) return;
        if (this.camera.mode === mode) return;
        this.inputController.stopInertia();
        this.camera.setMode(mode);
        if (this.dayNightEnabled) {
            this.sunDirection = calculateSunDirection(new Date(this.simulationTime));
        }
    }

    /**
     * Sets day night enabled.
     */
    public setDayNightEnabled(enabled: boolean): void {
        if (this.isDestroyed || this.isFailed) return;
        if (this.dayNightEnabled === enabled) return;
        this.dayNightEnabled = enabled;
        if (enabled) {
            this.sunDirection = calculateSunDirection(new Date(this.simulationTime));
        }
        this.invalidate();
    }

    /**
     * Releases resources held by this object.
     */
    public destroy(): void {
        this.isDestroyed = true;
        this.cancelScheduledFrame();
        document.removeEventListener("visibilitychange", this.onVisibilityChange);
        this.inputController.destroy();
        this.resizeObserver?.disconnect();
        if (!this.resizeObserver) window.removeEventListener("resize", this.resize);
        this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
        this.surfaceLayer.destroy();
        this.sunLayer.destroy();
        this.gridLayer.destroy();
        this.satelliteLayer.destroy();
        this.satelliteCoverageLayer.destroy();
        this.selectedSatelliteLabelLayer.destroy();
        this.labelLayer.destroy();
        this.userLocationLayer.destroy();

        this.gl.deleteBuffer(this.screenQuadBuffer);
        this.gl.deleteProgram(this.sceneBlitProgram);
        this.gl.deleteFramebuffer(this.sceneFramebuffer);
        this.gl.deleteTexture(this.sceneTexture);
        this.destroyMultisampleSceneFramebuffer();
    }

    /**
     * Reports that the current operation failed.
     */
    public fail(_error?: unknown): void {
        if (this.isDestroyed || this.isFailed) return;
        this.isFailed = true;
        this.inputController.destroy();
        this.cancelScheduledFrame();
        document.removeEventListener("visibilitychange", this.onVisibilityChange);
    }

    /**
     * Throws an error if the task is no longer active.
     */
    private assertActive(): void {
        if (this.isDestroyed || this.isFailed) {
            throw new Error("The map renderer is no longer available.");
        }
    }

    /**
     * EVENT HANDLERS
     */
    /**
     * Resizes the current view.
     */
    private readonly resize = (): void => {
        if (this.isDestroyed || this.isFailed) return;
        const bounds = this.canvas.getBoundingClientRect();
        const pixelRatio = Math.min(window.devicePixelRatio || 1, MAX_DEVICE_PIXEL_RATIO);
        const width = Math.max(1, Math.round(bounds.width * pixelRatio));
        const height = Math.max(1, Math.round(bounds.height * pixelRatio));
        const viewportBounds = this.viewport?.getBoundingClientRect();
        const centerOffset = getViewportCenterOffset(bounds, viewportBounds, width, height);
        if (this.canvas.width !== width || this.canvas.height !== height) {
            this.canvas.width = width;
            this.canvas.height = height;
        }

        this.camera.resize(width, height, pixelRatio, centerOffset.x, centerOffset.y);
        this.gl.viewport(0, 0, width, height);
        this.resizeSceneFramebuffer(width, height);
    };

    /**
     * Creates screen quad buffer.
     */
    private createScreenQuadBuffer(): WebGLBuffer {
        const buffer = this.gl.createBuffer();
        if (!buffer) throw new Error("Could not allocate the WebGL2 screen quad buffer.");
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buffer);
        this.gl.bufferData(
            this.gl.ARRAY_BUFFER,
            new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
            this.gl.STATIC_DRAW
        );
        return buffer;
    }

    /**
     * Creates scene framebuffer.
     */
    private createSceneFramebuffer(): {
        framebuffer: WebGLFramebuffer;
        texture: WebGLTexture;
    } {
        const framebuffer = this.gl.createFramebuffer();
        const texture = this.gl.createTexture();
        if (!framebuffer || !texture) {
            throw new Error("Could not allocate the WebGL2 map scene cache.");
        }

        this.gl.bindTexture(this.gl.TEXTURE_2D, texture);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MIN_FILTER, this.gl.LINEAR);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MAG_FILTER, this.gl.LINEAR);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_S, this.gl.CLAMP_TO_EDGE);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_T, this.gl.CLAMP_TO_EDGE);
        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, framebuffer);
        this.gl.framebufferTexture2D(
            this.gl.FRAMEBUFFER,
            this.gl.COLOR_ATTACHMENT0,
            this.gl.TEXTURE_2D,
            texture,
            0
        );
        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
        this.gl.bindTexture(this.gl.TEXTURE_2D, null);
        return { framebuffer, texture };
    }

    /**
     * Creates multisample scene framebuffer.
     */
    private createMultisampleSceneFramebuffer(): void {
        const supportedSamples = this.gl.getInternalformatParameter(
            this.gl.RENDERBUFFER,
            this.gl.RGBA8,
            this.gl.SAMPLES
        ) as Int32Array;
        this.multisampleSampleCounts = Array.from(supportedSamples ?? [])
            .filter((sampleCount) => sampleCount >= 2 && sampleCount <= 4)
            .sort((first, second) => second - first);
        if (this.multisampleSampleCounts.length === 0) return;

        const framebuffer = this.gl.createFramebuffer();
        const colorBuffer = this.gl.createRenderbuffer();
        if (!framebuffer || !colorBuffer) {
            if (framebuffer) this.gl.deleteFramebuffer(framebuffer);
            if (colorBuffer) this.gl.deleteRenderbuffer(colorBuffer);
            this.multisampleSampleCounts = [];
            return;
        }

        this.multisampleSceneFramebuffer = framebuffer;
        this.multisampleColorBuffer = colorBuffer;
    }

    /**
     * Releases the multisample scene framebuffer.
     */
    private destroyMultisampleSceneFramebuffer(): void {
        if (this.multisampleSceneFramebuffer) {
            this.gl.deleteFramebuffer(this.multisampleSceneFramebuffer);
            this.multisampleSceneFramebuffer = null;
        }
        if (this.multisampleColorBuffer) {
            this.gl.deleteRenderbuffer(this.multisampleColorBuffer);
            this.multisampleColorBuffer = null;
        }
        this.sceneSampleCount = 0;
    }

    /**
     * Resizes the scene framebuffer to match the drawing buffer.
     */
    private resizeSceneFramebuffer(width: number, height: number): void {
        if (this.sceneWidth === width && this.sceneHeight === height) return;
        this.gl.bindTexture(this.gl.TEXTURE_2D, this.sceneTexture);
        this.gl.texImage2D(
            this.gl.TEXTURE_2D,
            0,
            this.gl.RGBA8,
            width,
            height,
            0,
            this.gl.RGBA,
            this.gl.UNSIGNED_BYTE,
            null
        );
        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.sceneFramebuffer);
        this.gl.framebufferTexture2D(
            this.gl.FRAMEBUFFER,
            this.gl.COLOR_ATTACHMENT0,
            this.gl.TEXTURE_2D,
            this.sceneTexture,
            0
        );
        const status = this.gl.checkFramebufferStatus(this.gl.FRAMEBUFFER);
        if (status !== this.gl.FRAMEBUFFER_COMPLETE) {
            this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
            this.gl.bindTexture(this.gl.TEXTURE_2D, null);
            throw new Error(`Could not resize the WebGL2 map scene cache (status ${status}).`);
        }
        this.resizeMultisampleSceneFramebuffer(width, height);
        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
        this.gl.bindRenderbuffer(this.gl.RENDERBUFFER, null);
        this.gl.bindTexture(this.gl.TEXTURE_2D, null);
        this.sceneWidth = width;
        this.sceneHeight = height;
        this.baseSceneDirty = true;
    }

    /**
     * Resizes the multisample scene framebuffer to match the drawing buffer.
     */
    private resizeMultisampleSceneFramebuffer(width: number, height: number): void {
        const framebuffer = this.multisampleSceneFramebuffer;
        const colorBuffer = this.multisampleColorBuffer;
        if (!framebuffer || !colorBuffer) return;

        for (const sampleCount of this.multisampleSampleCounts) {
            this.gl.bindRenderbuffer(this.gl.RENDERBUFFER, colorBuffer);
            this.gl.renderbufferStorageMultisample(
                this.gl.RENDERBUFFER,
                sampleCount,
                this.gl.RGBA8,
                width,
                height
            );

            const allocatedWidth = this.gl.getRenderbufferParameter(
                this.gl.RENDERBUFFER,
                this.gl.RENDERBUFFER_WIDTH
            ) as number;
            const allocatedHeight = this.gl.getRenderbufferParameter(
                this.gl.RENDERBUFFER,
                this.gl.RENDERBUFFER_HEIGHT
            ) as number;
            const allocatedSampleCount = this.gl.getRenderbufferParameter(
                this.gl.RENDERBUFFER,
                this.gl.RENDERBUFFER_SAMPLES
            ) as number;
            if (
                allocatedWidth !== width ||
                allocatedHeight !== height ||
                allocatedSampleCount !== sampleCount
            ) {
                continue;
            }

            this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, framebuffer);
            this.gl.framebufferRenderbuffer(
                this.gl.FRAMEBUFFER,
                this.gl.COLOR_ATTACHMENT0,
                this.gl.RENDERBUFFER,
                colorBuffer
            );
            if (
                this.gl.checkFramebufferStatus(this.gl.FRAMEBUFFER) === this.gl.FRAMEBUFFER_COMPLETE
            ) {
                this.sceneSampleCount = sampleCount;
                return;
            }
        }

        this.destroyMultisampleSceneFramebuffer();
        this.multisampleSampleCounts = [];
    }

    /**
     * Marks the current frame as needing redraw.
     */
    private invalidate(): void {
        this.baseSceneDirty = true;
        this.scheduleFrame();
    }

    /**
     * Marks satellite markers as needing redraw.
     */
    private invalidateMarkers(): void {
        this.scheduleFrame();
    }

    /**
     * Schedules frame.
     */
    private scheduleFrame(): void {
        if (this.isDestroyed || this.isFailed || !this.isViewActive || document.hidden) return;
        this.scheduleContinuousFrame();
    }

    /**
     * Schedules continuous frame.
     */
    private scheduleContinuousFrame(): void {
        if (
            this.isDestroyed ||
            this.isFailed ||
            !this.isViewActive ||
            document.hidden ||
            this.animationFrame !== 0
        )
            return;
        this.animationFrame = requestAnimationFrame(this.renderFrame);
    }

    /**
     * Checks whether cel scheduled frame is possible.
     */
    private cancelScheduledFrame(): void {
        if (this.animationFrame !== 0) cancelAnimationFrame(this.animationFrame);
        this.animationFrame = 0;
    }

    /**
     * FRAME HANDLER
     */
    /**
     * Renders frame.
     * @param time - Time used by this operation.
     */
    private readonly renderFrame = (time: number): void => {
        this.animationFrame = 0;
        if (this.isDestroyed || this.isFailed || !this.isViewActive) return;
        this.updateSimulationTimeForFrame();

        const coverageTransitionActive = this.satelliteCoverageLayer.advanceTransition(time);
        const zoomWasActive = this.camera.isZoomAnimating;
        const centerWasActive = this.camera.isCenterAnimating;
        if (centerWasActive && this.centeredSatelliteCatalogIndex !== null) {
            const snapshot = this.satellitePositionSnapshot;
            const position = snapshot
                ? this.getSatelliteCenterPosition(this.centeredSatelliteCatalogIndex, snapshot)
                : null;
            if (position) {
                this.camera.updateCenterTarget(
                    position.longitude,
                    latitudeFromMercatorY(position.mercatorY),
                    position.globePosition
                );
            }
        }
        if (this.followedSatelliteCatalogIndex !== null) this.updateFollowTarget();
        this.camera.advanceZoom(time);
        this.camera.advanceCenter(time);
        this.camera.advanceFollow();
        if (zoomWasActive || centerWasActive) this.baseSceneDirty = true;
        if (this.followTargetInitialized) this.baseSceneDirty = true;
        if (!this.camera.isCenterAnimating) this.centeredSatelliteCatalogIndex = null;
        this.draw(time);
        const cameraStillAnimating = this.camera.isZoomAnimating || this.camera.isCenterAnimating;
        const shouldContinueRendering =
            cameraStillAnimating ||
            (this.isSimulationPlaying() &&
                this.followedSatelliteCatalogIndex !== null &&
                this.followTargetInitialized &&
                this.surfaceLayer.isReady &&
                this.satelliteLayer.isReady) ||
            (this.satelliteLayer.hasSatellites &&
                this.isSimulationPlaying() &&
                this.surfaceLayer.isReady &&
                this.satelliteLayer.isReady) ||
            this.satelliteLayer.hasSelectedOrbit ||
            this.satelliteLayer.hasActiveAnimations ||
            coverageTransitionActive ||
            (this.dayNightEnabled &&
                this.isSimulationPlaying() &&
                this.surfaceLayer.isReady &&
                this.satelliteLayer.isReady);
        if (shouldContinueRendering) this.scheduleContinuousFrame();
    };

    /**
     * Updates simulation time for frame.
     */
    private updateSimulationTimeForFrame(): void {
        const timestamp = this.getCurrentSimulationTime();
        if (!Number.isFinite(timestamp) || timestamp === this.simulationTime) return;
        this.simulationTime = timestamp;
        this.satelliteLayer.setSimulationTime(timestamp, this.camera.mode);
        if (this.dayNightEnabled) {
            this.sunDirection = calculateSunDirection(new Date(timestamp));
            this.baseSceneDirty = true;
        }
    }

    /**
     * Updates follow target.
     */
    private updateFollowTarget(): void {
        const catalogIndex = this.followedSatelliteCatalogIndex;
        if (catalogIndex === null) return;

        if (this.decayedCatalogIndices.has(catalogIndex)) {
            const prediction = this.decayPrediction;
            if (!prediction || catalogIndex !== this.selectedSatelliteCatalogIndex) return;

            const impactPosition = coveragePositionFor(prediction.impactCenter);
            this.applyFollowTarget(
                impactPosition.longitudeRadians,
                prediction.impactCenter[0],
                impactPosition.globePosition
            );
            return;
        }

        const snapshot = this.satellitePositionSnapshot;
        if (!snapshot) return;

        const position = this.getSatelliteCenterPosition(catalogIndex, snapshot);
        if (!position) return;

        this.applyFollowTarget(
            position.longitude,
            latitudeFromMercatorY(position.mercatorY),
            position.globePosition
        );
    }

    private applyFollowTarget(
        longitude: number,
        latitude: number,
        globePosition: GlobePoint
    ): void {
        if (!this.followTargetInitialized) {
            this.camera.startFollowingLocation(longitude, latitude, globePosition);
            this.followTargetInitialized = true;
            return;
        }

        this.camera.updateFollowLocation(longitude, latitude, globePosition);
    }

    /**
     * Stops following from manual pan.
     */
    private stopFollowingFromManualPan(): void {
        if (this.followedSatelliteCatalogIndex === null) return;

        this.setFollowedSatellite(null);
        this.onFollowCancelled();
    }

    /**
     * Returns satellite center position.
     */
    private getSatelliteCenterPosition(
        catalogIndex: number,
        snapshot: SatellitePositionSnapshot
    ): {
        longitude: number;
        mercatorY: number;
        globePosition: GlobePoint;
    } | null {
        if (this.decayedCatalogIndices.has(catalogIndex)) return null;

        const orbitPosition = this.satelliteLayer.getOrbitPosition(catalogIndex);
        if (orbitPosition) {
            return {
                longitude: orbitPosition.longitude,
                mercatorY: orbitPosition.mercatorY,
                globePosition: {
                    x: orbitPosition.globeX,
                    y: orbitPosition.globeY,
                    z: orbitPosition.globeZ
                }
            };
        }

        const satelliteCount = snapshot.positions.length / SATELLITE_POSITION_STRIDE;
        const positionIndex = snapshot.catalogIndices
            ? findSatellitePositionIndex(snapshot.catalogIndices, catalogIndex)
            : catalogIndex < satelliteCount
              ? catalogIndex
              : undefined;
        if (positionIndex === undefined || positionIndex < 0 || positionIndex >= satelliteCount) {
            return null;
        }
        if (snapshot.validPositionMask[positionIndex] === 0) return null;

        const timingOffset = positionIndex * 2;
        const sampleTimeOffset = snapshot.sampleTimings[timingOffset] ?? 0;
        const sampleDuration =
            snapshot.sampleTimings[timingOffset + 1] || snapshot.sampleDurationMs;
        const progress = getSatellitePositionProgress(
            this.simulationTime,
            snapshot.sampleTime + sampleTimeOffset,
            sampleDuration
        );
        const offset = positionIndex * SATELLITE_POSITION_STRIDE;
        const interpolated = interpolateSatellitePosition(snapshot.positions, offset, progress);
        const position = {
            longitude: interpolated.longitude,
            mercatorY: interpolated.mercatorY,
            globePosition: {
                x: interpolated.globeX,
                y: interpolated.globeY,
                z: interpolated.globeZ
            }
        };
        if (
            !Number.isFinite(position.longitude) ||
            !Number.isFinite(position.mercatorY) ||
            !Number.isFinite(position.globePosition.x) ||
            !Number.isFinite(position.globePosition.y) ||
            !Number.isFinite(position.globePosition.z)
        ) {
            return null;
        }
        return position;
    }

    /**
     * Draws the current layer.
     */
    private draw(time: number): void {
        if (!this.surfaceLayer.isReady || !this.satelliteLayer.isReady) return;
        const view = this.camera.snapshot();
        const dayNightAmount = this.dayNightEnabled ? 1 : 0;
        this.satelliteLayer.prepareFrame(view, time);

        if (this.baseSceneDirty) {
            const surfaceFramebuffer =
                this.multisampleSceneFramebuffer && this.sceneSampleCount > 0
                    ? this.multisampleSceneFramebuffer
                    : this.sceneFramebuffer;
            this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, surfaceFramebuffer);
            this.gl.viewport(0, 0, view.width, view.height);
            this.gl.clearColor(...BACKGROUND_COLOR);
            this.gl.clear(this.gl.COLOR_BUFFER_BIT);
            this.sunLayer.drawBehindEarth(view, dayNightAmount, this.sunDirection);
            this.surfaceLayer.drawMapSurface(view, dayNightAmount, this.sunDirection);
            if (this.gridEnabled) this.gridLayer.draw(view);
            this.surfaceLayer.drawAtmosphere(view, dayNightAmount, this.sunDirection);

            if (this.sceneSampleCount > 0 && this.multisampleSceneFramebuffer) {
                this.gl.bindFramebuffer(this.gl.READ_FRAMEBUFFER, this.multisampleSceneFramebuffer);
                this.gl.bindFramebuffer(this.gl.DRAW_FRAMEBUFFER, this.sceneFramebuffer);
                this.gl.blitFramebuffer(
                    0,
                    0,
                    view.width,
                    view.height,
                    0,
                    0,
                    view.width,
                    view.height,
                    this.gl.COLOR_BUFFER_BIT,
                    this.gl.NEAREST
                );
            }

            this.baseSceneDirty = false;
        }

        this.drawCachedBaseScene();
        this.gl.viewport(0, 0, view.width, view.height);
        if (this.satelliteCoverageLayer.isVisible) {
            this.satelliteCoverageLayer.draw(
                view,
                this.satelliteLayer.getSelectedCoveragePosition()
            );
        }
        const prediction = this.decayPrediction;
        const impactPosition = prediction ? coveragePositionFor(prediction.impactCenter) : null;
        const corridorEnd = prediction?.impactCorridorEnd
            ? coveragePositionFor(prediction.impactCorridorEnd)
            : null;
        const labelPosition = prediction?.impactCorridorLabelCenter
            ? coveragePositionFor(prediction.impactCorridorLabelCenter)
            : impactPosition;
        this.labelLayer.setImpactAreaLabel(labelPosition, SATELLITE_DECAY_OUTLINE_TEXT_COLOR);
        if (impactPosition && corridorEnd) {
            this.satelliteCoverageLayer.drawVariableRadiusCorridor(
                view,
                impactPosition,
                corridorEnd,
                SATELLITE_DECAY_AREA_RADIUS_KM,
                SATELLITE_DECAY_AREA_RADIUS_KM * SATELLITE_DECAY_AREA_END_RADIUS_MULTIPLIER,
                SATELLITE_DECAY_AREA_COLOR,
                SATELLITE_DECAY_OUTLINE_OPACITY
            );
            this.satelliteCoverageLayer.drawVariableRadiusCorridorOutline(
                view,
                impactPosition,
                corridorEnd,
                SATELLITE_DECAY_AREA_RADIUS_KM + SATELLITE_DECAY_OUTLINE_OFFSET_KM,
                SATELLITE_DECAY_AREA_RADIUS_KM * SATELLITE_DECAY_AREA_END_RADIUS_MULTIPLIER +
                    SATELLITE_DECAY_OUTLINE_OFFSET_KM,
                SATELLITE_DECAY_OUTLINE_COLOR,
                SATELLITE_DECAY_OUTLINE_OPACITY
            );
        } else if (impactPosition) {
            this.satelliteCoverageLayer.drawFixedRadius(
                view,
                impactPosition,
                SATELLITE_DECAY_AREA_RADIUS_KM,
                SATELLITE_DECAY_AREA_COLOR,
                SATELLITE_DECAY_OUTLINE_OPACITY
            );
            this.satelliteCoverageLayer.drawFixedRadiusOutline(
                view,
                impactPosition,
                SATELLITE_DECAY_AREA_RADIUS_KM + SATELLITE_DECAY_OUTLINE_OFFSET_KM,
                SATELLITE_DECAY_OUTLINE_COLOR,
                SATELLITE_DECAY_OUTLINE_OPACITY
            );
        }
        this.labelLayer.drawLabels(view);
        this.userLocationLayer.draw(view);
        this.satelliteLayer.drawMarkers(view);
        this.satelliteLayer.drawOrbit(view, time);
        this.satelliteLayer.drawSelectedMarker(view);
        this.selectedSatelliteLabelLayer.draw(
            this.satelliteLayer.getSelectedScreenPosition(view),
            view
        );
    }

    /**
     * Draws cached base scene.
     */
    private drawCachedBaseScene(): void {
        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
        this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        this.gl.disable(this.gl.BLEND);
        this.gl.useProgram(this.sceneBlitProgram);
        this.gl.activeTexture(this.gl.TEXTURE0);
        this.gl.bindTexture(this.gl.TEXTURE_2D, this.sceneTexture);
        this.bindings.setUniform1i(this.sceneBlitProgram, "u_sceneTexture", 0);
        this.bindings.bindMesh(this.sceneBlitProgram, this.screenQuadBuffer, "a_position", 2);
        this.gl.drawArrays(this.gl.TRIANGLES, 0, 6);
        this.gl.bindTexture(this.gl.TEXTURE_2D, null);
    }
}

function coveragePositionFor(coordinates: GPSCoordinates): SatelliteCoveragePosition {
    const latitudeRadians = (coordinates[0] * Math.PI) / 180;
    const longitudeRadians = (coordinates[1] * Math.PI) / 180;
    const latitudeCosine = Math.cos(latitudeRadians);

    return {
        globePosition: {
            x: latitudeCosine * Math.sin(longitudeRadians),
            y: Math.sin(latitudeRadians),
            z: latitudeCosine * Math.cos(longitudeRadians)
        },
        latitudeRadians,
        longitudeRadians
    };
}

function sameNumberSet(first: ReadonlySet<number>, second: ReadonlySet<number>): boolean {
    if (first.size !== second.size) return false;
    for (const value of first) {
        if (!second.has(value)) return false;
    }
    return true;
}
