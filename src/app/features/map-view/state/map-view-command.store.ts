import { Service, signal } from "@angular/core";
import type { GPSCoordinates } from "../../../shared/models/gps-coordinates.model";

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
    private readonly centerRequestState = signal<LocationCenterRequest | null>(null);
    readonly centerRequest = this.centerRequestState.asReadonly();

    private readonly zoomRequestsState = signal<readonly ZoomRequest[]>([]);
    readonly zoomRequests = this.zoomRequestsState.asReadonly();

    private centerRequestId = 0;
    private zoomRequestId = 0;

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
