import { Service, computed, effect, inject, signal } from "@angular/core";
import type { OrbitalRegime } from "../../../core/models/satellite/orbital-regimes.data";
import {
    SATELLITE_NETWORKS,
    type SatelliteNetwork
} from "../../../core/models/satellite/satellite-networks.data";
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

const EMPTY_SATELLITES: readonly Satellite[] = [];
const EMPTY_FILTERS: SatelliteFilters = {
    networks: [],
    objectTypes: [],
    orbitalRegimes: []
};
const NAME_COLLATOR = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

function normalizeSearchText(value: string): string {
    return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

function compactSearchText(value: string): string {
    return normalizeSearchText(value).replace(/[^\p{L}\p{N}]/gu, "");
}

function tokenizeSearchText(value: string): string[] {
    return normalizeSearchText(value).match(/[\p{L}\p{N}]+/gu) ?? [];
}

function indexSearchText(value: string): IndexedSearchText {
    const normalized = normalizeSearchText(value);
    const words: string[] = normalized.match(/[\p{L}\p{N}]+/gu) ?? [];
    const compact = normalized.replace(/[^\p{L}\p{N}]/gu, "");

    return {
        compact,
        terms: compact && !words.includes(compact) ? [...words, compact] : words
    };
}

function scoreSearchMatch(
    entry: IndexedSatellite,
    compactQuery: string,
    queryTerms: readonly string[]
): number {
    if (!compactQuery) return 0;

    const { nameSearch, identifierSearches } = entry;
    if (nameSearch.compact === compactQuery) return 1000;
    if (identifierSearches.some((field) => field.compact === compactQuery)) return 950;
    if (nameSearch.compact.startsWith(compactQuery)) return 700;
    if (identifierSearches.some((field) => field.compact.startsWith(compactQuery))) return 600;
    if (nameSearch.compact.includes(compactQuery)) return 500;
    if (identifierSearches.some((field) => field.compact.includes(compactQuery))) return 400;

    let score = 100;
    for (const queryTerm of queryTerms) {
        let bestTermScore = scoreSearchTerm(nameSearch, queryTerm, 30);
        for (const field of identifierSearches) {
            bestTermScore = Math.max(bestTermScore, scoreSearchTerm(field, queryTerm, 20));
        }
        if (bestTermScore === 0) return 0;
        score += bestTermScore;
    }

    return score;
}

function scoreSearchTerm(field: IndexedSearchText, queryTerm: string, weight: number): number {
    let score = 0;
    for (const term of field.terms) {
        if (term === queryTerm) score = Math.max(score, weight + 3);
        else if (term.startsWith(queryTerm)) score = Math.max(score, weight + 2);
        else if (term.includes(queryTerm)) score = Math.max(score, weight + 1);
    }
    return score;
}

interface IndexedSearchText {
    compact: string;
    terms: readonly string[];
}

/**
 * Describes the indexed satellite contract.
 */
interface IndexedSatellite {
    satellite: Satellite;
    nameSearch: IndexedSearchText;
    identifierSearches: readonly IndexedSearchText[];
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

    readonly loadStatus = computed(() => {
        const catalogStatus = this.data.catalog.status();
        const constellationStatus = this.data.constellations.status();
        if (catalogStatus === "error" || constellationStatus === "error") return "error";
        if (catalogStatus === "resolved" && constellationStatus === "resolved") {
            return "resolved";
        }
        return "loading";
    });
    readonly loadError = computed(
        () => this.data.catalog.error() ?? this.data.constellations.error()
    );
    readonly satellites = computed(() => {
        const catalog = this.data.catalog;
        const constellations = this.data.constellations;
        if (
            catalog.status() !== "resolved" ||
            constellations.status() !== "resolved" ||
            !catalog.hasValue() ||
            !constellations.hasValue()
        ) {
            return EMPTY_SATELLITES;
        }

        const networkById = new Map(
            constellations.value().map((constellation) => [constellation.id, constellation.name])
        );
        return catalog.value().map((record): Satellite => {
            const network =
                record.constellationId === null
                    ? SATELLITE_NETWORKS.OTHER
                    : networkById.get(record.constellationId);
            if (!network) {
                throw new Error(
                    `Satellite ${record.id} references unknown constellation ID ${record.constellationId}.`
                );
            }
            return { ...record, network };
        });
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
            nameSearch: indexSearchText(satellite.name),
            identifierSearches: [
                indexSearchText(satellite.id),
                ...(satellite.noradId === null ? [] : [indexSearchText(String(satellite.noradId))])
            ]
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
        const query = this._searchQuery().trim();
        const compactQuery = compactSearchText(query);
        const queryTerms = [...new Set(tokenizeSearchText(query))];
        const filters = this._filters();
        const networks = new Set(filters.networks);
        const objectTypes = new Set(filters.objectTypes);
        const orbitalRegimes = new Set(filters.orbitalRegimes);

        const rankedResults: { satellite: Satellite; score: number }[] = [];
        for (const entry of this.orderedCatalog()) {
            const { satellite } = entry;
            const score = query ? scoreSearchMatch(entry, compactQuery, queryTerms) : 0;
            const matchesQuery = !query || score > 0;
            const matchesNetwork = networks.size === 0 || networks.has(satellite.network);
            const matchesObjectType = objectTypes.size === 0 || objectTypes.has(satellite.type);
            const matchesOrbitalRegime =
                orbitalRegimes.size === 0 || orbitalRegimes.has(satellite.orbitalRegime);

            if (matchesQuery && matchesNetwork && matchesObjectType && matchesOrbitalRegime) {
                rankedResults.push({ satellite, score });
            }
        }

        return rankedResults
            .sort((left, right) => right.score - left.score)
            .map(({ satellite }) => satellite);
    });

    /**
     * Creates a new satellite catalog store instance.
     */
    public constructor() {
        effect(() => {
            const status = this.loadStatus();
            if (status === "resolved") {
                this.appLoaderManager.completeTask(APP_LOAD_TASK_IDS.satelliteCatalog);
            } else if (status === "error") {
                this.appLoaderManager.failTask(APP_LOAD_TASK_IDS.satelliteCatalog);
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
    public setSearchQuery(query: string): void {
        this._searchQuery.set(query);
    }

    /**
     * Applies the selected catalog filters.
     */
    public setFilters(filters: SatelliteFilters): void {
        this._filters.set({
            networks: [...filters.networks],
            objectTypes: [...filters.objectTypes],
            orbitalRegimes: [...filters.orbitalRegimes]
        });
    }

    /**
     * Changes the satellite catalog sort order.
     */
    public setSort(sort: SatelliteSort): void {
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
