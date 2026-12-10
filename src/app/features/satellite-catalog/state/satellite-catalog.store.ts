import { Service, computed, effect, inject, signal } from "@angular/core";
import type { OrbitalRegime } from "../../../core/models/satellite/orbital-regimes.data";
import type { SatelliteNetwork } from "../../../core/models/satellite/satellite-networks.data";
import type { SatelliteType } from "../../../core/models/satellite/satellite-types.data";
import type { Satellite } from "../../../core/models/satellite/satellite.model";
import { SatelliteCatalogData } from "../data-access/satellite-catalog.data";
import { AppLoaderManager, APP_LOAD_TASK_IDS } from "../../../core/services/app-loader-manager";

/**
 * Describes the satellite filters contract.
 */
export interface SatelliteFilters {
    networks: readonly SatelliteNetwork[];
    objectTypes: readonly SatelliteType[];
    orbitalRegimes: readonly OrbitalRegime[];
}

/**
 * Defines the satellite sort type.
 */
export type SatelliteSort = {
    field: "name" | "launchDate";
    direction: "ASC" | "DESC";
} | null;

/**
 * CONSTANTS
 */
const EMPTY_SATELLITES: readonly Satellite[] = [];
const EMPTY_FILTERS: SatelliteFilters = {
    networks: [],
    objectTypes: [],
    orbitalRegimes: []
};
const NAME_COLLATOR = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/**
 * Describes the indexed satellite contract.
 */
interface IndexedSatellite {
    satellite: Satellite;
    normalizedName: string;
    normalizedId: string;
}

/**
 * Owns satellite catalog state shared by the map and search panel.
 */
@Service()
export class SatelliteCatalogStore {
    /**
     * SERVICES
     */
    private readonly data = inject(SatelliteCatalogData);
    private readonly appLoaderManager = inject(AppLoaderManager);

    /**
     * SIGNALS
     */
    private readonly _searchQuery = signal("");
    private readonly _filters = signal<SatelliteFilters>(EMPTY_FILTERS);
    private readonly _sort = signal<SatelliteSort>(null);

    readonly loadStatus = this.data.catalog.status;
    readonly loadError = this.data.catalog.error;
    readonly satellites = computed(() => {
        const catalog = this.data.catalog;
        if (catalog.status() === "error" || !catalog.hasValue()) return EMPTY_SATELLITES;
        return catalog.value();
    });
    readonly searchQuery = this._searchQuery.asReadonly();
    readonly filters = this._filters.asReadonly();
    readonly sort = this._sort.asReadonly();

    /**
     * COMPUTED SIGNALS
     */
    private readonly indexedCatalog = computed(() =>
        this.satellites().map((satellite): IndexedSatellite => ({
            satellite,
            normalizedName: satellite.name.toLowerCase(),
            normalizedId: satellite.id.toLowerCase()
        }))
    );
    private readonly launchTimestamps = computed(() => {
        const timestamps = new Map<Satellite, number>();
        for (const satellite of this.satellites()) {
            timestamps.set(satellite, Date.parse(satellite.launchDate));
        }
        return timestamps;
    });
    private readonly orderedCatalog = computed(() => {
        const entries = this.indexedCatalog();
        const sort = this._sort();
        if (!sort) return entries;

        const direction = sort.direction === "ASC" ? 1 : -1;
        const launchTimestamps = sort.field === "launchDate" ? this.launchTimestamps() : null;
        return [...entries].sort((left, right) => {
            if (sort.field === "name") {
                return NAME_COLLATOR.compare(left.satellite.name, right.satellite.name) * direction;
            }
            return compareLaunchDates(
                left.satellite.launchDate,
                right.satellite.launchDate,
                launchTimestamps?.get(left.satellite) ?? Number.NaN,
                launchTimestamps?.get(right.satellite) ?? Number.NaN,
                direction
            );
        });
    });

    readonly activeSatellites = computed(() => {
        const query = this._searchQuery().trim().toLowerCase();
        const filters = this._filters();
        const networks = new Set(filters.networks);
        const objectTypes = new Set(filters.objectTypes);
        const orbitalRegimes = new Set(filters.orbitalRegimes);

        const results: Satellite[] = [];
        for (const entry of this.orderedCatalog()) {
            const { satellite, normalizedName, normalizedId } = entry;
            const matchesQuery =
                !query || normalizedName.includes(query) || normalizedId.includes(query);
            const matchesNetwork = networks.size === 0 || networks.has(satellite.network);
            const matchesObjectType = objectTypes.size === 0 || objectTypes.has(satellite.type);
            const matchesOrbitalRegime =
                orbitalRegimes.size === 0 || orbitalRegimes.has(satellite.orbitalRegime);

            if (matchesQuery && matchesNetwork && matchesObjectType && matchesOrbitalRegime) {
                results.push(satellite);
            }
        }

        return results;
    });

    /**
     * Creates a new satellite catalog store instance.
     */
    constructor() {
        effect(() => {
            const status = this.loadStatus();
            if (status === "resolved") {
                this.appLoaderManager.completeTask(APP_LOAD_TASK_IDS.satelliteCatalog);
            } else if (status === "error") {
                this.appLoaderManager.failTask(
                    APP_LOAD_TASK_IDS.satelliteCatalog,
                    this.loadError()
                );
            }
        });
        effect(() => {
            const error = this.loadError();
            if (error) console.error("Could not load the local satellite data.", error);
        });
    }

    /**
     * Sets search query.
     */
    setSearchQuery(query: string): void {
        this._searchQuery.set(query);
    }

    /**
     * Applies the selected catalog filters.
     */
    setFilters(filters: SatelliteFilters): void {
        this._filters.set({
            networks: [...filters.networks],
            objectTypes: [...filters.objectTypes],
            orbitalRegimes: [...filters.orbitalRegimes]
        });
    }

    /**
     * Changes the satellite catalog sort order.
     */
    setSort(sort: SatelliteSort): void {
        this._sort.set(sort);
    }
}

/**
 * Keeps unknown launch dates at the end in either sort direction.
 */
function compareLaunchDates(
    left: string,
    right: string,
    leftTime: number,
    rightTime: number,
    direction: 1 | -1
): number {
    const leftIsValid = Number.isFinite(leftTime);
    const rightIsValid = Number.isFinite(rightTime);

    if (!leftIsValid && !rightIsValid) return left.localeCompare(right) * direction;
    if (!leftIsValid) return 1;
    if (!rightIsValid) return -1;
    return (leftTime - rightTime) * direction;
}
