import {
    BulkPropagator,
    EcfPositionCalculator,
    EciBaseCalculator,
    GeodeticPositionCalculator,
    GmstCalculator,
    createSingleThreadRuntime,
    constants,
    eciToGeodetic,
    gstime,
    propagate,
    type SatRec
} from "satellite.js";
import { buildSatelliteRecords } from "./satellite-records";
import { packSatellitePositions } from "./satellite-position-geometry";
import { mercatorY } from "../geometry/projection";
import type {
    SatellitePositionSnapshot,
    SatellitePropagationRequest,
    SatellitePropagationResponse
} from "./satellite-position.model";
import {
    SATELLITE_ORBIT_POSITION_STRIDE,
    SATELLITE_POSITION_SAMPLE_COUNT
} from "./satellite-position.model";

/** CONSTANTS */
const POSITION_UPDATE_INTERVAL_MS = 2000;
// Keep periodic propagation from trying to run faster than 20 times per second.
const MAX_SIMULATION_UPDATE_STEP_MS = 50_000;
const MIN_POSITION_UPDATE_INTERVAL_MS = 50;
const WORKER_IDLE_INTERVAL_RATIO = 0.5;
const POSITION_SAMPLE_LOOKAHEAD_UPDATES = 5;
const INITIAL_POSITION_COMPUTE_ESTIMATE_MS = 1000;
const POSITION_SAMPLE_LATENCY_MARGIN = 1.5;
const CLOCK_DISCONTINUITY_THRESHOLD_MS = 60_000;
const ACTIVE_SATELLITES_DEBOUNCE_MS = 80;
const ORBIT_SAMPLE_COUNT = 721;
const TWO_PI = 2 * Math.PI;

interface SatelliteWorkerScope {
    onmessage: ((event: MessageEvent<SatellitePropagationRequest>) => void) | null;
    postMessage(message: SatellitePropagationResponse, transfer?: Transferable[]): void;
}

/** WORKER STATE */
const workerScope = self as unknown as SatelliteWorkerScope;
let activeCatalogRevision = -1;
let satelliteRecords: (SatRec | null)[] = [];
let activeSatelliteIndices: ReadonlySet<number> = new Set();
let catalogRecords: SatRec[] = [];
let catalogRecordIndices: number[] = [];
let selectedOrbitCatalogIndex: number | null = null;
let selectedOrbitRequestId = 0;
let lastOrbitSampleTime = 0;
let lastOrbitDurationMs = 0;
let activeSatellitesRevision = 0;
let catalogReady = false;
let documentUpdatesPaused = false;
let simulationPlaying = true;
let simulationTime = Date.now();
let simulationClockMonotonicTime = performance.now();
let lastClockMessageSentAt = 0;
let playbackRate = 1;
let lastPositionSampleTime: number | undefined;
let lastPositionComputeDurationMs = INITIAL_POSITION_COMPUTE_ESTIMATE_MS;
let pendingActiveSatellitesTimer: number | undefined;
let periodicTimer: number | undefined;
let periodicTimerIntervalMs: number | undefined;
let disposeRuntime: (() => void) | undefined;
let publishPositions: (() => void) | undefined;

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
        if (documentUpdatesPaused !== data.paused) lastPositionSampleTime = undefined;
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
        simulationTime = correctedSimulationTime;
        simulationClockMonotonicTime = performance.now();
        lastClockMessageSentAt = data.sentAt;
        simulationPlaying = data.playing;
        playbackRate = data.rate;
        if (timeDiscontinuity || rateChanged || playbackChanged) {
            lastPositionSampleTime = undefined;
        }
        if (timeDiscontinuity || rateChanged || playbackChanged) lastOrbitSampleTime = 0;

        if (isPropagationPaused()) {
            stopPeriodicUpdates();
            if (pendingActiveSatellitesTimer !== undefined) {
                clearTimeout(pendingActiveSatellitesTimer);
                pendingActiveSatellitesTimer = undefined;
            }
            if (!documentUpdatesPaused && wasPlaying && catalogReady) {
                schedulePositionUpdate(0, true);
            }
        } else if (catalogReady) {
            if (!wasPlaying || rateChanged || timeDiscontinuity) {
                schedulePositionUpdate(0);
            } else {
                startPeriodicUpdates();
            }
        }
        return;
    }

    if (data.catalogRevision !== activeCatalogRevision) return;
    if (data.type === "orbit") {
        selectedOrbitCatalogIndex = data.catalogIndex;
        selectedOrbitRequestId = data.requestId;
        lastOrbitSampleTime = 0;
        lastOrbitDurationMs = 0;
        publishOrbit(data.catalogIndex, data.requestId);
        return;
    }
    if (data.type === "clearOrbit") {
        if (data.requestId >= selectedOrbitRequestId) {
            selectedOrbitCatalogIndex = null;
            selectedOrbitRequestId = data.requestId;
            lastOrbitSampleTime = 0;
            lastOrbitDurationMs = 0;
        }
        return;
    }

    activeSatelliteIndices = new Set(data.activeSatelliteIndices);
    activeSatellitesRevision = data.revision;
    if (catalogReady) {
        schedulePositionUpdate(ACTIVE_SATELLITES_DEBOUNCE_MS, true);
    }
};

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
    const geodeticCalculator = new GeodeticPositionCalculator();
    const propagator = new BulkPropagator({
        runtime,
        calculators: [eciCalculator, gmstCalculator, ecfCalculator, geodeticCalculator] as const,
        satRecsCount: Math.max(1, catalogRecords.length),
        datesCount: SATELLITE_POSITION_SAMPLE_COUNT
    });

    publishPositions = (): void => {
        if (catalogRecords.length === 0) {
            postEmptySnapshot();
            return;
        }

        const computeStartedAt = performance.now();
        const propagationTime = getCurrentSimulationTime();
        const sampleDurationMs = getPositionSampleDurationMs(propagationTime);
        propagator.setSatRecs(catalogRecords);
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
        propagator.run({ eci: { communityDecayCheckEnabled: true } });

        const raw = propagator.getRawOutput();
        const activeSatelliteMask = new Uint8Array(catalogRecords.length);
        const packedCatalogIndices = new Uint32Array(catalogRecords.length);
        const validPositionMask = new Uint8Array(catalogRecords.length);
        const positions = packSatellitePositions(
            raw.ecfPosition,
            raw.geodeticPosition,
            raw.eci.error,
            catalogRecords.length,
            catalogRecordIndices,
            activeSatelliteIndices,
            activeSatelliteMask,
            packedCatalogIndices,
            validPositionMask
        );
        postSnapshot({
            revision: activeSatellitesRevision,
            sampleTime: propagationTime,
            sampleDurationMs,
            positions,
            validPositionMask,
            activeSatelliteMask,
            catalogIndices: packedCatalogIndices
        });
        lastPositionSampleTime = propagationTime;
        // Share the position sample epoch so propagation latency cannot shift the path ahead.
        if (
            selectedOrbitCatalogIndex !== null &&
            (lastOrbitSampleTime === 0 ||
                getCurrentSimulationTime() >=
                    lastOrbitSampleTime +
                        lastOrbitDurationMs -
                        Math.max(
                            getPositionUpdateIntervalMs() * playbackRate * 2,
                            lastPositionComputeDurationMs *
                                playbackRate *
                                POSITION_SAMPLE_LATENCY_MARGIN
                        ))
        ) {
            publishOrbit(selectedOrbitCatalogIndex, selectedOrbitRequestId, propagationTime);
        }
        const measuredComputeDurationMs = Math.max(1, performance.now() - computeStartedAt);
        lastPositionComputeDurationMs = Math.max(
            measuredComputeDurationMs,
            lastPositionComputeDurationMs * 0.9
        );
    };

    disposeRuntime = (): void => {
        propagator.dispose();
        runtime.dispose();
    };

    catalogReady = true;
    workerScope.postMessage({ type: "initialized", catalogRevision });
    schedulePositionUpdate(0);
}

function postEmptySnapshot(): void {
    const sampleTime = getCurrentSimulationTime();
    lastPositionSampleTime = sampleTime;
    postSnapshot({
        revision: activeSatellitesRevision,
        sampleTime,
        sampleDurationMs: getPositionSampleDurationMs(sampleTime),
        positions: new Float32Array(0),
        validPositionMask: new Uint8Array(0),
        activeSatelliteMask: new Uint8Array(0),
        catalogIndices: new Uint32Array(0)
    });
}

function publishOrbit(
    catalogIndex: number,
    requestId: number,
    sampleTime = getCurrentSimulationTime()
): void {
    const record = satelliteRecords[catalogIndex];
    if (!record || !Number.isFinite(record.no) || record.no <= 0) return;

    // Orbit sampling mutates SGP4's cached state, so keep it isolated from live position updates.
    const orbitRecord: SatRec = { ...record };
    const periodMs = (TWO_PI / orbitRecord.no) * 60_000;
    const orbitPathStartTime = sampleTime;
    const orbitPathDurationMs = periodMs;
    const positions = new Float32Array(ORBIT_SAMPLE_COUNT * SATELLITE_ORBIT_POSITION_STRIDE);
    let sampleCount = 0;
    let previousLongitude: number | null = null;

    for (let sample = 0; sample < ORBIT_SAMPLE_COUNT; sample += 1) {
        const date = new Date(
            orbitPathStartTime + (orbitPathDurationMs * sample) / (ORBIT_SAMPLE_COUNT - 1)
        );
        const propagated = propagate(orbitRecord, date, { communityDecayCheckEnabled: true });
        if (!propagated?.position) break;

        const gmst = gstime(date);
        // Keep the orbit shape in its inertial frame. The globe renderer rotates the complete
        // path using the current GMST, while this map path follows Earth's rotation per sample.
        const geodetic = eciToGeodetic(propagated.position, gmst);
        let longitude = geodetic.longitude;
        if (previousLongitude !== null) {
            while (longitude - previousLongitude > Math.PI) longitude -= TWO_PI;
            while (longitude - previousLongitude < -Math.PI) longitude += TWO_PI;
        }
        const offset = sampleCount * SATELLITE_ORBIT_POSITION_STRIDE;
        const eciX = propagated.position.x / constants.earthRadius;
        const eciY = propagated.position.y / constants.earthRadius;
        const eciZ = propagated.position.z / constants.earthRadius;
        const mapY = mercatorY((geodetic.latitude * 180) / Math.PI);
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
    const orbitDurationMs = (orbitPathDurationMs * (sampleCount - 1)) / (ORBIT_SAMPLE_COUNT - 1);
    lastOrbitSampleTime = sampleTime;
    lastOrbitDurationMs = orbitDurationMs;
    workerScope.postMessage(
        {
            type: "orbit",
            catalogRevision: activeCatalogRevision,
            requestId,
            orbit: {
                catalogIndex,
                sampleTime,
                durationMs: orbitDurationMs,
                positions: orbitPositions
            }
        },
        [orbitPositions.buffer]
    );
}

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

function postSnapshot(snapshot: SatellitePositionSnapshot): void {
    const transfer: Transferable[] = [snapshot.positions.buffer];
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

function reportError(catalogRevision: number, message: string): void {
    workerScope.postMessage({ type: "error", catalogRevision, message });
}

function schedulePositionUpdate(delay: number, allowPaused = false): void {
    if (documentUpdatesPaused || (!simulationPlaying && !allowPaused)) return;
    stopPeriodicUpdates();
    if (pendingActiveSatellitesTimer !== undefined) clearTimeout(pendingActiveSatellitesTimer);
    pendingActiveSatellitesTimer = setTimeout(() => {
        pendingActiveSatellitesTimer = undefined;
        runPositionUpdate();
    }, delay);
}

function startPeriodicUpdates(): void {
    if (isPropagationPaused() || catalogRecords.length === 0) {
        return;
    }
    const intervalMs = getPositionUpdateIntervalMs();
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

function stopPeriodicUpdates(): void {
    if (periodicTimer !== undefined) clearTimeout(periodicTimer);
    periodicTimer = undefined;
    periodicTimerIntervalMs = undefined;
}

function runPositionUpdate(): void {
    try {
        publishPositions?.();
    } finally {
        startPeriodicUpdates();
    }
}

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

function stopRuntime(): void {
    catalogReady = false;
    stopPeriodicUpdates();
    if (pendingActiveSatellitesTimer !== undefined) clearTimeout(pendingActiveSatellitesTimer);
    pendingActiveSatellitesTimer = undefined;
    satelliteRecords = [];
    catalogRecords = [];
    catalogRecordIndices = [];
    selectedOrbitCatalogIndex = null;
    selectedOrbitRequestId = 0;
    lastOrbitSampleTime = 0;
    lastOrbitDurationMs = 0;
    lastPositionSampleTime = undefined;
    activeSatelliteIndices = new Set();
    disposeRuntime?.();
    disposeRuntime = undefined;
    publishPositions = undefined;
}

function isPropagationPaused(): boolean {
    return documentUpdatesPaused || !simulationPlaying;
}

function getCurrentSimulationTime(): number {
    if (!simulationPlaying) return simulationTime;
    return simulationTime + (performance.now() - simulationClockMonotonicTime) * playbackRate;
}

function monotonicTimestamp(): number {
    return performance.timeOrigin + performance.now();
}
