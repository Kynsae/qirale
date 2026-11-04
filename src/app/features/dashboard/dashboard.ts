import { Component, inject } from '@angular/core';
import { MapView } from '../map-view/map-view';
import { SVGViewer } from '../../shared/components/svg-viewer/svg-viewer';
import { Checkbox } from '../../shared/components/checkbox/checkbox';
import { SatellitesManager } from '../../core/services/satellites-manager';
import { ORBITAL_REGIMES } from '../../core/constants/orbital-regimes.data';
import { SATELLITE_NETWORKS } from '../../core/constants/satellite-networks.data';

type FilterPreference = {
  label: string;
  checked: boolean;
};

type FilterGroupPreference = FilterPreference & {
  childs: FilterPreference[];
};

@Component({
  imports: [
    MapView,
    SVGViewer,
    Checkbox
  ],
  selector: 'app-dashboard',
  styleUrl: './dashboard.scss',
  templateUrl: './dashboard.html',
})
export class Dashboard {
  protected readonly satellitesManager = inject(SatellitesManager);

  public objectTypeLabel(objectType: number): string {
    switch (objectType) {
      case 0: return 'PAYLOAD';
      case 1: return 'ROCKET BODY';
      case 2: return 'DEBRIS';
      case 3: return 'UNKNOWN';
      case 4: return 'OTHER';
      default: return 'UNKNOWN';
    }
  }

  public readonly FILTERS: FilterGroupPreference[] = [
    {
      label: "network",
      checked: false,
      childs: Object.values(SATELLITE_NETWORKS).map((network) => ({
        label: network,
        checked: false,
      })),
    },
    {
      label: "object type",
      checked: false,
      childs: [
        {
          label: "payload",
          checked: false
        },
        {
          label: "debris",
          checked: false
        },
        {
          label: "unknown",
          checked: false
        },
      ]
    },
    {
      label: "orbital regimes",
      checked: false,
      childs: Object.values(ORBITAL_REGIMES).map((regime) => ({
        label: regime,
        checked: false,
      })),
    },
    {
      label: "launch date",
      checked: false,
      childs: []
    }
  ]

  public onGroupCheckedChange(group: FilterGroupPreference, checked: boolean): void {
    group.checked = checked;
    group.childs.forEach((child) => child.checked = checked);
  }

  public onChildCheckedChange(
    group: FilterGroupPreference,
    child: FilterPreference,
    checked: boolean,
  ): void {
    child.checked = checked;
    group.checked = this.isGroupChecked(group);
  }

  public isGroupChecked(group: FilterGroupPreference): boolean {
    if (group.childs.length === 0) return group.checked;
    return group.childs.every((child) => child.checked);
  }

  public isGroupPartial(group: FilterGroupPreference): boolean {
    const checkedCount = group.childs.filter((child) => child.checked).length;
    return checkedCount > 0 && checkedCount < group.childs.length;
  }
}
