import { Injectable, inject, signal } from '@angular/core';
import type { Satellite } from '../models/satellite';
import { CSVConverter } from './csv-converter';

@Injectable({ providedIn: 'root' })
export class SatellitesManager {
  
  /** SERVICES */
  private readonly csvConverter = inject(CSVConverter);
  
  /** SIGNALS */
  private readonly _satellites = signal<readonly Satellite[]>([]);
  public readonly satellites = this._satellites.asReadonly();
  public readonly selectedSatellites = signal<Satellite[]>([]);

  constructor() {
    void this.loadSatellites();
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
