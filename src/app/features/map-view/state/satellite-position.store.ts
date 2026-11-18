import { computed, OnDestroy, Service, signal } from "@angular/core";
import type { Satellite } from "../../satellite-catalog/domain/satellite.model";
import { packSatelliteOrbitCatalog } from "../engine/orbit/satellite-orbit-data";
import type {
    SatelliteOrbit,
    SatellitePositionSnapshot,
    SatellitePropagationRequest,
    SatellitePropagationResponse
} from "../engine/orbit/satellite-position.model";

export interface SatelliteCenterRequest {
    catalogIndex: number;
    requestId: number;
}

@Service()
export class SatellitePositionStore implements OnDestroy {
    /** SIGNALS */
    readonly positions = signal<SatellitePositionSnapshot | null>(null);
    private readonly selectedSatelliteState = signal<Satellite | null>(null);
    readonly selectedSatellite = this.selectedSatelliteState.asReadonly();
    private readonly selectedSatelliteCatalogIndexState = signal<number | null>(null);
    readonly selectedSatelliteCatalogIndex = this.selectedSatelliteCatalogIndexState.asReadonly();
    private readonly followedSatelliteCatalogIndexState = signal<number | null>(null);
    readonly followedSatelliteCatalogIndex = this.followedSatelliteCatalogIndexState.asReadonly();
    readonly isTracking = computed(() => this.followedSatelliteCatalogIndexState() !== null);
    private readonly selectedOrbitState = signal<SatelliteOrbit | null>(null);
    readonly selectedOrbit = this.selectedOrbitState.asReadonly();
    private readonly centerRequestState = signal<SatelliteCenterRequest | null>(null);
    readonly centerRequest = this.centerRequestState.asReadonly();

    /** WORKER STATE */
    private readonly worker?: Worker;
    private catalog?: readonly Satellite[];
    private catalogRevision = 0;
    private selectionRevision = 0;
    private orbitRequestId = 0;
    private centerRequestId = 0;
    private catalogReady = false;
    private selection: readonly Satellite[] = [];
    private readonly selectionIds = new Set<string>();
    private readonly indexById = new Map<string, number>();

    constructor() {
        if (typeof Worker === "undefined") {
            console.error("Satellite markers are unavailable because Web Workers are unsupported.");
            return;
        }

        try {
            this.worker = new Worker(
                new URL("../engine/orbit/satellite-position.worker", import.meta.url),
                { type: "module" }
            );
        } catch (error) {
            console.error("Could not start the satellite propagation worker.", error);
            return;
        }
        this.worker.onmessage = (event: MessageEvent<SatellitePropagationResponse>): void => {
            this.onWorkerMessage(event.data);
        };
        this.worker.onerror = (event: ErrorEvent): void => {
            console.error("The satellite propagation worker failed.", event.message);
        };
        this.worker.onmessageerror = (): void => {
            console.error("Could not read the satellite propagation worker response.");
        };
    }

    setCatalog(satellites: readonly Satellite[]): void {
        if (satellites.length === 0) {
            this.stopFollowingSatellite();
            return;
        }
        if (!this.worker || satellites === this.catalog) return;

        this.catalog = satellites;
        this.catalogRevision += 1;
        this.catalogReady = false;
        this.orbitRequestId += 1;
        this.positions.set(null);
        this.selectedSatelliteState.set(null);
        this.selectedSatelliteCatalogIndexState.set(null);
        this.stopFollowingSatellite();
        this.selectedOrbitState.set(null);
        this.centerRequestState.set(null);
        this.indexById.clear();
        satellites.forEach((satellite, index) => this.indexById.set(satellite.id, index));

        const orbitalElements = packSatelliteOrbitCatalog(satellites);
        const request: SatellitePropagationRequest = {
            type: "initialize",
            catalogRevision: this.catalogRevision,
            orbitalElements
        };
        this.worker.postMessage(request, [orbitalElements.buffer]);
    }

    setSelection(satellites: readonly Satellite[]): void {
        if (
            satellites.length === this.selectionIds.size &&
            satellites.every((satellite) => this.selectionIds.has(satellite.id))
        ) {
            return;
        }

        this.selection = satellites;
        this.selectionIds.clear();
        satellites.forEach((satellite) => this.selectionIds.add(satellite.id));
        const activeCatalogIndex = this.selectedSatelliteCatalogIndexState();
        const activeSatellite =
            activeCatalogIndex === null ? undefined : this.catalog?.[activeCatalogIndex];
        if (
            activeCatalogIndex !== null &&
            (!activeSatellite || !this.selectionIds.has(activeSatellite.id))
        ) {
            this.clearSelectedSatellite();
        }
        this.selectionRevision += 1;
        this.sendSelection();
    }

    selectSatellite(catalogIndex: number): Satellite | null {
        const satellite = this.catalog?.[catalogIndex];
        if (!satellite || !this.selectionIds.has(satellite.id)) return null;
        if (this.selectedSatelliteCatalogIndexState() === catalogIndex) return satellite;

        this.stopFollowingSatellite();
        this.centerRequestState.set(null);
        this.selectedSatelliteState.set(satellite);
        this.selectedSatelliteCatalogIndexState.set(catalogIndex);
        this.selectedOrbitState.set(null);
        const requestId = ++this.orbitRequestId;
        if (this.worker && this.catalogReady) {
            const request: SatellitePropagationRequest = {
                type: "orbit",
                catalogRevision: this.catalogRevision,
                requestId,
                catalogIndex
            };
            this.worker.postMessage(request);
        }
        return satellite;
    }

    clearSelectedSatellite(): void {
        const requestId = ++this.orbitRequestId;
        this.selectedSatelliteState.set(null);
        this.selectedSatelliteCatalogIndexState.set(null);
        this.stopFollowingSatellite();
        this.selectedOrbitState.set(null);
        this.centerRequestState.set(null);
        if (this.worker) {
            this.worker.postMessage({
                type: "clearOrbit",
                catalogRevision: this.catalogRevision,
                requestId
            });
        }
    }

    requestCenterOnSatellite(catalogIndex: number): void {
        this.centerRequestState.set({ catalogIndex, requestId: ++this.centerRequestId });
    }

    startFollowingSelectedSatellite(): boolean {
        const catalogIndex = this.selectedSatelliteCatalogIndexState();
        if (catalogIndex === null) return false;

        this.followedSatelliteCatalogIndexState.set(catalogIndex);
        return true;
    }

    stopFollowingSatellite(): void {
        this.followedSatelliteCatalogIndexState.set(null);
    }

    completeCenterRequest(requestId: number): void {
        if (this.centerRequestState()?.requestId === requestId) {
            this.centerRequestState.set(null);
        }
    }

    ngOnDestroy(): void {
        this.worker?.terminate();
    }

    private onWorkerMessage(response: SatellitePropagationResponse): void {
        if (response.catalogRevision !== this.catalogRevision) return;

        if (response.type === "initialized") {
            this.catalogReady = true;
            this.sendSelection();
            return;
        }

        if (response.type === "error") {
            console.error("Could not initialize satellite positions.", response.message);
            return;
        }

        if (response.type === "orbit") {
            if (response.requestId === this.orbitRequestId) {
                this.selectedOrbitState.set(response.orbit);
            }
            return;
        }

        if (response.snapshot.revision === this.selectionRevision) {
            this.positions.set(response.snapshot);
        }
    }

    private sendSelection(): void {
        if (!this.worker || !this.catalogReady) return;

        const indices: number[] = [];
        for (const satellite of this.selection) {
            const index = this.indexById.get(satellite.id);
            if (index !== undefined) indices.push(index);
        }
        indices.sort((left, right) => left - right);

        const selectedIndices = new Uint32Array(indices);
        const request: SatellitePropagationRequest = {
            type: "select",
            catalogRevision: this.catalogRevision,
            revision: this.selectionRevision,
            indices: selectedIndices
        };
        this.worker.postMessage(request, [selectedIndices.buffer]);
    }
}
