import {
    BulkPropagator,
    EcfPositionCalculator,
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
import {
    SATELLITE_ORBIT_POSITION_STRIDE,
    SATELLITE_POSITION_STRIDE
} from "./satellite-position.model";

/** CONSTANTS */
const SAMPLE_DURATION_MS = 1000;
const SELECTION_DEBOUNCE_MS = 80;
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
let searchResultIndices: ReadonlySet<number> = new Set();
let catalogRecords: SatRec[] = [];
let catalogRecordIndices: number[] = [];
let activeOrbitCatalogIndex: number | null = null;
let activeOrbitRequestId = 0;
let selectedRevision = 0;
let catalogReady = false;
let pendingSelectionTimer: number | undefined;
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

    if (data.catalogRevision !== activeCatalogRevision) return;
    if (data.type === "orbit") {
        activeOrbitCatalogIndex = data.catalogIndex;
        activeOrbitRequestId = data.requestId;
        publishOrbit(data.catalogIndex, data.requestId);
        return;
    }
    if (data.type === "clearOrbit") {
        if (data.requestId >= activeOrbitRequestId) {
            activeOrbitCatalogIndex = null;
            activeOrbitRequestId = data.requestId;
        }
        return;
    }

    searchResultIndices = new Set(data.indices);
    selectedRevision = data.revision;
    if (catalogReady) {
        schedulePositionUpdate(SELECTION_DEBOUNCE_MS);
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
        datesCount: 2
    });

    publishPositions = (): void => {
        if (catalogRecords.length === 0) {
            postEmptySnapshot();
            return;
        }

        const sampleTime = Date.now();
        propagator.setSatRecs(catalogRecords);
        propagator.setDates([new Date(sampleTime), new Date(sampleTime + SAMPLE_DURATION_MS)]);
        propagator.run({ eci: { communityDecayCheckEnabled: true } });

        const raw = propagator.getRawOutput();
        const searchResultMask = new Uint8Array(catalogRecords.length);
        const packedCatalogIndices = new Uint32Array(catalogRecords.length);
        const positions = packSatellitePositions(
            raw.ecfPosition,
            raw.geodeticPosition,
            raw.eci.error,
            catalogRecords.length,
            catalogRecordIndices,
            searchResultIndices,
            searchResultMask,
            packedCatalogIndices
        );
        const validPositionCount = positions.length / SATELLITE_POSITION_STRIDE;
        postSnapshot({
            revision: selectedRevision,
            sampleTime,
            sampleDurationMs: SAMPLE_DURATION_MS,
            positions,
            searchResultMask: searchResultMask.subarray(0, validPositionCount),
            catalogIndices: packedCatalogIndices.slice(0, validPositionCount)
        });
        // Keep the Earth-fixed orbit path aligned with the live satellite snapshot.
        if (activeOrbitCatalogIndex !== null) {
            publishOrbit(activeOrbitCatalogIndex, activeOrbitRequestId);
        }
    };

    disposeRuntime = (): void => {
        propagator.dispose();
        runtime.dispose();
    };

    catalogReady = true;
    workerScope.postMessage({ type: "initialized", catalogRevision });
    periodicTimer = setInterval(() => {
        if (catalogRecords.length > 0) publishPositions?.();
    }, SAMPLE_DURATION_MS);
    schedulePositionUpdate(0);
}

function postEmptySnapshot(): void {
    postSnapshot({
        revision: selectedRevision,
        sampleTime: Date.now(),
        sampleDurationMs: SAMPLE_DURATION_MS,
        positions: new Float32Array(0),
        searchResultMask: new Uint8Array(0),
        catalogIndices: new Uint32Array(0)
    });
}

function publishOrbit(catalogIndex: number, requestId: number): void {
    const record = satelliteRecords[catalogIndex];
    if (!record || !Number.isFinite(record.no) || record.no <= 0) return;

    const sampleTime = Date.now();
    const referenceGmst = gstime(new Date(sampleTime));
    const periodMs = (TWO_PI / record.no) * 60_000;
    const positions = new Float32Array(ORBIT_SAMPLE_COUNT * SATELLITE_ORBIT_POSITION_STRIDE);
    let sampleCount = 0;
    let previousLongitude: number | null = null;

    for (let sample = 0; sample < ORBIT_SAMPLE_COUNT; sample += 1) {
        const date = new Date(sampleTime + (periodMs * sample) / (ORBIT_SAMPLE_COUNT - 1));
        const propagated = propagate(record, date, { communityDecayCheckEnabled: true });
        if (!propagated?.position) break;

        const ecf = eciToEcf(propagated.position, referenceGmst);
        const geodetic = eciToGeodetic(propagated.position, referenceGmst);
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
    if (snapshot.searchResultMask) transfer.push(snapshot.searchResultMask.buffer);
    if (snapshot.catalogIndices) transfer.push(snapshot.catalogIndices.buffer);
    workerScope.postMessage(
        { type: "positions", catalogRevision: activeCatalogRevision, snapshot },
        transfer
    );
}

function reportError(catalogRevision: number, message: string): void {
    workerScope.postMessage({ type: "error", catalogRevision, message });
}

function schedulePositionUpdate(delay: number): void {
    if (pendingSelectionTimer !== undefined) clearTimeout(pendingSelectionTimer);
    pendingSelectionTimer = setTimeout(() => {
        pendingSelectionTimer = undefined;
        publishPositions?.();
    }, delay);
}

function stopRuntime(): void {
    catalogReady = false;
    if (periodicTimer !== undefined) clearInterval(periodicTimer);
    if (pendingSelectionTimer !== undefined) clearTimeout(pendingSelectionTimer);
    periodicTimer = undefined;
    pendingSelectionTimer = undefined;
    satelliteRecords = [];
    catalogRecords = [];
    catalogRecordIndices = [];
    activeOrbitCatalogIndex = null;
    activeOrbitRequestId = 0;
    searchResultIndices = new Set();
    disposeRuntime?.();
    disposeRuntime = undefined;
    publishPositions = undefined;
}
