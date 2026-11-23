import {
    BulkPropagator,
    EcfPositionCalculator,
    EcfVelocityCalculator,
    EciBaseCalculator,
    GeodeticPositionCalculator,
    GmstCalculator,
    createSingleThreadRuntime,
    constants,
    eciToEcf,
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
import { SATELLITE_ORBIT_POSITION_STRIDE } from "./satellite-position.model";

/** CONSTANTS */
const POSITION_UPDATE_INTERVAL_MS = 2000;
// Keep upcoming samples overlapping so the renderer can coast through worker computation time.
const POSITION_SAMPLE_DURATION_MS = 10_000;
const ORBIT_REFRESH_INTERVAL_MS = POSITION_UPDATE_INTERVAL_MS;
const ACTIVE_SATELLITES_DEBOUNCE_MS = 80;
const ORBIT_SAMPLE_COUNT = 361;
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
let activeSatellitesRevision = 0;
let catalogReady = false;
let documentUpdatesPaused = false;
let simulationPlaying = true;
let simulationTime = Date.now();
let playbackRate = 1;
let pendingActiveSatellitesTimer: number | undefined;
let periodicTimer: number | undefined;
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
        documentUpdatesPaused = data.paused;
        if (isPropagationPaused()) {
            stopPeriodicUpdates();
            if (pendingActiveSatellitesTimer !== undefined) {
                clearTimeout(pendingActiveSatellitesTimer);
                pendingActiveSatellitesTimer = undefined;
            }
            if (!documentUpdatesPaused && catalogReady) schedulePositionUpdate(0, true);
        } else if (catalogReady) {
            startPeriodicUpdates();
            schedulePositionUpdate(0);
        }
        return;
    }

    if (data.type === "setClock") {
        const wasPlaying = simulationPlaying;
        const previousRate = playbackRate;
        const timeMovedBackward = data.simulationTime < simulationTime;
        simulationTime = data.simulationTime;
        simulationPlaying = data.playing;
        playbackRate = data.rate;
        if (timeMovedBackward) lastOrbitSampleTime = 0;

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
            startPeriodicUpdates();
            if (!wasPlaying || previousRate !== playbackRate || timeMovedBackward) {
                schedulePositionUpdate(0);
            }
        }
        return;
    }

    if (data.catalogRevision !== activeCatalogRevision) return;
    if (data.type === "orbit") {
        selectedOrbitCatalogIndex = data.catalogIndex;
        selectedOrbitRequestId = data.requestId;
        lastOrbitSampleTime = 0;
        publishOrbit(data.catalogIndex, data.requestId);
        return;
    }
    if (data.type === "clearOrbit") {
        if (data.requestId >= selectedOrbitRequestId) {
            selectedOrbitCatalogIndex = null;
            selectedOrbitRequestId = data.requestId;
            lastOrbitSampleTime = 0;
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
    const ecfVelocityCalculator = new EcfVelocityCalculator();
    const geodeticCalculator = new GeodeticPositionCalculator();
    const propagator = new BulkPropagator({
        runtime,
        calculators: [
            eciCalculator,
            gmstCalculator,
            ecfCalculator,
            ecfVelocityCalculator,
            geodeticCalculator
        ] as const,
        satRecsCount: Math.max(1, catalogRecords.length),
        datesCount: 2
    });

    publishPositions = (): void => {
        if (catalogRecords.length === 0) {
            postEmptySnapshot();
            return;
        }

        const propagationTime = simulationTime;
        const sampleDurationMs = POSITION_SAMPLE_DURATION_MS * playbackRate;
        const referenceGmst = gstime(new Date(propagationTime));
        propagator.setSatRecs(catalogRecords);
        propagator.setDates([
            new Date(propagationTime),
            new Date(propagationTime + sampleDurationMs)
        ]);
        propagator.run({ eci: { communityDecayCheckEnabled: true } });

        const raw = propagator.getRawOutput();
        const activeSatelliteMask = new Uint8Array(catalogRecords.length);
        const packedCatalogIndices = new Uint32Array(catalogRecords.length);
        const validPositionMask = new Uint8Array(catalogRecords.length);
        const positions = packSatellitePositions(
            raw.eci.position,
            raw.eci.velocity,
            raw.ecfPosition,
            raw.geodeticPosition,
            raw.ecfVelocity,
            raw.eci.error,
            catalogRecords.length,
            sampleDurationMs,
            referenceGmst,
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
        // Keep the Earth-fixed orbit path aligned with the live satellite snapshot.
        if (
            selectedOrbitCatalogIndex !== null &&
            simulationTime - lastOrbitSampleTime >= ORBIT_REFRESH_INTERVAL_MS * playbackRate
        ) {
            publishOrbit(selectedOrbitCatalogIndex, selectedOrbitRequestId);
        }
    };

    disposeRuntime = (): void => {
        propagator.dispose();
        runtime.dispose();
    };

    catalogReady = true;
    workerScope.postMessage({ type: "initialized", catalogRevision });
    startPeriodicUpdates();
    schedulePositionUpdate(0);
}

function postEmptySnapshot(): void {
    postSnapshot({
        revision: activeSatellitesRevision,
        sampleTime: simulationTime,
        sampleDurationMs: POSITION_SAMPLE_DURATION_MS * playbackRate,
        positions: new Float32Array(0),
        validPositionMask: new Uint8Array(0),
        activeSatelliteMask: new Uint8Array(0),
        catalogIndices: new Uint32Array(0)
    });
}

function publishOrbit(catalogIndex: number, requestId: number): void {
    const record = satelliteRecords[catalogIndex];
    if (!record || !Number.isFinite(record.no) || record.no <= 0) return;

    // Orbit sampling mutates SGP4's cached state, so keep it isolated from live position updates.
    const orbitRecord: SatRec = { ...record };
    const sampleTime = simulationTime;
    lastOrbitSampleTime = sampleTime;
    const referenceGmst = gstime(new Date(sampleTime));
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

        // The globe path is the orbital plane at the start epoch; the Mercator path is the
        // future Earth-fixed ground track, so only its longitude advances with GMST.
        const gmst = gstime(date);
        const ecf = eciToEcf(propagated.position, referenceGmst);
        const geodetic = eciToGeodetic(propagated.position, gmst);
        let longitude = geodetic.longitude;
        if (previousLongitude !== null) {
            while (longitude - previousLongitude > Math.PI) longitude -= TWO_PI;
            while (longitude - previousLongitude < -Math.PI) longitude += TWO_PI;
        }
        const offset = sampleCount * SATELLITE_ORBIT_POSITION_STRIDE;
        const globeX = ecf.y / constants.earthRadius;
        const globeY = ecf.z / constants.earthRadius;
        const globeZ = ecf.x / constants.earthRadius;
        const mapY = mercatorY((geodetic.latitude * 180) / Math.PI);
        if (
            !Number.isFinite(globeX) ||
            !Number.isFinite(globeY) ||
            !Number.isFinite(globeZ) ||
            !Number.isFinite(longitude) ||
            !Number.isFinite(mapY)
        ) {
            break;
        }

        positions[offset] = globeX;
        positions[offset + 1] = globeY;
        positions[offset + 2] = globeZ;
        positions[offset + 3] = longitude;
        positions[offset + 4] = mapY;
        previousLongitude = longitude;
        sampleCount += 1;
    }

    if (sampleCount < 2) return;
    const orbitPositions = positions.slice(0, sampleCount * SATELLITE_ORBIT_POSITION_STRIDE);
    workerScope.postMessage(
        {
            type: "orbit",
            catalogRevision: activeCatalogRevision,
            requestId,
            orbit: { catalogIndex, positions: orbitPositions }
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
    if (pendingActiveSatellitesTimer !== undefined) clearTimeout(pendingActiveSatellitesTimer);
    pendingActiveSatellitesTimer = setTimeout(() => {
        pendingActiveSatellitesTimer = undefined;
        publishPositions?.();
    }, delay);
}

function startPeriodicUpdates(): void {
    if (isPropagationPaused() || periodicTimer !== undefined || catalogRecords.length === 0) {
        return;
    }
    periodicTimer = setInterval(() => publishPositions?.(), POSITION_UPDATE_INTERVAL_MS);
}

function stopPeriodicUpdates(): void {
    if (periodicTimer === undefined) return;
    clearInterval(periodicTimer);
    periodicTimer = undefined;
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
    activeSatelliteIndices = new Set();
    disposeRuntime?.();
    disposeRuntime = undefined;
    publishPositions = undefined;
}

function isPropagationPaused(): boolean {
    return documentUpdatesPaused || !simulationPlaying;
}
