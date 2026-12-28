import { computed, DestroyRef, effect, inject, Service, signal, untracked } from "@angular/core";
import type { Satellite } from "../../../core/models/satellite/satellite.model";
import type { GPSCoordinates } from "../../../core/models/geo/gps-coordinates.model";
import { SimulationClockManager } from "../../../core/services/simulation-clock-manager";
import { UserLocationManager } from "../../../core/services/user-location-manager";
import { SatelliteCatalogStore } from "../../satellite-catalog/state/satellite-catalog.store";
import { packSatelliteOrbitCatalog } from "../engine/orbit/satellite-orbit-data";
import {
    buildColorization,
    isDynamicProperty,
    needsObserverLocation,
    type ColorizeSelection,
    type DynamicProperty
} from "./colorize";
import type { ColorizeMetricsRequest, ColorizeMetricsResponse } from "./colorize-metrics.model";

const METRICS_REFRESH_INTERVAL_MS = 2000;

interface MetricsJob {
    id: number;
    generation: number;
    catalogRevision: number;
    satellites: readonly Satellite[];
    property: DynamicProperty;
    location: GPSCoordinates | null;
    timestamp: number;
}

interface MetricsResult {
    satellites: readonly Satellite[];
    property: DynamicProperty;
    location: GPSCoordinates | null;
    values: Float64Array;
}

@Service()
export class ColorizeStore {
    private readonly catalog = inject(SatelliteCatalogStore);
    private readonly clock = inject(SimulationClockManager);
    private readonly userLocation = inject(UserLocationManager);
    private readonly destroyRef = inject(DestroyRef);
    private readonly selectionState = signal<ColorizeSelection | null>(null);
    private readonly metricsResult = signal<MetricsResult | null>(null);
    private readonly errorState = signal<string | null>(null);

    readonly selection = this.selectionState.asReadonly();
    readonly error = computed(() => {
        const selection = this.selection();
        return selection?.kind === "value" && isDynamicProperty(selection.property)
            ? this.errorState()
            : null;
    });
    readonly locationRequired = computed(() => {
        const selection = this.selection();
        return (
            selection?.kind === "value" &&
            needsObserverLocation(selection.property) &&
            !this.userLocation.location()
        );
    });
    private readonly matchingMetrics = computed(() => {
        const selection = this.selection();
        if (selection?.kind !== "value" || !isDynamicProperty(selection.property)) return null;
        const location = needsObserverLocation(selection.property)
            ? this.userLocation.location()
            : null;
        const result = this.metricsResult();
        return result?.property === selection.property &&
            result.satellites === this.catalog.satellites() &&
            sameLocation(result.location, location)
            ? result
            : null;
    });
    readonly calculating = computed(() => {
        const selection = this.selection();
        return (
            selection?.kind === "value" &&
            isDynamicProperty(selection.property) &&
            !this.locationRequired() &&
            !this.matchingMetrics() &&
            !this.error()
        );
    });
    readonly colorization = computed(() =>
        buildColorization(
            this.catalog.satellites(),
            this.selection(),
            this.matchingMetrics()?.values ?? null
        )
    );

    private worker: Worker | null = null;
    private workerCatalog: readonly Satellite[] | null = null;
    private catalogRevision = 0;
    private generation = 0;
    private nextJobId = 0;
    private running: MetricsJob | null = null;
    private pending: MetricsJob | null = null;
    private lastClockSample: { time: number; wall: number; rate: number; playing: boolean } | null =
        null;

    public constructor() {
        effect(() => {
            const selection = this.selection();
            const satellites = this.catalog.satellites();
            const location = this.userLocation.location();
            untracked(() => this.configure(selection, satellites, location));
        });
        effect(() => {
            const selection = this.selection();
            if (
                selection?.kind !== "value" ||
                !isDynamicProperty(selection.property) ||
                (needsObserverLocation(selection.property) && !this.userLocation.location())
            ) {
                this.lastClockSample = null;
                return;
            }
            const time = this.clock.currentTime();
            const rate = this.clock.rate();
            const playing = this.clock.isPlaying();
            const wall = performance.now();
            const previous = this.lastClockSample;
            this.lastClockSample = { time, wall, rate, playing };
            if (!previous) return;
            const expected =
                previous.time + (previous.playing ? (wall - previous.wall) * previous.rate : 0);
            const changedWhilePaused = !previous.playing && time !== previous.time;
            const clockModeChanged = previous.playing !== playing || previous.rate !== rate;
            if (
                changedWhilePaused ||
                clockModeChanged ||
                Math.abs(time - expected) > Math.max(1000, previous.rate * 250)
            ) {
                untracked(() => {
                    this.generation += 1;
                    this.queueCurrent(time);
                });
            }
        });
        const timer = window.setInterval(() => {
            if (this.clock.isPlaying()) this.queueCurrent(this.clock.getCurrentTime());
        }, METRICS_REFRESH_INTERVAL_MS);
        this.destroyRef.onDestroy(() => {
            window.clearInterval(timer);
            this.worker?.terminate();
        });
    }

    public select(selection: ColorizeSelection | null): void {
        this.selectionState.set(selection);
    }

    private configure(
        selection: ColorizeSelection | null,
        satellites: readonly Satellite[],
        location: GPSCoordinates | null
    ): void {
        this.generation += 1;
        this.pending = null;
        if (
            selection?.kind !== "value" ||
            !isDynamicProperty(selection.property) ||
            !satellites.length ||
            (needsObserverLocation(selection.property) && !location)
        )
            return;
        if (!this.ensureWorker()) return;
        if (this.workerCatalog !== satellites) {
            this.workerCatalog = satellites;
            this.catalogRevision += 1;
            const orbitalElements = packSatelliteOrbitCatalog(satellites);
            const request: ColorizeMetricsRequest = {
                type: "initialize",
                catalogRevision: this.catalogRevision,
                orbitalElements
            };
            this.worker!.postMessage(request, [orbitalElements.buffer]);
        }
        this.queueCurrent(this.clock.getCurrentTime());
    }

    private queueCurrent(timestamp: number): void {
        const selection = this.selection();
        const satellites = this.catalog.satellites();
        if (
            selection?.kind !== "value" ||
            !isDynamicProperty(selection.property) ||
            !satellites.length
        )
            return;
        const location = needsObserverLocation(selection.property)
            ? this.userLocation.location()
            : null;
        if (needsObserverLocation(selection.property) && !location) return;
        if (!this.worker || this.workerCatalog !== satellites) {
            this.configure(selection, satellites, this.userLocation.location());
            return;
        }
        this.pending = {
            id: ++this.nextJobId,
            generation: this.generation,
            catalogRevision: this.catalogRevision,
            satellites,
            property: selection.property,
            location,
            timestamp
        };
        this.pump();
    }

    private pump(): void {
        if (this.running || !this.pending || !this.worker) return;
        const job = this.pending;
        this.pending = null;
        this.running = job;
        this.errorState.set(null);
        const request: ColorizeMetricsRequest = {
            type: "calculate",
            requestId: job.id,
            catalogRevision: job.catalogRevision,
            property: job.property,
            timestamp: job.timestamp,
            location: job.location
        };
        this.worker.postMessage(request);
    }

    private ensureWorker(): boolean {
        if (this.worker) return true;
        try {
            this.worker = new Worker(new URL("./colorize-metrics.worker", import.meta.url), {
                type: "module"
            });
            this.worker.onmessage = ({ data }: MessageEvent<ColorizeMetricsResponse>): void =>
                this.onResult(data);
            this.worker.onerror = (): void => {
                this.worker?.terminate();
                this.worker = null;
                this.workerCatalog = null;
                this.running = null;
                this.pending = null;
                this.errorState.set("COULD NOT CALCULATE VALUES");
            };
            return true;
        } catch {
            this.errorState.set("COULD NOT CALCULATE VALUES");
            return false;
        }
    }

    private onResult(response: ColorizeMetricsResponse): void {
        const job = this.running;
        if (
            !job ||
            response.requestId !== job.id ||
            response.catalogRevision !== job.catalogRevision
        )
            return;
        this.running = null;
        if (job.generation === this.generation) {
            if (response.type === "values") {
                this.metricsResult.set({
                    satellites: job.satellites,
                    property: job.property,
                    location: job.location,
                    values: response.values
                });
            } else {
                this.errorState.set("COULD NOT CALCULATE VALUES");
                console.error(response.message);
            }
        }
        this.pump();
    }
}

function sameLocation(left: GPSCoordinates | null, right: GPSCoordinates | null): boolean {
    return (
        left === right ||
        (left !== null && right !== null && left[0] === right[0] && left[1] === right[1])
    );
}
