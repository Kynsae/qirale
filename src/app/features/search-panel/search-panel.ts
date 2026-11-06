import {
  Component,
  inject,
  signal,
} from '@angular/core';
import { SVGViewer } from '../../shared/components/svg-viewer/svg-viewer';
import { Checkbox } from '../../shared/components/checkbox/checkbox';
import { SatellitesManager } from '../../core/services/satellites-manager';
import { ORBITAL_REGIMES } from '../../core/constants/orbital-regimes.data';
import {
  SATELLITE_NETWORK_CODES,
  SATELLITE_NETWORK_LABELS,
  type SatelliteNetworkCode,
} from '../../core/constants/satellite-networks.data';
import { SatelliteItem } from '../../shared/components/satellite-item/satellite-item';
import { VirtualScroll } from '../../shared/components/virtual-scroll/virtual-scroll';
import type { Satellite } from '../../core/models/satellite';

type FilterPreference = {
  label: string;
  value: string | number;
  checked: boolean;
};

type FilterGroupPreference = {
  label: string;
  checked: boolean;
  key: 'networks' | 'objectTypes' | 'orbitalRegimes';
  childs: FilterPreference[];
};

type SortOption = {
  label: string;
  field: 'name' | 'launchDate';
};

type SortOrientation = 'ASC' | 'DESC';

type ActiveSort = SortOption & {
  orientation: SortOrientation;
};

@Component({
  imports: [
    SVGViewer,
    Checkbox,
    SatelliteItem,
    VirtualScroll,
  ],
  selector: 'app-search-panel',
  styleUrl: './search-panel.scss',
  templateUrl: './search-panel.html',
})
export class SearchPanel {
  /** SERVICES */
  protected readonly satellitesManager = inject(SatellitesManager);
  
  /** CONSTANTS */
  protected readonly FILTERS: FilterGroupPreference[] = [
    {
      label: "network",
      key: 'networks',
      checked: false,
      childs: Object.values(SATELLITE_NETWORK_CODES).map((network) => ({
        label: SATELLITE_NETWORK_LABELS[network],
        value: network,
        checked: false,
      }))
    },
    {
      label: "object type",
      key: 'objectTypes',
      checked: false,
      childs: [
        {
          label: "payload",
          value: 0,
          checked: false
        },
        {
          label: "rocket body",
          value: 1,
          checked: false
        },
        {
          label: "debris",
          value: 2,
          checked: false
        },
        {
          label: "unknown",
          value: 3,
          checked: false
        },
        {
          label: "other",
          value: 4,
          checked: false
        },
      ]
    },
    {
      label: "orbital regimes",
      key: 'orbitalRegimes',
      checked: false,
      childs: Object.values(ORBITAL_REGIMES).map((regime) => ({
        label: regime,
        value: regime,
        checked: false,
      })),
    }
  ];

  protected readonly SORT: SortOption[] = [
    {
      label: "name",
      field: 'name',
    },
    {
      label: "launch date",
      field: 'launchDate',
    },
  ];

  protected readonly activeSort = signal<ActiveSort | null>(null);

  /** SIGNALS */
  protected readonly isOpen = signal<boolean>(false);

  /** Number of selected filters, including checked groups that have no child options. */
  protected get activeFilterCount(): number {
    return this.FILTERS.reduce(
      (count, filter) => count + (filter.childs.length > 0
        ? filter.childs.filter((child) => child.checked).length
        : Number(filter.checked)),
      0,
    );
  }

  protected setSort(sort: SortOption): void {
    const activeSort = this.activeSort();

    if (activeSort?.label !== sort.label) {
      this.activeSort.set({ ...sort, orientation: "ASC" });
      this.satellitesManager.setSort({ field: sort.field, direction: 'ASC' });
      return;
    }

    if (activeSort.orientation === "ASC") {
      this.activeSort.set({ ...sort, orientation: "DESC" });
      this.satellitesManager.setSort({ field: sort.field, direction: 'DESC' });
      return;
    }

    this.activeSort.set(null);
    this.satellitesManager.setSort(null);
  }

  protected onSearchInput(event: Event): void {
    this.satellitesManager.setSearchQuery((event.target as HTMLInputElement).value);
  }

  protected openPanel(): void {
    this.isOpen.set(true);
  }

  protected closePanel(): void {
    this.isOpen.set(false);
  }
  
  protected trackSatellite(satellite: Satellite): string {
    return satellite.id;
  }

  /** 
   * Sets a filter group's checked state and applies it to every child filter.
   * @param group Filter group to update.
   * @param checked Whether the group and its children should be checked.
   */
  protected onGroupCheckedChange(group: FilterGroupPreference, checked: boolean): void {
    group.checked = checked;
    group.childs.forEach((child) => child.checked = checked);
    this.applyFilters();
  }

  /** 
   * Updates one child filter and recalculates the parent group's checked state.
   * @param group Parent filter group.
   * @param child Child filter to update.
   * @param checked Whether the child filter should be checked.
   */
  protected onChildCheckedChange(
    group: FilterGroupPreference,
    child: FilterPreference,
    checked: boolean,
  ): void {
    child.checked = checked;
    group.checked = this.isGroupChecked(group);
    this.applyFilters();
  }

  /**
   * Checks whether every child filter in a group is checked.
   * @param group Filter group to inspect.
   * @returns Whether the group is fully checked; empty groups use their own checked state.
   */
  protected isGroupChecked(group: FilterGroupPreference): boolean {
    if (group.childs.length === 0) return group.checked;
    return group.childs.every((child) => child.checked);
  }

  /** 
   * Checks whether some, but not all, child filters in a group are checked.
   * @param group Filter group to inspect.
   * @returns Whether the group should appear partially checked.
   */
  protected isGroupPartial(group: FilterGroupPreference): boolean {
    const checkedCount = group.childs.filter((child) => child.checked).length;
    return checkedCount > 0 && checkedCount < group.childs.length;
  }

  private applyFilters(): void {
    const selected = (key: FilterGroupPreference['key']) =>
      this.FILTERS.find((group) => group.key === key)!.childs
        .filter((child) => child.checked)
        .map((child) => child.value);

    this.satellitesManager.setFilters({
      networks: selected('networks') as SatelliteNetworkCode[],
      objectTypes: selected('objectTypes') as number[],
      orbitalRegimes: selected('orbitalRegimes') as (typeof ORBITAL_REGIMES)[keyof typeof ORBITAL_REGIMES][],
    });
  }
}
