import { Component, computed, inject, signal } from "@angular/core";
import { Checkbox } from "../../../../shared/ui/checkbox/checkbox";
import { SVGViewer } from "../../../../shared/ui/icon/svg-viewer";
import { VirtualScroll } from "../../../../shared/ui/virtual-scroll/virtual-scroll";
import { SatelliteCatalogStore, type SatelliteFilters } from "../../state/satellite-catalog.store";
import { ORBITAL_REGIMES, type OrbitalRegime } from "../../domain/orbital-regimes.data";
import { SATELLITE_NETWORKS, type SatelliteNetwork } from "../../domain/satellite-networks.data";
import { SATELLITE_TYPES, type SatelliteType } from "../../domain/satellite-types.data";
import { SatelliteItem } from "../satellite-item/satellite-item";
import type { Satellite } from "../../domain/satellite.model";
import { SatellitePositionStore } from "../../../map-view/state/satellite-position.store";
import { MapApi, MapTargetUnavailableError } from "../../../map-view/state/map-api";

type FilterValue = SatelliteNetwork | SatelliteType | OrbitalRegime;
type FilterGroup =
    | {
          label: string;
          key: "networks";
          options: readonly { label: string; value: SatelliteNetwork }[];
      }
    | {
          label: string;
          key: "objectTypes";
          options: readonly { label: string; value: SatelliteType }[];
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
        options: Object.values(SATELLITE_NETWORKS).map((network) => ({
            label: network,
            value: network
        }))
    },
    {
        label: "object type",
        key: "objectTypes",
        options: Object.values(SATELLITE_TYPES).map((type) => ({
            label: type.toLowerCase(),
            value: type
        }))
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
    private readonly satellitePositions = inject(SatellitePositionStore);
    private readonly mapApi = inject(MapApi);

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

    protected onSatelliteSelected(satellite: Satellite): void {
        const catalogIndex = this.catalog
            .satellites()
            .findIndex((catalogSatellite) => catalogSatellite.id === satellite.id);
        if (catalogIndex < 0 || !this.satellitePositions.selectSatellite(catalogIndex)) {
            throw new MapTargetUnavailableError(
                `Satellite ${satellite.id} is no longer selectable.`
            );
        }

        this.mapApi.focusSatellite(satellite.id);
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

    protected isGroupActive(group: FilterGroup): boolean {
        return this.selectedValues(group).length > 0;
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
