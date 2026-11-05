import { Component, input } from '@angular/core';
import type { Satellite } from '../../../core/models/satellite';

@Component({
  imports: [],
  selector: 'app-satellite-item',
  styleUrl: './satellite-item.scss',
  templateUrl: './satellite-item.html',
})
export class SatelliteItem {
  readonly satellite = input.required<Satellite>();

  /** Maps a catalog object type code to the label shown in the result row. */
  protected objectTypeLabel(objectType: number): string {
    switch (objectType) {
      case 0:
        return 'PAYLOAD';
      case 1:
        return 'ROCKET BODY';
      case 2:
        return 'DEBRIS';
      case 3:
        return 'UNKNOWN';
      case 4:
        return 'OTHER';
      default:
        return 'UNKNOWN';
    }
  }
}
