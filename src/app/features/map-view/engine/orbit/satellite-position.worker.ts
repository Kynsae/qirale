import {
    BulkPropagator,
    EcfPositionCalculator,
    EciBaseCalculator,
    GmstCalculator,
    createSingleThreadRuntime,
    constants,
    eciToEcf,
    gstime,
    propagate,
    type SatRec
} from "satellite.js";
import { buildSatelliteRecords } from "./satellite-records";
import { buildSatelliteOrbitBatches } from "./satellite-orbit-sampling";
import { packSatellitePositionBridge, packSatellitePositions } from "./satellite-position-geometry";
import { earthFixedToMercator } from "../geometry/projection";
import type {
    SatellitePositionSnapshot,
    SatellitePositionChunk,
    SatellitePropagationRequest,
    SatellitePropagationResponse
} from "./satellite-position.model";
import {
    ORBIT_PREDICTION_MAX_REVOLUTIONS,
    ORBIT_PREDICTION_MIN_REVOLUTIONS,
    SATELLITE_ORBIT_POSITION_STRIDE,
    SATELLITE_POSITION_SAMPLE_COUNT,
    SATELLITE_POSITION_STRIDE
} from "./satellite-position.model";

const POSITION_UPDATE_INTERVAL_MS = 2000;
// Keep periodic propagation from trying to run faster than 20 times per second.
const MAX_SIMULATION_UPDATE_STEP_MS = 50_000;
const MIN_POSITION_UPDATE_INTERVAL_MS = 50;
const WORKER_IDLE_INTERVAL_RATIO = 0.5;
const POSITION_SAMPLE_LOOKAHEAD_UPDATES = 5;
const INITIAL_POSITION_COMPUTE_ESTIMATE_MS = 1000;
const POSITION_SAMPLE_LATENCY_MARGIN = 1.5;
const CLOCK_DISCONTINUITY_THRESHOLD_MS = 60_000;
// Yield often enough that clock changes are not blocked by larger SGP4 sample counts.
const POSITION_PROPAGATION_TARGET_CHUNK_DURATION_MS = 8;
// Use a fixed satellite-date work budget until measured chunk timings are available.
const POSITION_PROPAGATION_FALLBACK_SAMPLE_BUDGET = 4096;
const POSITION_PROPAGATION_MAX_CHUNK_SIZE = 1024;
const ORBIT_SAMPLES_PER_REVOLUTION = 721;
const TWO_PI = 2 * Math.PI;

/**
 * Describes the satellite worker scope contract.
 */
interface SatelliteWorkerScope {
    onmessage: ((event: MessageEvent<SatellitePropagationRequest>) => void) | null;
    /**
     * Sends a message from the worker to its caller.
     */
    postMessage(message: SatellitePropagationResponse, transfer?: Transferable[]): void;
}

/**
 * WORKER STATE
 */
const workerScope = self as unknown as SatelliteWorkerScope;
let activeCatalogRevision = -1;
let satelliteRecords: (SatRec | null)[] = [];
let activeSatelliteIndices: ReadonlySet<number> = new Set();
let catalogRecords: SatRec[] = [];
let catalogRecordIndices: number[] = [];
let selectedOrbitCatalogIndex: number | null = null;
let selectedOrbitRequestId = 0;
let selectedOrbitRevolutions = ORBIT_PREDICTION_MAX_REVOLUTIONS;
let lastOrbitCenterTime = 0;
let lastOrbitDurationMs = 0;
let allOrbitsEnabled = false;
let allOrbitsRequestId = 0;
let allOrbitsGeneration = 0;
let activeSatellitesRevision = 0;
let catalogReady = false;
let documentUpdatesPaused = false;
let simulationPlaying = true;
let simulationTime = Date.now();
let simulationClockMonotonicTime = performance.now();
let lastClockMessageSentAt = 0;
let simulationClockRevision = 0;
let playbackRate = 1;
let lastPositionSampleTime: number | undefined;
let lastPositionSampleDurationMs: number | undefined;
let lastPositionComputeDurationMs = INITIAL_POSITION_COMPUTE_ESTIMATE_MS;
let estimatedPositionChunkMsPerSatellite: number | undefined;
let pendingActiveSatellitesTimer: number | undefined;
let periodicTimer: number | undefined;
let periodicTimerIntervalMs: number | undefined;
let disposeRuntime: (() => void) | undefined;
let publishPositions: (() => Promise<void>) | undefined;
let positionUpdateGeneration = 0;
let positionUpdateRunning = false;
let positionUpdateRequested = false;
let positionUpdateRequestedAllowPaused = false;
let lastPublishedPositionRevision = -1;
let positionStreamAllowed = false;
let atomicPositionUpdateRequired = false;
let exactPositionPreviewRequired = false;

workerScope.onmessage = ({ data }): void => {
    if (data.type === "initialize") {
        void initializeCatalog(data.catalogRevision, data.orbitalElements).catch(
            (error: unknown) => {
                reportError(
                    data.catalogRevision,
                    error instanceof Error
                        ? error.message
                        : "Could not initialize satellite propagation."
                );
            }
        );
        return;
    }

    if (data.type === "setPaused") {
        if (documentUpdatesPaused !== data.paused) {
            lastPositionSampleTime = undefined;
            positionUpdateGeneration += 1;
            positionStreamAllowed = false;
            atomicPositionUpdateRequired = true;
        }
        documentUpdatesPaused = data.paused;
        if (isPropagationPaused()) {
            stopPeriodicUpdates();
            if (pendingActiveSatellitesTimer !== undefined) {
                clearTimeout(pendingActiveSatellitesTimer);
                pendingActiveSatellitesTimer = undefined;
            }
            if (!documentUpdatesPaused && catalogReady) schedulePositionUpdate(0, true);
        } else if (catalogReady) {
            schedulePositionUpdate(0);
        }
        return;
    }

    if (data.type === "setClock") {
        if (data.sentAt < lastClockMessageSentAt) return;

        const wasPlaying = simulationPlaying;
        const previousRate = playbackRate;
        const correctedSimulationTime =
            data.simulationTime +
            (data.playing ? Math.max(0, monotonicTimestamp() - data.sentAt) * data.rate : 0);
        const timeDelta = correctedSimulationTime - getCurrentSimulationTime();
        const clockSyncToleranceMs = Math.max(1000, data.rate * 25);
        const rateChanged = previousRate !== data.rate;
        const playbackChanged = wasPlaying !== data.playing;
        const timeDiscontinuity =
            !rateChanged &&
            !playbackChanged &&
            (timeDelta < -clockSyncToleranceMs ||
                Math.abs(timeDelta) > CLOCK_DISCONTINUITY_THRESHOLD_MS);
        const clockRevisionChanged = data.clockRevision !== simulationClockRevision;
        const positionEpochChanged = timeDiscontinuity || clockRevisionChanged || data.timeJump;
        simulationTime = correctedSimulationTime;
        simulationClockMonotonicTime = performance.now();
        lastClockMessageSentAt = data.sentAt;
        simulationClockRevision = data.clockRevision;
        simulationPlaying = data.playing;
        playbackRate = data.rate;
        if (positionEpochChanged) {
            lastPositionSampleTime = undefined;
            lastPositionSampleDurationMs = undefined;
            positionUpdateGeneration += 1;
            positionStreamAllowed = false;
            atomicPositionUpdateRequired = true;
        }
        if (data.timeJump || timeDiscontinuity) exactPositionPreviewRequired = true;
        // Rebuild paths only when the clock jumps; continuous Earth rotation is handled in the
        // all-orbit shader while the cached osculating orbit geometry stays fixed.
        if (positionEpochChanged) {
            lastOrbitCenterTime = 0;
            if (selectedOrbitCatalogIndex !== null) {
                publishOrbit(
                    selectedOrbitCatalogIndex,
                    selectedOrbitRequestId,
                    selectedOrbitRevolutions,
                    correctedSimulationTime
                );
            }
            if (allOrbitsEnabled) {
                void publishAllOrbits(allOrbitsRequestId, correctedSimulationTime);
            }
        }

        if (isPropagationPaused()) {
            stopPeriodicUpdates();
            if (pendingActiveSatellitesTimer !== undefined) {
                clearTimeout(pendingActiveSatellitesTimer);
                pendingActiveSatellitesTimer = undefined;
            }
            if (!documentUpdatesPaused && positionEpochChanged && catalogReady) {
                schedulePositionUpdate(0, true);
            }
        } else if (catalogReady) {
            if (positionEpochChanged) {
                schedulePositionUpdate(0);
            } else if (rateChanged || playbackChanged) {
                // Reuse valid time-based SGP4 samples. Only pull the next refresh deadline
                // forward for the faster clock; do not wait for a full catalog rebuild.
                stopPeriodicUpdates();
                startPeriodicUpdates();
            } else {
                startPeriodicUpdates();
            }
        }
        return;
    }

    if (data.catalogRevision !== activeCatalogRevision) return;
    if (data.type === "allOrbits") {
        if (data.requestId < allOrbitsRequestId) return;
        allOrbitsEnabled = true;
        allOrbitsRequestId = data.requestId;
        void publishAllOrbits(data.requestId);
        return;
    }
    if (data.type === "clearAllOrbits") {
        if (data.requestId < allOrbitsRequestId) return;
        allOrbitsRequestId = data.requestId;
        allOrbitsEnabled = false;
        allOrbitsGeneration += 1;
        return;
    }
    if (data.type === "orbit") {
        selectedOrbitCatalogIndex = data.catalogIndex;
        selectedOrbitRequestId = data.requestId;
        selectedOrbitRevolutions = Number.isFinite(data.revolutions)
            ? Math.min(
                  ORBIT_PREDICTION_MAX_REVOLUTIONS,
                  Math.max(ORBIT_PREDICTION_MIN_REVOLUTIONS, data.revolutions)
              )
            : ORBIT_PREDICTION_MAX_REVOLUTIONS;
        lastOrbitCenterTime = 0;
        lastOrbitDurationMs = 0;
        publishOrbit(data.catalogIndex, data.requestId, selectedOrbitRevolutions);
        return;
    }
    if (data.type === "clearOrbit") {
        if (data.requestId >= selectedOrbitRequestId) {
            selectedOrbitCatalogIndex = null;
            selectedOrbitRequestId = data.requestId;
            lastOrbitCenterTime = 0;
            lastOrbitDurationMs = 0;
        }
        return;
    }

    activeSatelliteIndices = new Set(data.activeSatelliteIndices);
    activeSatellitesRevision = data.revision;
    if (positionUpdateRunning) positionUpdateGeneration += 1;
    // A mask change needs no SGP4 pass when the main thread already has positions.
    if (catalogReady && !data.hasPositionSnapshot) {
        schedulePositionUpdate(0, true);
    }
};

/**
 * Processes catalog.
 */
async function initializeCatalog(
    catalogRevision: number,
    orbitalElements: Float64Array
): Promise<void> {
    stopRuntime();
    activeCatalogRevision = catalogRevision;
    catalogReady = false;
    const records = buildSatelliteRecords(orbitalElements);

    const runtime = await createSingleThreadRuntime();
    if (catalogRevision !== activeCatalogRevision) {
        runtime.dispose();
        return;
    }

    satelliteRecords = records;
    rebuildCatalogRecords();

    const eciCalculator = new EciBaseCalculator();
    const gmstCalculator = new GmstCalculator();
    const ecfCalculator = new EcfPositionCalculator();
    const propagator = new BulkPropagator({
        runtime,
        calculators: [eciCalculator, gmstCalculator, ecfCalculator] as const,
        satRecsCount: Math.max(1, catalogRecords.length),
        datesCount: SATELLITE_POSITION_SAMPLE_COUNT
    });

    publishPositions = async (): Promise<void> => {
        if (catalogRecords.length === 0) {
            postEmptySnapshot();
            return;
        }

        const updateGeneration = positionUpdateGeneration;
        const records = catalogRecords;
        const recordIndices = catalogRecordIndices;
        const snapshotActiveSatelliteIndices = activeSatelliteIndices;
        const snapshotRevision = activeSatellitesRevision;
        const snapshotClockRevision = simulationClockRevision;
        const propagationTime = getCurrentSimulationTime();
        const sampleDurationMs = getPositionSampleDurationMs(propagationTime);
        const batchId = updateGeneration;
        const hasPreviousSnapshot = lastPublishedPositionRevision === snapshotRevision;
        const streamChunks =
            positionStreamAllowed && hasPreviousSnapshot && !atomicPositionUpdateRequired;
        const announcePositionBatch =
            hasPreviousSnapshot && (streamChunks || atomicPositionUpdateRequired);

        if (exactPositionPreviewRequired) {
            const previewDurationMs =
                Math.max(100, lastPositionComputeDurationMs * POSITION_SAMPLE_LATENCY_MARGIN) *
                Math.max(playbackRate, Number.EPSILON);
            propagator.setSatRecs(records);
            propagator.setDates([
                new Date(propagationTime),
                new Date(propagationTime + previewDurationMs)
            ]);
            propagator.run({ eci: { communityDecayCheckEnabled: true } });
            const raw = propagator.getRawOutput();
            const previewPositions = new Float32Array(records.length * SATELLITE_POSITION_STRIDE);
            const previewActiveSatelliteMask = new Uint8Array(records.length);
            const previewCatalogIndices = new Uint32Array(records.length);
            const previewValidPositionMask = new Uint8Array(records.length);
            const previewSampleTimings = new Float32Array(records.length * 2);
            for (let satellite = 0; satellite < records.length; satellite += 1) {
                previewSampleTimings[satellite * 2 + 1] = previewDurationMs;
            }
            packSatellitePositionBridge(
                raw.ecfPosition,
                raw.eci.error,
                records.length,
                recordIndices,
                snapshotActiveSatelliteIndices,
                previewActiveSatelliteMask,
                previewCatalogIndices,
                previewValidPositionMask,
                previewPositions
            );
            if (updateGeneration !== positionUpdateGeneration) return;
            postSnapshot({
                revision: snapshotRevision,
                clockRevision: snapshotClockRevision,
                sampleTime: propagationTime,
                sampleDurationMs: previewDurationMs,
                sampleTimings: previewSampleTimings,
                positions: previewPositions,
                validPositionMask: previewValidPositionMask,
                activeSatelliteMask: previewActiveSatelliteMask,
                catalogIndices: previewCatalogIndices
            });
            exactPositionPreviewRequired = false;

            // Give the main thread a chance to install the exact scene positions before the
            // more expensive trajectory window is built in rate-aware chunks.
            await yieldWorkerTurn();
            if (updateGeneration !== positionUpdateGeneration) return;
        }

        const computeStartedAt = performance.now();
        propagator.setDates(
            Array.from(
                { length: SATELLITE_POSITION_SAMPLE_COUNT },
                (_, sample) =>
                    new Date(
                        propagationTime +
                            (sampleDurationMs * sample) / (SATELLITE_POSITION_SAMPLE_COUNT - 1)
                    )
            )
        );
        const positions = streamChunks
            ? undefined
            : new Float32Array(records.length * SATELLITE_POSITION_STRIDE);
        const activeSatelliteMask = streamChunks ? undefined : new Uint8Array(records.length);
        const packedCatalogIndices = streamChunks ? undefined : new Uint32Array(records.length);
        const validPositionMask = streamChunks ? undefined : new Uint8Array(records.length);
        const sampleTimings = streamChunks ? undefined : new Float32Array(records.length * 2);
        if (sampleTimings) {
            for (let satellite = 0; satellite < records.length; satellite += 1) {
                sampleTimings[satellite * 2 + 1] = sampleDurationMs;
            }
        }

        if (announcePositionBatch) {
            workerScope.postMessage({
                type: "positionBatchStarted",
                catalogRevision: activeCatalogRevision,
                batch: {
                    batchId,
                    revision: snapshotRevision,
                    clockRevision: snapshotClockRevision,
                    atomic: atomicPositionUpdateRequired,
                    sampleTime: propagationTime,
                    sampleDurationMs
                },
                satelliteCount: records.length
            });
        }

        let chunkStart = 0;
        while (chunkStart < records.length) {
            if (updateGeneration !== positionUpdateGeneration) return;
            const chunkSize = getPositionPropagationChunkSize(records.length - chunkStart);
            const chunkEnd = Math.min(chunkStart + chunkSize, records.length);
            const chunkRecords = records.slice(chunkStart, chunkEnd);
            const chunkRecordIndices = recordIndices.slice(chunkStart, chunkEnd);
            const chunkComputeStartedAt = performance.now();
            propagator.setSatRecs(chunkRecords);
            propagator.run({ eci: { communityDecayCheckEnabled: true } });

            const raw = propagator.getRawOutput();

            if (streamChunks) {
                const chunkPositions = new Float32Array(
                    chunkRecords.length * SATELLITE_POSITION_STRIDE
                );
                const chunkActiveSatelliteMask = new Uint8Array(chunkRecords.length);
                const chunkCatalogIndices = new Uint32Array(chunkRecords.length);
                const chunkValidPositionMask = new Uint8Array(chunkRecords.length);
                packSatellitePositions(
                    raw.ecfPosition,
                    raw.eci.error,
                    chunkRecords.length,
                    chunkRecordIndices,
                    snapshotActiveSatelliteIndices,
                    chunkActiveSatelliteMask,
                    chunkCatalogIndices,
                    chunkValidPositionMask,
                    chunkPositions
                );
                postPositionChunk({
                    batchId,
                    revision: snapshotRevision,
                    clockRevision: snapshotClockRevision,
                    sampleTime: propagationTime,
                    sampleDurationMs,
                    start: chunkStart,
                    positions: chunkPositions,
                    validPositionMask: chunkValidPositionMask,
                    activeSatelliteMask: chunkActiveSatelliteMask,
                    catalogIndices: chunkCatalogIndices
                });
            } else {
                packSatellitePositions(
                    raw.ecfPosition,
                    raw.eci.error,
                    chunkRecords.length,
                    chunkRecordIndices,
                    snapshotActiveSatelliteIndices,
                    activeSatelliteMask!,
                    packedCatalogIndices!,
                    validPositionMask!,
                    positions!,
                    chunkStart
                );
            }

            updatePositionChunkCost(chunkRecords.length, performance.now() - chunkComputeStartedAt);
            chunkStart = chunkEnd;
            await yieldWorkerTurn();
            if (updateGeneration !== positionUpdateGeneration) return;
        }

        lastPositionComputeDurationMs = Math.max(
            performance.now() - computeStartedAt,
            lastPositionComputeDurationMs * 0.9
        );
        if (streamChunks) {
            workerScope.postMessage({
                type: "positionBatchCompleted",
                catalogRevision: activeCatalogRevision,
                batchId,
                revision: snapshotRevision,
                clockRevision: snapshotClockRevision
            });
        } else {
            postSnapshot({
                revision: snapshotRevision,
                clockRevision: snapshotClockRevision,
                sampleTime: propagationTime,
                sampleDurationMs,
                sampleTimings: sampleTimings!,
                positions: positions!,
                validPositionMask: validPositionMask!,
                activeSatelliteMask: activeSatelliteMask!,
                catalogIndices: packedCatalogIndices!
            });
            lastPublishedPositionRevision = snapshotRevision;
            positionStreamAllowed = true;
            atomicPositionUpdateRequired = false;
        }
        lastPositionSampleTime = propagationTime;
        lastPositionSampleDurationMs = sampleDurationMs;
        // Share the position sample epoch so propagation latency cannot shift the path ahead.
        if (
            selectedOrbitCatalogIndex !== null &&
            (lastOrbitCenterTime === 0 ||
                getCurrentSimulationTime() >=
                    lastOrbitCenterTime +
                        lastOrbitDurationMs / 2 -
                        Math.max(
                            getPositionUpdateIntervalMs() * playbackRate * 2,
                            lastPositionComputeDurationMs *
                                playbackRate *
                                POSITION_SAMPLE_LATENCY_MARGIN
                        ))
        ) {
            publishOrbit(
                selectedOrbitCatalogIndex,
                selectedOrbitRequestId,
                selectedOrbitRevolutions,
                propagationTime
            );
        }
    };

    disposeRuntime = (): void => {
        propagator.dispose();
        runtime.dispose();
    };

    catalogReady = true;
    workerScope.postMessage({ type: "initialized", catalogRevision });
    // Seed the first positions even when playback was paused during catalog initialization.
    schedulePositionUpdate(0, true);
}

/**
 * Sends an empty satellite position snapshot to the caller.
 */
function postEmptySnapshot(): void {
    const sampleTime = getCurrentSimulationTime();
    lastPositionSampleTime = sampleTime;
    lastPositionSampleDurationMs = getPositionSampleDurationMs(sampleTime);
    postSnapshot({
        revision: activeSatellitesRevision,
        clockRevision: simulationClockRevision,
        sampleTime,
        sampleDurationMs: getPositionSampleDurationMs(sampleTime),
        sampleTimings: new Float32Array(0),
        positions: new Float32Array(0),
        validPositionMask: new Uint8Array(0),
        activeSatelliteMask: new Uint8Array(0),
        catalogIndices: new Uint32Array(0)
    });
}

/**
 * Publishes the selected satellite orbit to the caller.
 * @param catalogIndex - Index of the item to process.
 * @param sampleTime - Time used by this operation.
 */
function publishOrbit(
    catalogIndex: number,
    requestId: number,
    revolutions: number,
    sampleTime = getCurrentSimulationTime()
): void {
    const record = satelliteRecords[catalogIndex];
    if (!record || !Number.isFinite(record.no) || record.no <= 0) return;

    // Orbit sampling mutates SGP4's cached state, so keep it isolated from live position updates.
    const orbitRecord: SatRec = { ...record };
    const periodMs = (TWO_PI / orbitRecord.no) * 60_000;
    const orbitPathStartTime = sampleTime - periodMs / 2;
    const orbitPathDurationMs = periodMs * (revolutions + 1);
    const orbitSampleCount = Math.ceil((revolutions + 1) * (ORBIT_SAMPLES_PER_REVOLUTION - 1)) + 1;
    const positions = new Float32Array(orbitSampleCount * SATELLITE_ORBIT_POSITION_STRIDE);
    let sampleCount = 0;
    let previousLongitude: number | null = null;

    for (let sample = 0; sample < orbitSampleCount; sample += 1) {
        const date = new Date(
            orbitPathStartTime + (orbitPathDurationMs * sample) / (orbitSampleCount - 1)
        );
        const propagated = propagate(orbitRecord, date, { communityDecayCheckEnabled: true });
        if (!propagated?.position) break;

        const gmst = gstime(date);
        // Keep the orbit shape in its inertial frame. The globe renderer rotates the complete
        // path using the current GMST, while this map path follows Earth's rotation per sample.
        const earthFixed = eciToEcf(propagated.position, gmst);
        const mapPosition = earthFixedToMercator(earthFixed.x, earthFixed.y, earthFixed.z);
        let longitude = mapPosition.longitude;
        if (previousLongitude !== null) {
            while (longitude - previousLongitude > Math.PI) longitude -= TWO_PI;
            while (longitude - previousLongitude < -Math.PI) longitude += TWO_PI;
        }
        const offset = sampleCount * SATELLITE_ORBIT_POSITION_STRIDE;
        const eciX = propagated.position.x / constants.earthRadius;
        const eciY = propagated.position.y / constants.earthRadius;
        const eciZ = propagated.position.z / constants.earthRadius;
        const mapY = mapPosition.mercatorY;
        if (
            !Number.isFinite(eciX) ||
            !Number.isFinite(eciY) ||
            !Number.isFinite(eciZ) ||
            !Number.isFinite(longitude) ||
            !Number.isFinite(mapY)
        ) {
            break;
        }

        positions[offset] = eciX;
        positions[offset + 1] = eciY;
        positions[offset + 2] = eciZ;
        positions[offset + 3] = longitude;
        positions[offset + 4] = mapY;
        previousLongitude = longitude;
        sampleCount += 1;
    }

    if (sampleCount < 2) return;
    const orbitPositions = positions.slice(0, sampleCount * SATELLITE_ORBIT_POSITION_STRIDE);
    const orbitDurationMs = (orbitPathDurationMs * (sampleCount - 1)) / (orbitSampleCount - 1);
    lastOrbitCenterTime = sampleTime;
    lastOrbitDurationMs = periodMs;
    workerScope.postMessage(
        {
            type: "orbit",
            catalogRevision: activeCatalogRevision,
            requestId,
            orbit: {
                catalogIndex,
                revolutions,
                sampleTime: orbitPathStartTime,
                durationMs: orbitDurationMs,
                periodMs,
                positions: orbitPositions
            }
        },
        [orbitPositions.buffer]
    );
}

/** Publishes sampled paths for every valid satellite in the catalog. */
async function publishAllOrbits(
    requestId: number,
    sampleTime = getCurrentSimulationTime()
): Promise<void> {
    if (!catalogReady || !allOrbitsEnabled || requestId !== allOrbitsRequestId) return;

    const generation = ++allOrbitsGeneration;
    const catalogRevision = activeCatalogRevision;
    const isCurrentBuild = (): boolean =>
        generation === allOrbitsGeneration &&
        allOrbitsEnabled &&
        requestId === allOrbitsRequestId &&
        catalogRevision === activeCatalogRevision;

    try {
        const result = await buildSatelliteOrbitBatches({
            catalogRecordIndices,
            records: satelliteRecords,
            buildId: generation,
            sampleTime,
            isCurrent: isCurrentBuild,
            yieldTurn: yieldWorkerTurn,
            postBatch: (batch) => {
                workerScope.postMessage(
                    {
                        type: "allOrbits",
                        catalogRevision,
                        requestId,
                        batch
                    },
                    [
                        batch.catalogIndices.buffer,
                        batch.orbitSampleOffsets.buffer,
                        batch.orbitSampleCounts.buffer,
                        batch.positions.buffer
                    ]
                );
            }
        });
        if (!result || !isCurrentBuild()) return;
        workerScope.postMessage({
            type: "allOrbitsCompleted",
            catalogRevision,
            requestId,
            buildId: generation,
            batchCount: result.batchCount
        });
    } catch (error) {
        if (generation === allOrbitsGeneration) {
            reportError(
                catalogRevision,
                error instanceof Error ? error.message : "Could not sample catalog satellite orbits."
            );
        }
    }
}

/**
 * Rebuilds orbital records for the active satellite catalog.
 */
function rebuildCatalogRecords(): void {
    catalogRecords = [];
    catalogRecordIndices = [];
    for (let index = 0; index < satelliteRecords.length; index += 1) {
        const record = satelliteRecords[index];
        if (record) {
            catalogRecords.push(record);
            catalogRecordIndices.push(index);
        }
    }
}

/**
 * Sends a satellite position snapshot to the caller.
 */
function postSnapshot(snapshot: SatellitePositionSnapshot): void {
    const transfer: Transferable[] = [snapshot.positions.buffer, snapshot.sampleTimings.buffer];
    transfer.push(
        snapshot.validPositionMask.buffer,
        snapshot.activeSatelliteMask.buffer,
        snapshot.catalogIndices.buffer
    );
    workerScope.postMessage(
        { type: "positions", catalogRevision: activeCatalogRevision, snapshot },
        transfer
    );
}

/**
 * Sends a satellite position chunk to the caller.
 */
function postPositionChunk(chunk: SatellitePositionChunk): void {
    workerScope.postMessage(
        { type: "positionChunk", catalogRevision: activeCatalogRevision, chunk },
        [
            chunk.positions.buffer,
            chunk.validPositionMask.buffer,
            chunk.activeSatelliteMask.buffer,
            chunk.catalogIndices.buffer
        ]
    );
}

/**
 * Sends a worker error message to the caller.
 */
function reportError(catalogRevision: number, message: string): void {
    workerScope.postMessage({ type: "error", catalogRevision, message });
}

/**
 * Schedules the next satellite position update.
 */
function schedulePositionUpdate(delay: number, allowPaused = false): void {
    if (documentUpdatesPaused || (!simulationPlaying && !allowPaused)) return;
    stopPeriodicUpdates();
    if (pendingActiveSatellitesTimer !== undefined) clearTimeout(pendingActiveSatellitesTimer);
    pendingActiveSatellitesTimer = setTimeout(() => {
        pendingActiveSatellitesTimer = undefined;
        runPositionUpdate(allowPaused);
    }, delay);
}

/**
 * Starts periodic updates.
 */
function startPeriodicUpdates(): void {
    if (
        isPropagationPaused() ||
        catalogRecords.length === 0 ||
        positionUpdateRunning ||
        positionUpdateRequested
    ) {
        return;
    }
    const intervalMs = getPositionRefreshDelayMs();
    if (periodicTimer !== undefined && periodicTimerIntervalMs === intervalMs) return;
    stopPeriodicUpdates();
    if (pendingActiveSatellitesTimer !== undefined) return;
    periodicTimerIntervalMs = intervalMs;
    periodicTimer = setTimeout(() => {
        periodicTimer = undefined;
        periodicTimerIntervalMs = undefined;
        runPositionUpdate();
    }, intervalMs);
}

/**
 * Stops periodic updates.
 */
function stopPeriodicUpdates(): void {
    if (periodicTimer !== undefined) clearTimeout(periodicTimer);
    periodicTimer = undefined;
    periodicTimerIntervalMs = undefined;
}

/**
 * Runs a satellite position update.
 */
function runPositionUpdate(allowPaused = false): void {
    if (positionUpdateRunning) {
        positionUpdateRequested = true;
        positionUpdateRequestedAllowPaused ||= allowPaused;
        return;
    }

    positionUpdateRunning = true;
    void executePositionUpdate();
}

/**
 * Calculates and publishes updated satellite positions.
 */
async function executePositionUpdate(): Promise<void> {
    try {
        await publishPositions?.();
    } catch (error) {
        reportError(
            activeCatalogRevision,
            error instanceof Error ? error.message : "Could not update satellite positions."
        );
    } finally {
        positionUpdateRunning = false;
        if (positionUpdateRequested) {
            const allowPaused = positionUpdateRequestedAllowPaused;
            positionUpdateRequested = false;
            positionUpdateRequestedAllowPaused = false;
            schedulePositionUpdate(0, allowPaused);
        } else {
            startPeriodicUpdates();
        }
    }
}

/**
 * Returns position propagation chunk size.
 */
function getPositionPropagationChunkSize(remainingSatellites: number): number {
    const estimatedWorkMs = estimatedPositionChunkMsPerSatellite;
    const targetChunkSize =
        estimatedWorkMs === undefined
            ? Math.floor(
                  POSITION_PROPAGATION_FALLBACK_SAMPLE_BUDGET / SATELLITE_POSITION_SAMPLE_COUNT
              )
            : Math.floor(POSITION_PROPAGATION_TARGET_CHUNK_DURATION_MS / estimatedWorkMs);

    return Math.max(
        1,
        Math.min(remainingSatellites, POSITION_PROPAGATION_MAX_CHUNK_SIZE, targetChunkSize)
    );
}

/**
 * Updates position chunk cost.
 */
function updatePositionChunkCost(satelliteCount: number, durationMs: number): void {
    if (satelliteCount <= 0 || !Number.isFinite(durationMs)) return;

    const measuredMsPerSatellite = Math.max(0.001, durationMs / satelliteCount);
    estimatedPositionChunkMsPerSatellite =
        estimatedPositionChunkMsPerSatellite === undefined
            ? measuredMsPerSatellite
            : estimatedPositionChunkMsPerSatellite * 0.5 + measuredMsPerSatellite * 0.5;
}

/**
 * Yields control so the worker can process pending messages.
 */
function yieldWorkerTurn(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Returns position update interval ms.
 */
function getPositionUpdateIntervalMs(): number {
    const rate = Math.max(playbackRate, Number.EPSILON);
    const simulationIntervalMs = Math.max(
        MIN_POSITION_UPDATE_INTERVAL_MS,
        Math.min(POSITION_UPDATE_INTERVAL_MS, MAX_SIMULATION_UPDATE_STEP_MS / rate)
    );
    const workerYieldIntervalMs = Math.min(
        POSITION_UPDATE_INTERVAL_MS,
        lastPositionComputeDurationMs * WORKER_IDLE_INTERVAL_RATIO
    );

    return Math.max(simulationIntervalMs, workerYieldIntervalMs);
}

/**
 * Returns position refresh delay ms.
 */
function getPositionRefreshDelayMs(): number {
    if (lastPositionSampleTime === undefined || lastPositionSampleDurationMs === undefined) {
        return 0;
    }

    const rate = Math.max(playbackRate, Number.EPSILON);
    const sampleCoverageRemainingMs =
        lastPositionSampleTime + lastPositionSampleDurationMs - getCurrentSimulationTime();
    const computeLeadWallMs = lastPositionComputeDurationMs * POSITION_SAMPLE_LATENCY_MARGIN;

    return Math.max(0, sampleCoverageRemainingMs / rate - computeLeadWallMs);
}

/**
 * Returns position sample duration ms.
 * @param sampleTime - Time used by this operation.
 */
function getPositionSampleDurationMs(sampleTime: number): number {
    const updateIntervalWallMs = getPositionUpdateIntervalMs();
    const rate = Math.max(playbackRate, Number.EPSILON);
    const sampleGapSimulatedMs =
        lastPositionSampleTime === undefined
            ? (updateIntervalWallMs + lastPositionComputeDurationMs) * rate
            : Math.max(0, sampleTime - lastPositionSampleTime);
    const computeLatencySimulatedMs =
        sampleGapSimulatedMs +
        lastPositionComputeDurationMs * POSITION_SAMPLE_LATENCY_MARGIN * rate;
    const targetCoverageSimulatedMs =
        updateIntervalWallMs * rate * POSITION_SAMPLE_LOOKAHEAD_UPDATES;

    return Math.max(targetCoverageSimulatedMs, computeLatencySimulatedMs);
}

/**
 * Stops runtime.
 */
function stopRuntime(): void {
    catalogReady = false;
    positionUpdateGeneration += 1;
    positionUpdateRequested = false;
    positionUpdateRequestedAllowPaused = false;
    stopPeriodicUpdates();
    if (pendingActiveSatellitesTimer !== undefined) clearTimeout(pendingActiveSatellitesTimer);
    pendingActiveSatellitesTimer = undefined;
    satelliteRecords = [];
    catalogRecords = [];
    catalogRecordIndices = [];
    selectedOrbitCatalogIndex = null;
    selectedOrbitRequestId = 0;
    selectedOrbitRevolutions = ORBIT_PREDICTION_MAX_REVOLUTIONS;
    lastOrbitCenterTime = 0;
    lastOrbitDurationMs = 0;
    allOrbitsEnabled = false;
    allOrbitsRequestId = 0;
    allOrbitsGeneration += 1;
    lastPositionSampleTime = undefined;
    lastPositionSampleDurationMs = undefined;
    lastPublishedPositionRevision = -1;
    positionStreamAllowed = false;
    atomicPositionUpdateRequired = false;
    activeSatelliteIndices = new Set();
    disposeRuntime?.();
    disposeRuntime = undefined;
    publishPositions = undefined;
}

/**
 * Checks whether satellite propagation is paused.
 */
function isPropagationPaused(): boolean {
    return documentUpdatesPaused || !simulationPlaying;
}

/**
 * Returns current simulation time.
 */
function getCurrentSimulationTime(): number {
    if (!simulationPlaying) return simulationTime;
    return simulationTime + (performance.now() - simulationClockMonotonicTime) * playbackRate;
}

/**
 * Returns the current monotonic timestamp in milliseconds.
 */
function monotonicTimestamp(): number {
    return performance.timeOrigin + performance.now();
}
