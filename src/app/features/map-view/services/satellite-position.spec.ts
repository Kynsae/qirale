import { vi } from 'vitest';
import type { Satellite } from '../../../core/models/satellite';
import type {
  SatellitePositionSnapshot,
  SatellitePropagationRequest,
  SatellitePropagationResponse,
} from '../models/satellite-position';
import { SatellitePositionService } from './satellite-position';

class FakeWorker {
  static latest: FakeWorker;
  onmessage: ((event: MessageEvent<SatellitePropagationResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  readonly requests: SatellitePropagationRequest[] = [];
  terminated = false;

  constructor(_url: URL, _options?: WorkerOptions) {
    FakeWorker.latest = this;
  }

  postMessage(message: SatellitePropagationRequest): void {
    this.requests.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  respond(response: SatellitePropagationResponse): void {
    this.onmessage?.({ data: response } as MessageEvent<SatellitePropagationResponse>);
  }
}

describe('SatellitePositionService', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('does not refresh markers when the same results are reordered', () => {
    vi.stubGlobal('Worker', FakeWorker);
    const service = new SatellitePositionService();
    const worker = FakeWorker.latest;
    const catalog = [satellite('A'), satellite('B')];

    service.setCatalog(catalog);
    service.setSelection([catalog[1], catalog[0]]);

    const initialize = worker.requests[0];
    expect(initialize.type).toBe('initialize');
    if (initialize.type !== 'initialize') throw new Error('Expected catalog initialization.');
    worker.respond({ type: 'initialized', catalogRevision: initialize.catalogRevision });

    const selection = worker.requests[1];
    expect(selection.type).toBe('select');
    if (selection.type !== 'select') throw new Error('Expected a selection request.');
    expect([...selection.indices]).toEqual([0, 1]);

    const currentSnapshot = snapshot(selection.revision);
    worker.respond({
      type: 'positions',
      catalogRevision: initialize.catalogRevision,
      snapshot: currentSnapshot,
    });
    const requestCount = worker.requests.length;

    service.setSelection([catalog[0], catalog[1]]);

    expect(worker.requests).toHaveLength(requestCount);
    expect(service.positions()).toBe(currentSnapshot);
    service.ngOnDestroy();
  });

  it('synchronizes selections and ignores stale catalog and selection responses', () => {
    vi.stubGlobal('Worker', FakeWorker);
    const service = new SatellitePositionService();
    const worker = FakeWorker.latest;
    const catalog = [satellite('A'), satellite('B')];

    service.setSelection([catalog[1]]);
    service.setCatalog(catalog);

    const initialize = worker.requests[0];
    expect(initialize.type).toBe('initialize');
    if (initialize.type !== 'initialize') throw new Error('Expected catalog initialization.');
    worker.respond({ type: 'initialized', catalogRevision: initialize.catalogRevision });

    const firstSelection = worker.requests[1];
    expect(firstSelection.type).toBe('select');
    if (firstSelection.type !== 'select') throw new Error('Expected a selection request.');
    expect([...firstSelection.indices]).toEqual([1]);

    const currentSnapshot = snapshot(firstSelection.revision);
    worker.respond({
      type: 'positions',
      catalogRevision: initialize.catalogRevision,
      snapshot: snapshot(firstSelection.revision - 1),
    });
    expect(service.positions()).toBeNull();
    worker.respond({
      type: 'positions',
      catalogRevision: initialize.catalogRevision,
      snapshot: currentSnapshot,
    });
    expect(service.positions()).toBe(currentSnapshot);

    const updatedCatalog = [satellite('B'), satellite('A')];
    service.setCatalog(updatedCatalog);
    expect(service.positions()).toBeNull();

    const nextInitialize = worker.requests[2];
    expect(nextInitialize.type).toBe('initialize');
    if (nextInitialize.type !== 'initialize') throw new Error('Expected catalog initialization.');
    worker.respond({
      type: 'positions',
      catalogRevision: initialize.catalogRevision,
      snapshot: currentSnapshot,
    });
    expect(service.positions()).toBeNull();

    worker.respond({ type: 'initialized', catalogRevision: nextInitialize.catalogRevision });
    const remappedSelection = worker.requests[3];
    expect(remappedSelection.type).toBe('select');
    if (remappedSelection.type !== 'select') throw new Error('Expected a selection request.');
    expect([...remappedSelection.indices]).toEqual([0]);

    service.setSelection([updatedCatalog[1]]);
    const changedSelection = worker.requests[4];
    expect(changedSelection.type).toBe('select');
    if (changedSelection.type !== 'select') throw new Error('Expected a selection request.');
    expect([...changedSelection.indices]).toEqual([1]);
    expect(service.positions()).toBeNull();

    worker.respond({
      type: 'positions',
      catalogRevision: nextInitialize.catalogRevision,
      snapshot: currentSnapshot,
    });
    expect(service.positions()).toBeNull();

    const nextSnapshot = snapshot(changedSelection.revision);
    worker.respond({
      type: 'positions',
      catalogRevision: nextInitialize.catalogRevision,
      snapshot: nextSnapshot,
    });
    expect(service.positions()).toBe(nextSnapshot);

    service.ngOnDestroy();
    expect(worker.terminated).toBe(true);
  });
});

function snapshot(revision: number): SatellitePositionSnapshot {
  return {
    revision,
    sampleTime: 1_000,
    sampleDurationMs: 1_000,
    positions: new Float32Array(10),
  };
}

function satellite(id: string): Satellite {
  return {
    id,
    type: 0,
    name: id,
    network: 9,
    countryCode: '',
    launchDate: '',
    launchSite: '',
    period: null,
    inclination: null,
    apogee: null,
    perigee: null,
    epoch: 1793745654,
    meanMotion: 15.47566228,
    eccentricity: 0.02321601,
    raOfAscNode: 219.388,
    argOfPericenter: 274.1179,
    meanAnomaly: 83.3162,
    revAtEpoch: null,
    bstar: 0.0007431985,
    meanMotionDot: 0.0011916,
    meanMotionDdot: 0.000010143072,
    semimajorAxis: null,
    apoapsis: null,
    periapsis: null,
    orbitalRegime: 'LEO',
  };
}
