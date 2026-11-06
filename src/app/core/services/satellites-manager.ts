import { Injectable, computed, inject, signal } from '@angular/core';
import type { OrbitalRegime } from '../constants/orbital-regimes.data';
import type { SatelliteNetworkCode } from '../constants/satellite-networks.data';
import type { Satellite } from '../models/satellite';
import { CSVConverter } from './csv-converter';

export interface SatelliteFilters {
  networks: readonly SatelliteNetworkCode[];
  objectTypes: readonly number[];
  orbitalRegimes: readonly OrbitalRegime[];
}

export type SatelliteSort = {
  field: 'name' | 'launchDate';
  direction: 'ASC' | 'DESC';
} | null;

const EMPTY_FILTERS: SatelliteFilters = {
  networks: [],
  objectTypes: [],
  orbitalRegimes: [],
};

@Injectable({ providedIn: 'root' })
export class SatellitesManager {
  /** SERVICES */
  private readonly csvConverter = inject(CSVConverter);

  /** SIGNALS */
  private readonly _satellites = signal<readonly Satellite[]>([]);
  public readonly satellites = this._satellites.asReadonly();
  private readonly _searchQuery = signal('');
  public readonly searchQuery = this._searchQuery.asReadonly();
  private readonly _filters = signal<SatelliteFilters>(EMPTY_FILTERS);
  private readonly _sort = signal<SatelliteSort>(null);
  public readonly searchResults = computed(() => {
    const query = this._searchQuery().trim().toLowerCase();
    const filters = this._filters();
    const sort = this._sort();

    const results = this._satellites().filter((satellite) => {
      const matchesQuery = !query
        || satellite.name.toLowerCase().includes(query)
        || satellite.id.toLowerCase().includes(query);
      const matchesNetwork = filters.networks.length === 0
        || filters.networks.includes(satellite.network);
      const matchesObjectType = filters.objectTypes.length === 0
        || filters.objectTypes.includes(satellite.type);
      const matchesOrbitalRegime = filters.orbitalRegimes.length === 0
        || filters.orbitalRegimes.includes(satellite.orbitalRegime);

      return matchesQuery && matchesNetwork && matchesObjectType && matchesOrbitalRegime;
    });

    if (!sort) return results;

    const direction = sort.direction === 'ASC' ? 1 : -1;
    return results.sort((left, right) => {
      if (sort.field === 'name') {
        return left.name.localeCompare(right.name, undefined, { sensitivity: 'base', numeric: true })
          * direction;
      }

      return compareLaunchDates(left.launchDate, right.launchDate, direction);
    });
  });
  public readonly selectedSatellitesIds = [];

  constructor() {
    void this.loadSatellites();
  }

  public setSearchQuery(query: string): void {
    this._searchQuery.set(query);
  }

  public setFilters(filters: SatelliteFilters): void {
    this._filters.set({
      networks: [...filters.networks],
      objectTypes: [...filters.objectTypes],
      orbitalRegimes: [...filters.orbitalRegimes],
    });
  }

  public setSort(sort: SatelliteSort): void {
    this._sort.set(sort);
  }

  private async loadSatellites(): Promise<void> {
    try {
      const dataUrl = new URL('map-view/data/output.csv', document.baseURI).toString();
      const response = await fetch(dataUrl);

      if (!response.ok) {
        throw new Error(`Could not load satellite data (HTTP ${response.status}).`);
      }

      const csvData = await response.text();
      this._satellites.set(this.csvConverter.parse(csvData));
    } catch (error) {
      console.error('Could not load the local satellite data.', error);
    }
  }
}

/** Keeps unknown launch dates at the end in either sort direction. */
function compareLaunchDates(left: string, right: string, direction: 1 | -1): number {
  const leftTime = Date.parse(left);
  const rightTime = Date.parse(right);
  const leftIsValid = Number.isFinite(leftTime);
  const rightIsValid = Number.isFinite(rightTime);

  if (!leftIsValid && !rightIsValid) return left.localeCompare(right) * direction;
  if (!leftIsValid) return 1;
  if (!rightIsValid) return -1;
  return (leftTime - rightTime) * direction;
}
