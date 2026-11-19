import { Service, signal } from "@angular/core";
import type { GPSCoordinates } from "../../../shared/models/gps-coordinates.model";
import type { MapViewMode } from "../models/map-view-mode";

export interface LocationCenterRequest {
    coordinates: GPSCoordinates;
    requestId: number;
}

export interface ZoomRequest {
    direction: "in" | "out";
    requestId: number;
}

@Service()
export class MapViewCommandStore {
    private readonly modeState = signal<MapViewMode>("globe");
    readonly mode = this.modeState.asReadonly();

    private readonly dayNightEnabledState = signal(false);
    readonly dayNightEnabled = this.dayNightEnabledState.asReadonly();

    private readonly labelsEnabledState = signal(true);
    readonly labelsEnabled = this.labelsEnabledState.asReadonly();

    private readonly gridEnabledState = signal(false);
    readonly gridEnabled = this.gridEnabledState.asReadonly();

    private readonly coverageEnabledState = signal(false);
    readonly coverageEnabled = this.coverageEnabledState.asReadonly();

    private readonly centerRequestState = signal<LocationCenterRequest | null>(null);
    readonly centerRequest = this.centerRequestState.asReadonly();

    private readonly zoomRequestsState = signal<readonly ZoomRequest[]>([]);
    readonly zoomRequests = this.zoomRequestsState.asReadonly();

    private centerRequestId = 0;
    private zoomRequestId = 0;

    requestMode(mode: MapViewMode): void {
        this.modeState.set(mode);
    }

    setDayNightEnabled(enabled: boolean): void {
        this.dayNightEnabledState.set(enabled);
    }

    setLabelsEnabled(enabled: boolean): void {
        this.labelsEnabledState.set(enabled);
    }

    setGridEnabled(enabled: boolean): void {
        this.gridEnabledState.set(enabled);
    }

    setCoverageEnabled(enabled: boolean): void {
        this.coverageEnabledState.set(enabled);
    }

    requestCenterOnLocation(coordinates: GPSCoordinates): void {
        this.centerRequestState.set({ coordinates, requestId: ++this.centerRequestId });
    }

    completeCenterRequest(requestId: number): void {
        if (this.centerRequestState()?.requestId === requestId) {
            this.centerRequestState.set(null);
        }
    }

    requestZoomIn(): void {
        this.enqueueZoom("in");
    }

    requestZoomOut(): void {
        this.enqueueZoom("out");
    }

    completeZoomRequests(requestId: number): void {
        this.zoomRequestsState.update((requests) =>
            requests.filter((request) => request.requestId > requestId)
        );
    }

    private enqueueZoom(direction: ZoomRequest["direction"]): void {
        this.zoomRequestsState.update((requests) => [
            ...requests,
            { direction, requestId: ++this.zoomRequestId }
        ]);
    }
}
