import { Injectable, OnDestroy, signal } from '@angular/core';
import type { Satellite } from '../../../core/models/satellite';
import { packSatelliteOrbitCatalog } from '../engine/orbit/satellite-orbit-data';
import type {
  SatellitePositionSnapshot,
  SatellitePropagationRequest,
  SatellitePropagationResponse,
} from '../models/satellite-position';

@Injectable()
export class SatellitePositionService implements OnDestroy {
  readonly positions = signal<SatellitePositionSnapshot | null>(null);

  private readonly worker?: Worker;
  private catalog?: readonly Satellite[];
  private catalogRevision = 0;
  private selectionRevision = 0;
  private catalogReady = false;
  private selection: readonly Satellite[] = [];
  private readonly selectionIds = new Set<string>();
  private readonly indexById = new Map<string, number>();

  constructor() {
    if (typeof Worker === 'undefined') {
      console.error('Satellite markers are unavailable because Web Workers are unsupported.');
      return;
    }

    try {
      this.worker = new Worker(
        new URL('../engine/orbit/satellite-position.worker', import.meta.url),
        { type: 'module' },
      );
    } catch (error) {
      console.error('Could not start the satellite propagation worker.', error);
      return;
    }
    this.worker.onmessage = (event: MessageEvent<SatellitePropagationResponse>): void => {
      this.onWorkerMessage(event.data);
    };
    this.worker.onerror = (event: ErrorEvent): void => {
      console.error('The satellite propagation worker failed.', event.message);
    };
    this.worker.onmessageerror = (): void => {
      console.error('Could not read the satellite propagation worker response.');
    };
  }

  setCatalog(satellites: readonly Satellite[]): void {
    if (!this.worker || satellites.length === 0 || satellites === this.catalog) return;

    this.catalog = satellites;
    this.catalogRevision += 1;
    this.catalogReady = false;
    this.positions.set(null);
    this.indexById.clear();
    satellites.forEach((satellite, index) => this.indexById.set(satellite.id, index));

    const orbitalElements = packSatelliteOrbitCatalog(satellites);
    const request: SatellitePropagationRequest = {
      type: 'initialize',
      catalogRevision: this.catalogRevision,
      orbitalElements,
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
    this.selectionRevision += 1;
    this.positions.set(null);
    this.sendSelection();
  }

  ngOnDestroy(): void {
    this.worker?.terminate();
  }

  private onWorkerMessage(response: SatellitePropagationResponse): void {
    if (response.catalogRevision !== this.catalogRevision) return;

    if (response.type === 'initialized') {
      this.catalogReady = true;
      this.sendSelection();
      return;
    }

    if (response.type === 'error') {
      console.error('Could not initialize satellite positions.', response.message);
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
      type: 'select',
      catalogRevision: this.catalogRevision,
      revision: this.selectionRevision,
      indices: selectedIndices,
    };
    this.worker.postMessage(request, [selectedIndices.buffer]);
  }
}
