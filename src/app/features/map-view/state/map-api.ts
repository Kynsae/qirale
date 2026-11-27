import { computed, inject, Service, signal } from "@angular/core";
import type { GPSCoordinates } from "../../../core/models/geo/gps-coordinates.model";
import { SatelliteCatalogStore } from "../../satellite-catalog/state/satellite-catalog.store";
import type { MapViewMode } from "../models/map-view-mode";
import type { SatellitePositionSnapshot } from "../engine/orbit/satellite-position.model";
import { SatellitePositionStore } from "./satellite-position.store";

export interface MapCoordinate {
    readonly latitude: number;
    readonly longitude: number;
}

export interface CameraPan {
    readonly x: number;
    readonly y: number;
}

export interface CameraGoToOptions {
    readonly zoom?: number;
}

export interface MapCameraState {
    readonly center: MapCoordinate;
    readonly zoom: number;
    readonly mode: MapViewMode;
}

export interface MapCameraApi {
    panBy(delta: CameraPan): void;
    zoomBy(factor: number): void;
    zoomTo(level: number): void;
    goTo(coordinates: MapCoordinate, options?: CameraGoToOptions): void;
    getState(): MapCameraState;
}

export type MapLayer = "dayNight" | "labels" | "grid" | "coverage";
export type DashboardView = "polar" | "globe" | "map";

/** Renderer operations available to the app-facing map facade. */
export interface MapRendererPort {
    panBy(delta: CameraPan): void;
    zoomBy(factor: number): void;
    zoomTo(level: number): void;
    goTo(coordinates: MapCoordinate, options?: CameraGoToOptions): void;
    getCameraState(): MapCameraState;
    centerOnSatellite(catalogIndex: number, snapshot: SatellitePositionSnapshot): boolean;
    setMode(mode: MapViewMode): void;
    setDayNightEnabled(enabled: boolean): void;
    setLabelsEnabled(enabled: boolean): void;
    setGridEnabled(enabled: boolean): void;
    setCoverageEnabled(enabled: boolean): void;
    setSimulationTime(timestamp: number): void;
}

type MapApiStatus = "waiting" | "ready" | "failed";

/** A single app-facing entry point for map state and camera commands. */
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

    /** @internal Called by MapView when its renderer is created. */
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

    /** @internal Called by MapView when its renderer is destroyed. */
    detachRenderer(renderer: MapRendererPort): void {
        if (this.renderer !== renderer) return;
        this.renderer = undefined;
        if (this.statusState() !== "failed") this.statusState.set("waiting");
    }

    /** @internal Records fatal startup, asset, or WebGL context errors. */
    fail(error: unknown): void {
        if (this.statusState() === "failed") return;
        this.failure = error;
        this.statusState.set("failed");
    }

    setMode(mode: MapViewMode): void {
        this.renderer?.setMode(mode);
        this.modeState.set(mode);
        this.activeViewState.set(mode === "globe" ? "globe" : "map");
    }

    setActiveView(view: DashboardView): void {
        if (view === "polar") {
            this.activeViewState.set(view);
            return;
        }

        this.setMode(view === "map" ? "mercator" : "globe");
    }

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

    followSatellite(satelliteId: string): void {
        const catalogIndex = this.catalogIndexFor(satelliteId);
        if (this.activeViewState() !== "polar") this.requireRenderer();
        if (!this.satellitePositions.startFollowingSatellite(catalogIndex)) {
            throw new MapTargetUnavailableError(`Satellite ${satelliteId} cannot be followed.`);
        }
    }

    stopFollowingSatellite(): void {
        if (this.activeViewState() !== "polar") this.requireRenderer();
        this.satellitePositions.stopFollowingSatellite();
    }

    private requireRenderer(): MapRendererPort {
        if (this.statusState() === "failed") {
            throw new MapUnavailableError("The map renderer has failed.", this.failure);
        }
        if (!this.renderer) throw new MapUnavailableError("The map renderer is not ready yet.");
        return this.renderer;
    }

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

export class MapUnavailableError extends Error {
    constructor(message: string, cause?: unknown) {
        super(message, { cause });
        this.name = "MapUnavailableError";
    }
}

export class MapTargetUnavailableError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "MapTargetUnavailableError";
    }
}

export function gpsCoordinatesToMapCoordinate(coordinates: GPSCoordinates): MapCoordinate {
    return { latitude: coordinates[0], longitude: coordinates[1] };
}

function assertFinite(value: number, name: string): void {
    if (!Number.isFinite(value)) throw new RangeError(`${name} must be a finite number.`);
}

function assertPositiveFinite(value: number, name: string): void {
    assertFinite(value, name);
    if (value <= 0) throw new RangeError(`${name} must be greater than zero.`);
}

function freezeCameraState(state: MapCameraState): MapCameraState {
    return Object.freeze({
        center: Object.freeze({ ...state.center }),
        zoom: state.zoom,
        mode: state.mode
    });
}
