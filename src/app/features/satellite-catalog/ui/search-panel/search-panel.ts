import { Component, computed, inject, signal } from "@angular/core";
import { Checkbox } from "../../../../shared/ui/checkbox/checkbox";
import { SVGViewer } from "../../../../shared/ui/icon/svg-viewer";
import { VirtualScroll } from "../../../../shared/ui/virtual-scroll/virtual-scroll";
import { SatelliteCatalogStore, type SatelliteFilters } from "../../state/satellite-catalog.store";
import { ORBITAL_REGIMES, type OrbitalRegime } from "../../domain/orbital-regimes.data";
import {
    SATELLITE_NETWORK_CODES,
    SATELLITE_NETWORK_LABELS,
    type SatelliteNetworkCode
} from "../../domain/satellite-networks.data";
import { SatelliteItem } from "../satellite-item/satellite-item";
import type { Satellite } from "../../domain/satellite.model";

type FilterValue = SatelliteNetworkCode | number | OrbitalRegime;
type FilterGroup =
    | {
          label: string;
          key: "networks";
          options: readonly { label: string; value: SatelliteNetworkCode }[];
      }
    | {
          label: string;
          key: "objectTypes";
          options: readonly { label: string; value: number }[];
      }
    | {
          label: string;
          key: "orbitalRegimes";
          options: readonly { label: string; value: OrbitalRegime }[];
      };

type SortOption = {
    label: string;
    field: "name" | "launchDate";
};

/** CONSTANTS */
const FILTER_GROUPS: readonly FilterGroup[] = [
    {
        label: "network",
        key: "networks",
        options: (Object.values(SATELLITE_NETWORK_CODES) as SatelliteNetworkCode[]).map(
            (network) => ({
                label: SATELLITE_NETWORK_LABELS[network],
                value: network
            })
        )
    },
    {
        label: "object type",
        key: "objectTypes",
        options: [
            { label: "payload", value: 0 },
            { label: "rocket body", value: 1 },
            { label: "debris", value: 2 },
            { label: "unknown", value: 3 },
            { label: "other", value: 4 }
        ]
    },
    {
        label: "orbital regimes",
        key: "orbitalRegimes",
        options: Object.values(ORBITAL_REGIMES).map((regime) => ({
            label: regime,
            value: regime
        }))
    }
];

const SORT_OPTIONS: readonly SortOption[] = [
    { label: "name", field: "name" },
    { label: "launch date", field: "launchDate" }
];

@Component({
    imports: [SVGViewer, Checkbox, SatelliteItem, VirtualScroll],
    selector: "app-search-panel",
    styleUrl: "./search-panel.scss",
    templateUrl: "./search-panel.html"
})
export class SearchPanel {
    /** SERVICES */
    protected readonly catalog = inject(SatelliteCatalogStore);

    /** CONSTANTS */
    protected readonly filterGroups = FILTER_GROUPS;
    protected readonly sortOptions = SORT_OPTIONS;

    /** SIGNALS */
    protected readonly activeSort = this.catalog.sort;
    protected readonly isOpen = signal(false);

    /** COMPUTED SIGNALS */
    protected readonly activeFilterCount = computed(() =>
        Object.values(this.catalog.filters()).reduce((count, values) => count + values.length, 0)
    );

    protected setSort(sort: SortOption): void {
        const activeSort = this.catalog.sort();
        if (activeSort?.field !== sort.field) {
            this.catalog.setSort({ field: sort.field, direction: "ASC" });
        } else if (activeSort.direction === "ASC") {
            this.catalog.setSort({ field: sort.field, direction: "DESC" });
        } else {
            this.catalog.setSort(null);
        }
    }

    protected onSearchInput(event: Event): void {
        this.catalog.setSearchQuery((event.target as HTMLInputElement).value);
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

    protected isGroupChecked(group: FilterGroup): boolean {
        return this.selectedValues(group).length === group.options.length;
    }

    protected isGroupPartial(group: FilterGroup): boolean {
        const selectedCount = this.selectedValues(group).length;
        return selectedCount > 0 && selectedCount < group.options.length;
    }

    protected isOptionChecked(group: FilterGroup, value: FilterValue): boolean {
        return this.selectedValues(group).includes(value);
    }

    protected onGroupCheckedChange(group: FilterGroup, checked: boolean): void {
        this.setGroupValues(group.key, checked ? group.options.map(({ value }) => value) : []);
    }

    protected onChildCheckedChange(group: FilterGroup, value: FilterValue, checked: boolean): void {
        const selectedValues = this.selectedValues(group);
        const nextValues = checked
            ? [...selectedValues, value]
            : selectedValues.filter((selectedValue) => selectedValue !== value);
        this.setGroupValues(group.key, nextValues);
    }

    private selectedValues(group: FilterGroup): readonly FilterValue[] {
        const filters = this.catalog.filters();
        switch (group.key) {
            case "networks":
                return filters.networks;
            case "objectTypes":
                return filters.objectTypes;
            case "orbitalRegimes":
                return filters.orbitalRegimes;
        }
    }

    private setGroupValues(key: FilterGroup["key"], values: readonly FilterValue[]): void {
        const filters = this.catalog.filters();
        const nextFilters: SatelliteFilters = {
            ...filters,
            [key]: values
        };
        this.catalog.setFilters(nextFilters);
    }
}
