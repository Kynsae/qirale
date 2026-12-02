import {
    AfterViewInit,
    Component,
    computed,
    ElementRef,
    inject,
    OnDestroy,
    signal,
    viewChild
} from "@angular/core";
import { Checkbox } from "../../../../shared/components/checkbox/checkbox";
import { SVGViewer } from "../../../../shared/components/icon/svg-viewer";
import { VirtualScroll } from "../../../../shared/components/virtual-scroll/virtual-scroll";
import { SatelliteCatalogStore, type SatelliteFilters } from "../../state/satellite-catalog.store";
import { ORBITAL_REGIMES, type OrbitalRegime } from "../../../../core/models/satellite/orbital-regimes.data";
import { SATELLITE_NETWORKS, type SatelliteNetwork } from "../../../../core/models/satellite/satellite-networks.data";
import { SATELLITE_TYPES, type SatelliteType } from "../../../../core/models/satellite/satellite-types.data";
import { SatelliteItem } from "../satellite-item/satellite-item";
import type { Satellite } from "../../../../core/models/satellite/satellite.model";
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
export class SearchPanel implements AfterViewInit, OnDestroy {
    private readonly panelScroll = viewChild.required<ElementRef<HTMLDivElement>>("panelScroll");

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

    private headerBorderFrame?: number;
    private mutationObserver?: MutationObserver;
    private resizeObserver?: ResizeObserver;

    private readonly onPanelScroll = (): void => this.scheduleHeaderBorderUpdate();

    /** COMPUTED SIGNALS */
    protected readonly activeFilterCount = computed(() =>
        Object.values(this.catalog.filters()).reduce((count, values) => count + values.length, 0)
    );
    protected readonly activeSortCount = computed(() => (this.activeSort() ? 1 : 0));

    public ngAfterViewInit(): void {
        const panel = this.panelScroll().nativeElement;
        panel.addEventListener("scroll", this.onPanelScroll, { passive: true });

        if (typeof ResizeObserver !== "undefined") {
            this.resizeObserver = new ResizeObserver(this.onPanelScroll);
            this.observeHeaderBorderTargets(panel);
        }

        if (typeof MutationObserver !== "undefined") {
            this.mutationObserver = new MutationObserver(() => {
                this.observeHeaderBorderTargets(panel);
                this.scheduleHeaderBorderUpdate();
            });
            this.mutationObserver.observe(panel, {
                attributes: true,
                attributeFilter: ["open"],
                childList: true,
                subtree: true
            });
        }

        this.updateHeaderBorders();
    }

    public ngOnDestroy(): void {
        this.panelScroll().nativeElement.removeEventListener("scroll", this.onPanelScroll);
        this.mutationObserver?.disconnect();
        this.resizeObserver?.disconnect();

        if (this.headerBorderFrame !== undefined && typeof cancelAnimationFrame === "function") {
            cancelAnimationFrame(this.headerBorderFrame);
        }
    }

    private observeHeaderBorderTargets(panel: HTMLDivElement): void {
        if (!this.resizeObserver) return;

        this.resizeObserver.disconnect();
        this.resizeObserver.observe(panel);

        panel
            .querySelectorAll<HTMLElement>(
                ".box__header--sticky, .satellites__header--sticky, .box__content, .box__child, .sort-item, .virtual-scroll__item"
            )
            .forEach((element) => this.resizeObserver?.observe(element));
    }

    private scheduleHeaderBorderUpdate(): void {
        if (this.headerBorderFrame !== undefined) return;

        if (typeof requestAnimationFrame !== "function") {
            this.updateHeaderBorders();
            return;
        }

        this.headerBorderFrame = requestAnimationFrame(() => {
            this.headerBorderFrame = undefined;
            this.updateHeaderBorders();
        });
    }

    private updateHeaderBorders(): void {
        const panel = this.panelScroll().nativeElement;
        const scrollportTop = panel.getBoundingClientRect().top + panel.clientTop;
        const headers = panel.querySelectorAll<HTMLElement>(
            ".box__header--sticky, .satellites__header--sticky"
        );
        const content = panel.querySelectorAll<HTMLElement>(
            ".box__header:not(.box__header--sticky), .box__child, .sort-item, .virtual-scroll__item"
        );

        headers.forEach((header) => {
            const headerBounds = header.getBoundingClientRect();
            const isStuck = Math.abs(headerBounds.top - scrollportTop) <= 1;
            const hasContentBehind =
                isStuck &&
                Array.from(content).some((element) => {
                    const bounds = element.getBoundingClientRect();
                    return bounds.top < headerBounds.bottom && bounds.bottom > headerBounds.top;
                });

            header.classList.toggle("sticky-header--over-content", hasContentBehind);
        });
    }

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
