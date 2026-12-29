import { computed, OnDestroy, Service, signal } from "@angular/core";
import { Subject } from "rxjs";
import type { Satellite } from "../../../core/models/satellite/satellite.model";
import { packSatelliteOrbitCatalog } from "../engine/orbit/satellite-orbit-data";
import type {
    OrbitDisplayMode,
    SatelliteOrbit,
    SatelliteOrbitBatch,
    SatellitePositionSnapshot,
    SatellitePositionStreamEvent,
    SatellitePropagationRequest,
    SatellitePropagationResponse
} from "../engine/orbit/satellite-position.model";
import {
    ORBIT_PREDICTION_DEFAULT_REVOLUTIONS,
    ORBIT_PREDICTION_MAX_REVOLUTIONS,
    ORBIT_PREDICTION_MIN_REVOLUTIONS,
    SATELLITE_POSITION_STRIDE
} from "../engine/orbit/satellite-position.model";

const WORKER_CLOCK_SYNC_INTERVAL_MS = 1000;

/**
 * Describes the worker clock sync contract.
 */
interface WorkerClockSync {
    sentAt: number;
    simulationTime: number;
    playing: boolean;
    rate: number;
}

/**
 * Stores satellite position state.
 */
@Service()
export class SatellitePositionStore implements OnDestroy {
    /**
     * SIGNALS
     */
    readonly positions = signal<SatellitePositionSnapshot | null>(null);
    private readonly positionStreamState = new Subject<SatellitePositionStreamEvent>();
    readonly positionStream = this.positionStreamState.asObservable();
    private readonly selectedSatelliteState = signal<Satellite | null>(null);
    readonly selectedSatellite = this.selectedSatelliteState.asReadonly();
    private readonly selectionChangesState = new Subject<Satellite | null>();
    readonly selectionChanges = this.selectionChangesState.asObservable();
    private readonly selectedSatelliteCatalogIndexState = signal<number | null>(null);
    readonly selectedSatelliteCatalogIndex = this.selectedSatelliteCatalogIndexState.asReadonly();
    private readonly followedSatelliteCatalogIndexState = signal<number | null>(null);
    readonly followedSatelliteCatalogIndex = this.followedSatelliteCatalogIndexState.asReadonly();
    readonly isTracking = computed(() => this.followedSatelliteCatalogIndexState() !== null);
    private readonly selectedOrbitState = signal<SatelliteOrbit | null>(null);
    readonly selectedOrbit = this.selectedOrbitState.asReadonly();
    private readonly allOrbitsState = signal<readonly SatelliteOrbitBatch[]>([]);
    readonly allOrbits = this.allOrbitsState.asReadonly();
    private readonly orbitDisplayModeState = signal<OrbitDisplayMode>("selected");
    readonly orbitDisplayMode = this.orbitDisplayModeState.asReadonly();
    private readonly activeSatelliteCatalogIndicesState = signal<ReadonlySet<number>>(new Set());
    readonly activeSatelliteCatalogIndices = this.activeSatelliteCatalogIndicesState.asReadonly();
    private readonly orbitRevolutionsState = signal(ORBIT_PREDICTION_DEFAULT_REVOLUTIONS);
    readonly orbitRevolutions = this.orbitRevolutionsState.asReadonly();
    /**
     * WORKER STATE
     */
    private readonly worker?: Worker;
    private catalog?: readonly Satellite[];
    private catalogRevision = 0;
    private activeSatellitesRevision = 0;
    private orbitRequestId = 0;
    private allOrbitRequestId = 0;
    private displayedAllOrbitRequestId = -1;
    private displayedAllOrbitBuildId = -1;
    private activePositionBatchId = -1;
    private catalogReady = false;
    private clockRevision = 0;
    private lastWorkerClockSync?: WorkerClockSync;
    private activeSatellites: readonly Satellite[] = [];
    private readonly activeSatelliteIds = new Set<string>();
    private readonly indexById = new Map<string, number>();
    /**
     * Handles visibility change.
     */
    private readonly handleVisibilityChange = (): void => {
        if (typeof document === "undefined") return;
        this.activePositionBatchId = -1;
        this.worker?.postMessage({ type: "setPaused", paused: document.hidden });
    };

    /**
     * Creates a new satellite position store instance.
     */
    public constructor() {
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
        if (typeof document !== "undefined") {
            document.addEventListener("visibilitychange", this.handleVisibilityChange);
            this.handleVisibilityChange();
        }
    }

    /**
     * Updates the satellite position store with the current catalog.
     */
    public setCatalog(satellites: readonly Satellite[]): void {
        if (satellites.length === 0) {
            this.stopFollowingSatellite();
            return;
        }
        if (!this.worker || satellites === this.catalog) return;

        this.catalog = satellites;
        this.catalogRevision += 1;
        this.catalogReady = false;
        this.orbitRequestId += 1;
        this.allOrbitRequestId += 1;
        this.displayedAllOrbitRequestId = -1;
        this.displayedAllOrbitBuildId = -1;
        this.allOrbitsState.set([]);
        this.activeSatellites = [];
        this.activeSatelliteIds.clear();
        this.activeSatelliteCatalogIndicesState.set(new Set());
        this.activePositionBatchId = -1;
        this.positions.set(null);
        this.selectedSatelliteState.set(null);
        this.selectedSatelliteCatalogIndexState.set(null);
        this.stopFollowingSatellite();
        this.selectedOrbitState.set(null);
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

    /**
     * Sets active satellites.
     */
    public setActiveSatellites(satellites: readonly Satellite[]): void {
        if (
            satellites.length === this.activeSatelliteIds.size &&
            satellites.every((satellite) => this.activeSatelliteIds.has(satellite.id))
        ) {
            return;
        }

        this.activeSatellites = satellites;
        this.activeSatelliteIds.clear();
        satellites.forEach((satellite) => this.activeSatelliteIds.add(satellite.id));
        const activeCatalogIndices = new Set<number>();
        for (const satellite of satellites) {
            const catalogIndex = this.indexById.get(satellite.id);
            if (catalogIndex !== undefined) activeCatalogIndices.add(catalogIndex);
        }
        this.activeSatelliteCatalogIndicesState.set(activeCatalogIndices);
        const selectedSatelliteCatalogIndex = this.selectedSatelliteCatalogIndexState();
        const selectedSatellite =
            selectedSatelliteCatalogIndex === null
                ? undefined
                : this.catalog?.[selectedSatelliteCatalogIndex];
        if (
            selectedSatelliteCatalogIndex !== null &&
            (!selectedSatellite || !this.activeSatelliteIds.has(selectedSatellite.id))
        ) {
            this.clearSelectedSatellite();
        }
        this.activeSatellitesRevision += 1;
        this.activePositionBatchId = -1;
        const snapshot = this.positions();
        // Filtering only changes visibility; reuse current orbital positions instead of
        // waiting for the worker to propagate the entire catalog again.
        if (snapshot && snapshot.catalogIndices.length === snapshot.activeSatelliteMask.length) {
            for (let row = 0; row < snapshot.catalogIndices.length; row += 1) {
                const satellite = this.catalog?.[snapshot.catalogIndices[row]];
                snapshot.activeSatelliteMask[row] =
                    satellite && this.activeSatelliteIds.has(satellite.id) ? 1 : 0;
            }
            snapshot.revision = this.activeSatellitesRevision;
            this.positionStreamState.next({
                type: "activeMask",
                revision: this.activeSatellitesRevision,
                activeSatelliteMask: snapshot.activeSatelliteMask
            });
        }
        this.sendActiveSatellites();
    }

    /** Sets which orbit paths are shown on the map. */
    public setOrbitDisplayMode(mode: OrbitDisplayMode): void {
        if (this.orbitDisplayModeState() === mode) return;

        this.orbitDisplayModeState.set(mode);
        this.allOrbitsState.set([]);
        this.displayedAllOrbitRequestId = -1;
        this.displayedAllOrbitBuildId = -1;
        if (mode === "all") {
            this.requestAllOrbits();
            return;
        }

        this.clearAllOrbits();
    }

    /**
     * Sets simulation clock.
     * @param simulationTime - Time used by this operation.
     */
    public setSimulationClock(simulationTime: number, playing: boolean, rate: number): void {
        const sentAt = monotonicTimestamp();
        const previous = this.lastWorkerClockSync;
        let timeJump = false;
        if (previous) {
            const elapsed = sentAt - previous.sentAt;
            const expectedSimulationTime =
                previous.simulationTime + (previous.playing ? elapsed * previous.rate : 0);
            const tolerance = Math.max(1000, rate * 25);
            const clockJump = Math.abs(simulationTime - expectedSimulationTime) > tolerance;
            timeJump = clockJump;
            const playbackChanged = previous.playing !== playing || previous.rate !== rate;
            const syncDue = elapsed >= WORKER_CLOCK_SYNC_INTERVAL_MS;
            if (!clockJump && !playbackChanged && !syncDue) return;
            if (clockJump) {
                // Only a true time jump invalidates sampled positions. Playback rate changes
                // alter how quickly we move through the same valid time-based trajectory.
                this.clockRevision += 1;
                this.activePositionBatchId = -1;
            }
        }

        this.lastWorkerClockSync = { sentAt, simulationTime, playing, rate };
        this.worker?.postMessage({
            type: "setClock",
            simulationTime,
            playing,
            rate,
            clockRevision: this.clockRevision,
            timeJump,
            sentAt
        });
    }

    /**
     * Sets the selected satellite's future orbit horizon.
     */
    public setOrbitRevolutions(revolutions: number): void {
        if (!Number.isFinite(revolutions)) return;

        const boundedRevolutions = Math.min(
            ORBIT_PREDICTION_MAX_REVOLUTIONS,
            Math.max(ORBIT_PREDICTION_MIN_REVOLUTIONS, revolutions)
        );
        if (boundedRevolutions === this.orbitRevolutionsState()) return;

        this.orbitRevolutionsState.set(boundedRevolutions);
    }

    /**
     * Selects satellite.
     * @param catalogIndex - Index of the item to process.
     */
    public selectSatellite(catalogIndex: number): Satellite | null {
        const satellite = this.catalog?.[catalogIndex];
        if (!satellite || !this.activeSatelliteIds.has(satellite.id)) return null;
        if (this.selectedSatelliteCatalogIndexState() === catalogIndex) return satellite;

        this.stopFollowingSatellite();
        this.selectedSatelliteState.set(satellite);
        this.selectedSatelliteCatalogIndexState.set(catalogIndex);
        this.selectedOrbitState.set(null);
        this.requestSelectedOrbit();
        this.selectionChangesState.next(satellite);
        return satellite;
    }

    /**
     * Clears selected satellite.
     */
    public clearSelectedSatellite(): void {
        const hadSelection = this.selectedSatelliteState() !== null;
        const requestId = ++this.orbitRequestId;
        this.selectedSatelliteState.set(null);
        this.selectedSatelliteCatalogIndexState.set(null);
        this.stopFollowingSatellite();
        this.selectedOrbitState.set(null);
        if (hadSelection) this.selectionChangesState.next(null);
        if (this.worker) {
            this.worker.postMessage({
                type: "clearOrbit",
                catalogRevision: this.catalogRevision,
                requestId
            });
        }
    }

    /**
     * Starts following satellite.
     * @param catalogIndex - Index of the item to process.
     */
    public startFollowingSatellite(catalogIndex: number): boolean {
        if (!this.catalog?.[catalogIndex]) return false;
        this.followedSatelliteCatalogIndexState.set(catalogIndex);
        return true;
    }

    /**
     * Stops following satellite.
     */
    public stopFollowingSatellite(): void {
        this.followedSatelliteCatalogIndexState.set(null);
    }

    /**
     * Releases resources when the component is destroyed.
     */
    public ngOnDestroy(): void {
        if (typeof document !== "undefined") {
            document.removeEventListener("visibilitychange", this.handleVisibilityChange);
        }
        this.worker?.terminate();
        this.positionStreamState.complete();
        this.selectionChangesState.complete();
    }

    /**
     * Handles worker message events.
     */
    private onWorkerMessage(response: SatellitePropagationResponse): void {
        if (response.catalogRevision !== this.catalogRevision) return;

        if (response.type === "initialized") {
            this.catalogReady = true;
            this.sendActiveSatellites();
            this.requestSelectedOrbit();
            if (this.orbitDisplayModeState() === "all") this.requestAllOrbits();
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

        if (response.type === "allOrbits") {
            if (
                response.requestId === this.allOrbitRequestId &&
                this.orbitDisplayModeState() === "all" &&
                this.displayedAllOrbitRequestId === response.requestId &&
                response.batch.buildId >= this.displayedAllOrbitBuildId
            ) {
                this.displayedAllOrbitBuildId = response.batch.buildId;
                this.allOrbitsState.update((batches) => {
                    if (response.batch.batchIndex > batches.length) return batches;
                    const nextBatches = [...batches];
                    nextBatches[response.batch.batchIndex] = response.batch;
                    return nextBatches;
                });
            }
            return;
        }

        if (response.type === "allOrbitsCompleted") {
            if (
                response.requestId === this.allOrbitRequestId &&
                this.orbitDisplayModeState() === "all" &&
                this.displayedAllOrbitRequestId === response.requestId &&
                response.buildId === this.displayedAllOrbitBuildId
            ) {
                this.allOrbitsState.update((batches) => batches.slice(0, response.batchCount));
            }
            return;
        }

        if (response.type === "positionBatchStarted") {
            if (response.batch.clockRevision !== this.clockRevision) return;
            const snapshot = this.positions();
            if (
                response.batch.revision !== this.activeSatellitesRevision ||
                !snapshot ||
                snapshot.positions.length / SATELLITE_POSITION_STRIDE !== response.satelliteCount
            ) {
                return;
            }

            this.activePositionBatchId = response.batch.batchId;
            if (response.batch.atomic) return;

            const sampleTimings = snapshot.sampleTimings;
            const previousEpoch = snapshot.sampleTime;
            for (let satellite = 0; satellite < response.satelliteCount; satellite += 1) {
                const timingOffset = satellite * 2;
                sampleTimings[timingOffset] += previousEpoch - response.batch.sampleTime;
            }

            snapshot.revision = response.batch.revision;
            snapshot.sampleTime = response.batch.sampleTime;
            snapshot.sampleDurationMs = response.batch.sampleDurationMs;
            snapshot.sampleTimings = sampleTimings;
            this.positionStreamState.next({
                type: "batchStarted",
                ...response.batch,
                satelliteCount: response.satelliteCount,
                sampleTimings
            });
            return;
        }

        if (response.type === "positionChunk") {
            const snapshot = this.positions();
            const chunk = response.chunk;
            const satelliteCount = chunk.positions.length / SATELLITE_POSITION_STRIDE;
            if (
                chunk.clockRevision !== this.clockRevision ||
                chunk.batchId !== this.activePositionBatchId ||
                chunk.revision !== this.activeSatellitesRevision ||
                !snapshot ||
                chunk.start < 0 ||
                chunk.start + satelliteCount > snapshot.catalogIndices.length
            ) {
                return;
            }

            const positionOffset = chunk.start * SATELLITE_POSITION_STRIDE;
            const timingOffset = chunk.start * 2;
            snapshot.positions.set(chunk.positions, positionOffset);
            snapshot.validPositionMask.set(chunk.validPositionMask, chunk.start);
            snapshot.activeSatelliteMask.set(chunk.activeSatelliteMask, chunk.start);
            snapshot.catalogIndices.set(chunk.catalogIndices, chunk.start);
            for (let satellite = 0; satellite < satelliteCount; satellite += 1) {
                const rowTimingOffset = timingOffset + satellite * 2;
                snapshot.sampleTimings[rowTimingOffset] = 0;
                snapshot.sampleTimings[rowTimingOffset + 1] = chunk.sampleDurationMs;
            }

            this.positionStreamState.next({ type: "chunk", ...chunk });
            return;
        }

        if (response.type === "positionBatchCompleted") {
            if (
                response.clockRevision === this.clockRevision &&
                response.batchId === this.activePositionBatchId
            ) {
                this.activePositionBatchId = -1;
            }
            return;
        }

        if (
            response.snapshot.clockRevision === this.clockRevision &&
            response.snapshot.revision === this.activeSatellitesRevision
        ) {
            this.activePositionBatchId = -1;
            this.positions.set(response.snapshot);
        }
    }

    /**
     * Sends the active satellite mask to the position worker.
     */
    private sendActiveSatellites(): void {
        if (!this.worker || !this.catalogReady) return;

        const indices: number[] = [];
        for (const satellite of this.activeSatellites) {
            const index = this.indexById.get(satellite.id);
            if (index !== undefined) indices.push(index);
        }

        // The worker stores these indexes in a Set, so catalog order is not needed here.
        const activeSatelliteIndices = new Uint32Array(indices);
        const request: SatellitePropagationRequest = {
            type: "setActiveSatellites",
            catalogRevision: this.catalogRevision,
            revision: this.activeSatellitesRevision,
            activeSatelliteIndices,
            hasPositionSnapshot: (this.positions()?.positions.length ?? 0) > 0
        };
        this.worker.postMessage(request, [activeSatelliteIndices.buffer]);
    }

    /** Requests orbit paths for the current active satellite filter. */
    private requestAllOrbits(): void {
        if (!this.worker || !this.catalogReady || this.orbitDisplayModeState() !== "all") return;

        const requestId = ++this.allOrbitRequestId;
        this.displayedAllOrbitRequestId = requestId;
        this.displayedAllOrbitBuildId = -1;
        this.allOrbitsState.set([]);
        this.worker.postMessage({
            type: "allOrbits",
            catalogRevision: this.catalogRevision,
            requestId
        });
    }

    /** Cancels pending all-orbit propagation in the worker. */
    private clearAllOrbits(): void {
        const requestId = ++this.allOrbitRequestId;
        this.displayedAllOrbitRequestId = -1;
        this.displayedAllOrbitBuildId = -1;
        this.worker?.postMessage({
            type: "clearAllOrbits",
            catalogRevision: this.catalogRevision,
            requestId
        });
    }

    /**
     * Requests the maximum supported orbit buffer for the selected satellite.
     */
    private requestSelectedOrbit(): void {
        const catalogIndex = this.selectedSatelliteCatalogIndexState();
        if (!this.worker || !this.catalogReady || catalogIndex === null) return;

        const request: SatellitePropagationRequest = {
            type: "orbit",
            catalogRevision: this.catalogRevision,
            requestId: ++this.orbitRequestId,
            catalogIndex,
            revolutions: ORBIT_PREDICTION_MAX_REVOLUTIONS
        };
        this.worker.postMessage(request);
    }
}

/**
 * Returns the current monotonic timestamp in milliseconds.
 */
function monotonicTimestamp(): number {
    if (typeof performance === "undefined") return Date.now();
    return performance.timeOrigin + performance.now();
}
