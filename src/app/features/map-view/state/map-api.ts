import { computed, inject, Service, signal } from "@angular/core";
import type { GPSCoordinates } from "../../../core/models/geo/gps-coordinates.model";
import { SatelliteCatalogStore } from "../../satellite-catalog/state/satellite-catalog.store";
import type { MapViewMode } from "../models/map-view-mode";
import type { SatellitePositionSnapshot } from "../engine/orbit/satellite-position.model";
import { SatellitePositionStore } from "./satellite-position.store";

/**
 * Describes the map coordinate contract.
 */
export interface MapCoordinate {
    readonly latitude: number;
    readonly longitude: number;
}

/**
 * Describes the camera pan contract.
 */
export interface CameraPan {
    readonly x: number;
    readonly y: number;
}

/**
 * Describes the camera go to options contract.
 */
export interface CameraGoToOptions {
    readonly zoom?: number;
}

/**
 * Describes the map camera state contract.
 */
export interface MapCameraState {
    readonly center: MapCoordinate;
    readonly zoom: number;
    readonly mode: MapViewMode;
}

/**
 * Describes the map camera API contract.
 */
export interface MapCameraApi {
    /**
     * Pans by.
     */
    panBy(delta: CameraPan): void;
    /**
     * Changes the zoom for by.
     */
    zoomBy(factor: number): void;
    /**
     * Changes the zoom for to.
     */
    zoomTo(level: number): void;
    /**
     * Moves the camera to the requested location.
     * @param options - Options that configure this operation.
     */
    goTo(coordinates: MapCoordinate, options?: CameraGoToOptions): void;
    /**
     * Returns state.
     */
    getState(): MapCameraState;
}

/**
 * Defines the map layer type.
 */
export type MapLayer = "dayNight" | "labels" | "grid" | "coverage";
/**
 * Defines the dashboard view type.
 */
export type DashboardView = "polar" | "globe" | "map";

/**
 * Renderer operations available to the app-facing map facade.
 */
export interface MapRendererPort {
    /**
     * Pans by.
     */
    panBy(delta: CameraPan): void;
    /**
     * Changes the zoom for by.
     */
    zoomBy(factor: number): void;
    /**
     * Changes the zoom for to.
     */
    zoomTo(level: number): void;
    /**
     * Moves the camera to the requested location.
     * @param options - Options that configure this operation.
     */
    goTo(coordinates: MapCoordinate, options?: CameraGoToOptions): void;
    /**
     * Returns camera state.
     */
    getCameraState(): MapCameraState;
    /**
     * Centers the camera on the selected satellite.
     * @param catalogIndex - Index of the item to process.
     */
    centerOnSatellite(catalogIndex: number, snapshot: SatellitePositionSnapshot): boolean;
    /**
     * Changes the active map projection mode.
     */
    setMode(mode: MapViewMode): void;
    /**
     * Sets day night enabled.
     */
    setDayNightEnabled(enabled: boolean): void;
    /**
     * Sets labels enabled.
     */
    setLabelsEnabled(enabled: boolean): void;
    /**
     * Sets grid enabled.
     */
    setGridEnabled(enabled: boolean): void;
    /**
     * Sets coverage enabled.
     */
    setCoverageEnabled(enabled: boolean): void;
    /**
     * Sets simulation time.
     */
    setSimulationTime(timestamp: number): void;
}

/**
 * Defines the map API status type.
 */
type MapApiStatus = "waiting" | "ready" | "failed";

/**
 * A single app-facing entry point for map state and camera commands.
 */
@Service()
export class MapApi {
    private readonly satelliteCatalog = inject(SatelliteCatalogStore);
    private readonly satellitePositions = inject(SatellitePositionStore);

    private readonly statusState = signal<MapApiStatus>("waiting");
    readonly ready = computed(() => this.statusState() === "ready");

    private readonly modeState = signal<MapViewMode>("globe");
    readonly mode = this.modeState.asReadonly();

    private readonly activeViewState = signal<DashboardView>("globe");
    readonly activeView = this.activeViewState.asReadonly();

    private readonly dayNightEnabledState = signal(false);
    readonly dayNightEnabled = this.dayNightEnabledState.asReadonly();

    private readonly labelsEnabledState = signal(true);
    readonly labelsEnabled = this.labelsEnabledState.asReadonly();

    private readonly gridEnabledState = signal(false);
    readonly gridEnabled = this.gridEnabledState.asReadonly();

    private readonly coverageEnabledState = signal(false);
    readonly coverageEnabled = this.coverageEnabledState.asReadonly();

    private renderer?: MapRendererPort;
    private failure?: unknown;

    readonly camera: MapCameraApi = Object.freeze({
        panBy: (delta: CameraPan): void => {
            const renderer = this.requireRenderer();
            assertFinite(delta.x, "Camera pan x");
            assertFinite(delta.y, "Camera pan y");
            renderer.panBy(delta);
        },
        zoomBy: (factor: number): void => {
            const renderer = this.requireRenderer();
            assertPositiveFinite(factor, "Zoom factor");
            renderer.zoomBy(factor);
        },
        zoomTo: (level: number): void => {
            const renderer = this.requireRenderer();
            assertPositiveFinite(level, "Zoom level");
            renderer.zoomTo(level);
        },
        goTo: (coordinates: MapCoordinate, options?: CameraGoToOptions): void => {
            const renderer = this.requireRenderer();
            assertFinite(coordinates.latitude, "Latitude");
            assertFinite(coordinates.longitude, "Longitude");
            if (options?.zoom !== undefined) assertPositiveFinite(options.zoom, "Zoom level");
            this.satellitePositions.stopFollowingSatellite();
            renderer.goTo(coordinates, options);
        },
        getState: (): MapCameraState => freezeCameraState(this.requireRenderer().getCameraState())
    });

    /**
     * @internal Called by MapView when its renderer is created.
     */
    attachRenderer(renderer: MapRendererPort): void {
        if (this.renderer) throw new Error("A map renderer is already attached.");
        if (this.statusState() === "failed") {
            throw new MapUnavailableError("The map renderer previously failed.", this.failure);
        }

        this.renderer = renderer;
        try {
            renderer.setMode(this.modeState());
            renderer.setDayNightEnabled(this.dayNightEnabledState());
            renderer.setLabelsEnabled(this.labelsEnabledState());
            renderer.setGridEnabled(this.gridEnabledState());
            renderer.setCoverageEnabled(this.coverageEnabledState());
            this.statusState.set("ready");
        } catch (error) {
            this.fail(error);
            throw error;
        }
    }

    /**
     * @internal Called by MapView when its renderer is destroyed.
     */
    detachRenderer(renderer: MapRendererPort): void {
        if (this.renderer !== renderer) return;
        this.renderer = undefined;
        if (this.statusState() !== "failed") this.statusState.set("waiting");
    }

    /**
     * @internal Records fatal startup, asset, or WebGL context errors.
     */
    fail(error: unknown): void {
        if (this.statusState() === "failed") return;
        this.failure = error;
        this.statusState.set("failed");
    }

    /**
     * Changes the active map projection mode.
     */
    setMode(mode: MapViewMode): void {
        this.renderer?.setMode(mode);
        this.modeState.set(mode);
        this.activeViewState.set(mode === "globe" ? "globe" : "map");
    }

    /**
     * Sets active view.
     */
    setActiveView(view: DashboardView): void {
        if (view === "polar") {
            this.activeViewState.set(view);
            return;
        }

        this.setMode(view === "map" ? "mercator" : "globe");
    }

    /**
     * Sets layer enabled.
     */
    setLayerEnabled(layer: MapLayer, enabled: boolean): void {
        const renderer = this.requireRenderer();
        switch (layer) {
            case "dayNight":
                renderer.setDayNightEnabled(enabled);
                this.dayNightEnabledState.set(enabled);
                return;
            case "labels":
                renderer.setLabelsEnabled(enabled);
                this.labelsEnabledState.set(enabled);
                return;
            case "grid":
                renderer.setGridEnabled(enabled);
                this.gridEnabledState.set(enabled);
                return;
            case "coverage":
                renderer.setCoverageEnabled(enabled);
                this.coverageEnabledState.set(enabled);
                return;
        }
    }

    /**
     * Focuses satellite.
     */
    focusSatellite(satelliteId: string): void {
        const catalogIndex = this.catalogIndexFor(satelliteId);
        if (this.activeViewState() === "polar") {
            this.satellitePositions.stopFollowingSatellite();
            return;
        }

        const renderer = this.requireRenderer();
        const snapshot = this.satellitePositions.positions();
        if (!snapshot) {
            throw new MapTargetUnavailableError(
                `Satellite ${satelliteId} has no current map position.`
            );
        }
        if (!renderer.centerOnSatellite(catalogIndex, snapshot)) {
            throw new MapTargetUnavailableError(
                `Satellite ${satelliteId} has no current map position.`
            );
        }
        this.satellitePositions.stopFollowingSatellite();
    }

    /**
     * Keeps the camera centered on the selected satellite.
     */
    followSatellite(satelliteId: string): void {
        const catalogIndex = this.catalogIndexFor(satelliteId);
        if (this.activeViewState() !== "polar") this.requireRenderer();
        if (!this.satellitePositions.startFollowingSatellite(catalogIndex)) {
            throw new MapTargetUnavailableError(`Satellite ${satelliteId} cannot be followed.`);
        }
    }

    /**
     * Stops following satellite.
     */
    stopFollowingSatellite(): void {
        if (this.activeViewState() !== "polar") this.requireRenderer();
        this.satellitePositions.stopFollowingSatellite();
    }

    /**
     * Returns the active renderer or throws if it is unavailable.
     */
    private requireRenderer(): MapRendererPort {
        if (this.statusState() === "failed") {
            throw new MapUnavailableError("The map renderer has failed.", this.failure);
        }
        if (!this.renderer) throw new MapUnavailableError("The map renderer is not ready yet.");
        return this.renderer;
    }

    /**
     * Returns the catalog index for the requested satellite.
     */
    private catalogIndexFor(satelliteId: string): number {
        const catalogIndex = this.satelliteCatalog
            .satellites()
            .findIndex((satellite) => satellite.id === satelliteId);
        if (catalogIndex < 0) {
            throw new MapTargetUnavailableError(`Satellite ${satelliteId} was not found.`);
        }
        return catalogIndex;
    }
}

/**
 * Defines the map unavailable error class.
 */
export class MapUnavailableError extends Error {
    /**
     * Creates a new map unavailable error instance.
     */
    constructor(message: string, cause?: unknown) {
        super(message, { cause });
        this.name = "MapUnavailableError";
    }
}

/**
 * Defines the map target unavailable error class.
 */
export class MapTargetUnavailableError extends Error {
    /**
     * Creates a new map target unavailable error instance.
     */
    constructor(message: string) {
        super(message);
        this.name = "MapTargetUnavailableError";
    }
}

/**
 * Converts GPS coordinates to map coordinates.
 */
export function gpsCoordinatesToMapCoordinate(coordinates: GPSCoordinates): MapCoordinate {
    return { latitude: coordinates[0], longitude: coordinates[1] };
}

/**
 * Throws an error if the value is not finite.
 * @param value - Value to use for this operation.
 */
function assertFinite(value: number, name: string): void {
    if (!Number.isFinite(value)) throw new RangeError(`${name} must be a finite number.`);
}

/**
 * Throws an error if the value is not positive and finite.
 * @param value - Value to use for this operation.
 */
function assertPositiveFinite(value: number, name: string): void {
    assertFinite(value, name);
    if (value <= 0) throw new RangeError(`${name} must be greater than zero.`);
}

/**
 * Captures the camera state before the interaction begins.
 */
function freezeCameraState(state: MapCameraState): MapCameraState {
    return Object.freeze({
        center: Object.freeze({ ...state.center }),
        zoom: state.zoom,
        mode: state.mode
    });
}
