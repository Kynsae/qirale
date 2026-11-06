import {
  BulkPropagator,
  EcfPositionCalculator,
  EciBaseCalculator,
  GeodeticPositionCalculator,
  GmstCalculator,
  createSingleThreadRuntime,
  type SatRec,
} from 'satellite.js';
import { buildSatelliteRecords } from './satellite-records';
import { packSatellitePositions } from './satellite-position-geometry';
import type {
  SatellitePositionSnapshot,
  SatellitePropagationRequest,
  SatellitePropagationResponse,
} from '../../models/satellite-position';
import { SATELLITE_POSITION_STRIDE } from '../../models/satellite-position';

const SAMPLE_DURATION_MS = 1000;
const SELECTION_DEBOUNCE_MS = 80;

interface SatelliteWorkerScope {
  onmessage: ((event: MessageEvent<SatellitePropagationRequest>) => void) | null;
  postMessage(message: SatellitePropagationResponse, transfer?: Transferable[]): void;
}

const workerScope = self as unknown as SatelliteWorkerScope;
let activeCatalogRevision = -1;
let satelliteRecords: (SatRec | null)[] = [];
let searchResultIndices: ReadonlySet<number> = new Set();
let catalogRecords: SatRec[] = [];
let catalogRecordIndices: number[] = [];
let selectedRevision = 0;
let catalogReady = false;
let pendingSelectionTimer: number | undefined;
let periodicTimer: number | undefined;
let disposeRuntime: (() => void) | undefined;
let publishPositions: (() => void) | undefined;

workerScope.onmessage = ({ data }): void => {
  if (data.type === 'initialize') {
    void initializeCatalog(data.catalogRevision, data.orbitalElements).catch((error: unknown) => {
      reportError(
        data.catalogRevision,
        error instanceof Error ? error.message : 'Could not initialize satellite propagation.',
      );
    });
    return;
  }

  if (data.catalogRevision !== activeCatalogRevision) return;
  searchResultIndices = new Set(data.indices);
  selectedRevision = data.revision;
  if (catalogReady) {
    schedulePositionUpdate(SELECTION_DEBOUNCE_MS);
  }
};

async function initializeCatalog(
  catalogRevision: number,
  orbitalElements: Float64Array,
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
    datesCount: 2,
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
    const positions = packSatellitePositions(
      raw.ecfPosition,
      raw.geodeticPosition,
      raw.eci.error,
      catalogRecords.length,
      catalogRecordIndices,
      searchResultIndices,
      searchResultMask,
    );
    postSnapshot({
      revision: selectedRevision,
      sampleTime,
      sampleDurationMs: SAMPLE_DURATION_MS,
      positions,
      searchResultMask: searchResultMask.subarray(
        0,
        positions.length / SATELLITE_POSITION_STRIDE,
      ),
    });
  };

  disposeRuntime = (): void => {
    propagator.dispose();
    runtime.dispose();
  };

  catalogReady = true;
  workerScope.postMessage({ type: 'initialized', catalogRevision });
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
  });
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
  workerScope.postMessage(
    { type: 'positions', catalogRevision: activeCatalogRevision, snapshot },
    transfer,
  );
}

function reportError(catalogRevision: number, message: string): void {
  workerScope.postMessage({ type: 'error', catalogRevision, message });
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
  searchResultIndices = new Set();
  disposeRuntime?.();
  disposeRuntime = undefined;
  publishPositions = undefined;
}
