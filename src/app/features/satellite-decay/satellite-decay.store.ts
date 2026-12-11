import { computed, DestroyRef, effect, inject, Service, signal } from "@angular/core";
import { SimulationClockManager } from "../../core/services/simulation-clock-manager";
import type { Satellite } from "../../core/models/satellite/satellite.model";
import { SatellitePositionStore } from "../map-view/state/satellite-position.store";
import { SatelliteCatalogStore } from "../satellite-catalog/state/satellite-catalog.store";
import { packSatelliteOrbitCatalog } from "../map-view/engine/orbit/satellite-orbit-data";
import type {
    SatelliteDecayPrediction,
    SatelliteDecayWorkerRequest,
    SatelliteDecayWorkerResponse
} from "./satellite-decay.model";
import { SATELLITE_DECAY_CALCULATION_HORIZON_MS } from "./satellite-decay.model";

interface SelectedPredictionResult {
    fingerprint: string;
    prediction: SatelliteDecayPrediction;
}

interface CalculatedDecayEvent {
    fingerprint: string;
    crossingTime: number;
}

/** Calculates the selected satellite's fixed decay event from its orbital elements. */
@Service()
export class SatelliteDecayStore {
    private readonly destroyRef = inject(DestroyRef);
    private readonly satellitePositions = inject(SatellitePositionStore);
    private readonly satelliteCatalog = inject(SatelliteCatalogStore);
    private readonly simulationClock = inject(SimulationClockManager);
    private readonly worker?: Worker;

    private readonly selectedPredictionState = signal<SelectedPredictionResult | null>(null);
    // Crossing times hide decayed markers; impact coordinates are calculated only for the selection.
    private readonly decayEventsState = signal<ReadonlyMap<string, CalculatedDecayEvent>>(
        new Map()
    );
    readonly selectedPrediction = computed(() => {
        const satellite = this.satellitePositions.selectedSatellite();
        if (!satellite) return null;

        const result = this.selectedPredictionState();
        if (
            !result ||
            result.fingerprint !== orbitalFingerprint(satellite) ||
            result.prediction.satelliteId !== satellite.id
        ) {
            return null;
        }
        if (!satellite.meanMotion || satellite.meanMotion <= 0) return null;

        const simulationTime = this.simulationClock.currentTime();
        const nextRevolutionMs = (24 * 60 * 60 * 1000) / satellite.meanMotion;
        const predictionIsWithinNextRevolution =
            result.prediction.crossingTime - simulationTime <= nextRevolutionMs;
        return predictionIsWithinNextRevolution ? result.prediction : null;
    });

    readonly decayedCatalogIndices = computed(() => {
        const simulationTime = this.simulationClock.currentTime();
        const catalog = this.satelliteCatalog.satellites();
        const decayEvents = this.decayEventsState();
        const hiddenIndices = new Set<number>();

        catalog.forEach((satellite, catalogIndex) => {
            const event = decayEvents.get(satellite.id);
            if (
                event &&
                event.fingerprint === orbitalFingerprint(satellite) &&
                simulationTime >= event.crossingTime
            ) {
                hiddenIndices.add(catalogIndex);
            }
        });

        return hiddenIndices;
    });

    private requestId = 0;
    private lastRequestedSatelliteId: string | null = null;
    private lastRequestedFingerprint: string | null = null;

    constructor() {
        if (typeof Worker !== "undefined") {
            try {
                this.worker = new Worker(new URL("./satellite-decay.worker", import.meta.url), {
                    type: "module"
                });
                this.worker.onmessage = (
                    event: MessageEvent<SatelliteDecayWorkerResponse>
                ): void => {
                    this.onPredictionResponse(event.data);
                };
                this.worker.onerror = (event: ErrorEvent): void => {
                    console.error("The satellite decay prediction worker failed.", event.message);
                };
                this.worker.onmessageerror = (): void => {
                    console.error("Could not read the satellite decay prediction response.");
                };
                this.destroyRef.onDestroy(() => this.worker?.terminate());
            } catch (error) {
                console.error("Could not start the satellite decay prediction worker.", error);
            }
        }

        effect(() => {
            const satellite = this.satellitePositions.selectedSatellite();
            const catalogIndex = this.satellitePositions.selectedSatelliteCatalogIndex();

            if (!satellite || catalogIndex === null) {
                this.lastRequestedSatelliteId = null;
                this.lastRequestedFingerprint = null;
                this.selectedPredictionState.set(null);
                return;
            }

            const fingerprint = orbitalFingerprint(satellite);
            const selectionChanged = satellite.id !== this.lastRequestedSatelliteId;
            const orbitalElementsChanged = fingerprint !== this.lastRequestedFingerprint;

            if (selectionChanged || orbitalElementsChanged) {
                this.selectedPredictionState.set(null);
                if (this.worker) {
                    this.requestPrediction(satellite);
                    return;
                }
                this.lastRequestedSatelliteId = satellite.id;
                this.lastRequestedFingerprint = fingerprint;
            }
        });

        effect(() => {
            const crossingTime = this.selectedPrediction()?.crossingTime ?? null;
            this.simulationClock.setUpcomingImpactTime(crossingTime);
        });
    }

    private requestPrediction(satellite: Satellite): void {
        if (!this.worker) return;

        const orbitalElements = packSatelliteOrbitCatalog([satellite]);
        const request: SatelliteDecayWorkerRequest = {
            type: "predict",
            requestId: ++this.requestId,
            satelliteId: satellite.id,
            calculationHorizonMs: SATELLITE_DECAY_CALCULATION_HORIZON_MS,
            orbitalElements
        };
        this.lastRequestedSatelliteId = satellite.id;
        this.lastRequestedFingerprint = orbitalFingerprint(satellite);
        this.worker.postMessage(request, [orbitalElements.buffer]);
    }

    private onPredictionResponse(response: SatelliteDecayWorkerResponse): void {
        if (response.requestId !== this.requestId || !response.prediction) return;

        const satellite = this.satellitePositions.selectedSatellite();
        if (!satellite || satellite.id !== this.lastRequestedSatelliteId) return;

        const fingerprint = orbitalFingerprint(satellite);
        if (this.lastRequestedFingerprint !== fingerprint) return;
        if (response.prediction.satelliteId !== satellite.id) return;

        const selectedResult = this.selectedPredictionState();
        if (
            !selectedResult ||
            selectedResult.fingerprint !== fingerprint ||
            !samePrediction(selectedResult.prediction, response.prediction)
        ) {
            this.selectedPredictionState.set({
                fingerprint,
                prediction: response.prediction
            });
        }

        const currentEvents = this.decayEventsState();
        const existingEvent = currentEvents.get(satellite.id);
        if (
            existingEvent?.fingerprint === fingerprint &&
            existingEvent.crossingTime === response.prediction.crossingTime
        ) {
            return;
        }

        const nextEvents = new Map(currentEvents);
        nextEvents.set(satellite.id, {
            fingerprint,
            crossingTime: response.prediction.crossingTime
        });
        this.decayEventsState.set(nextEvents);
    }
}

function orbitalFingerprint(satellite: Satellite): string {
    return [
        satellite.epoch,
        satellite.meanMotion,
        satellite.eccentricity,
        satellite.inclination,
        satellite.raOfAscNode,
        satellite.argOfPericenter,
        satellite.meanAnomaly,
        satellite.bstar,
        satellite.noradId
    ].join(":");
}

function samePrediction(
    first: SatelliteDecayPrediction,
    second: SatelliteDecayPrediction
): boolean {
    return (
        first.satelliteId === second.satelliteId &&
        first.crossingTime === second.crossingTime &&
        first.impactCenter[0] === second.impactCenter[0] &&
        first.impactCenter[1] === second.impactCenter[1] &&
        first.impactPositionEciKm[0] === second.impactPositionEciKm[0] &&
        first.impactPositionEciKm[1] === second.impactPositionEciKm[1] &&
        first.impactPositionEciKm[2] === second.impactPositionEciKm[2] &&
        sameCoordinates(first.impactCorridorEnd, second.impactCorridorEnd) &&
        sameCoordinates(first.impactCorridorLabelCenter, second.impactCorridorLabelCenter)
    );
}

function sameCoordinates(
    first: readonly [number, number] | null,
    second: readonly [number, number] | null
): boolean {
    return (
        first === second ||
        (!!first && !!second && first[0] === second[0] && first[1] === second[1])
    );
}
