import type { Satellite } from "../../../core/models/satellite/satellite.model";
import type { SatelliteType } from "../../../core/models/satellite/satellite-types.data";
import { SATELLITE_MODEL_MANIFEST } from "../../../core/constants/satellite-model-manifest";
import type {
    SatelliteConstellationId,
    SatelliteModelDefinition
} from "../../../core/constants/satellite-model-manifest";

export { SATELLITE_MODEL_MANIFEST } from "../../../core/constants/satellite-model-manifest";
export type {
    SatelliteConstellationId,
    SatelliteModelDefinition,
    SatelliteModelTarget
} from "../../../core/constants/satellite-model-manifest";

interface SatelliteModelIndex {
    defaultSource: string | null;
    byType: ReadonlyMap<SatelliteType, string>;
    byConstellation: ReadonlyMap<SatelliteConstellationId, string>;
    byCosparId: ReadonlyMap<string, string>;
}

const modelIndex = createModelIndex(SATELLITE_MODEL_MANIFEST);

/**
 * Resolves a satellite to its most specific GLB source.
 */
export function resolveSatelliteModelSource(satellite: Satellite | null): string | null {
    if (!satellite) return modelIndex.defaultSource;

    const cosparSource = modelIndex.byCosparId.get(normalizeCosparId(satellite.id));
    if (cosparSource) return cosparSource;

    if (satellite.constellationId !== null) {
        const constellationSource = modelIndex.byConstellation.get(satellite.constellationId);
        if (constellationSource) return constellationSource;
    }

    const typeSource = modelIndex.byType.get(satellite.type);
    if (typeSource) return typeSource;

    return modelIndex.defaultSource;
}

/**
 * Builds and validates the model lookup maps once when the catalog is loaded.
 */
function createModelIndex(definitions: readonly SatelliteModelDefinition[]): SatelliteModelIndex {
    const byType = new Map<SatelliteType, string>();
    const byConstellation = new Map<SatelliteConstellationId, string>();
    const byCosparId = new Map<string, string>();
    let defaultSource: string | null = null;

    for (const definition of definitions) {
        if (!definition.src.trim()) throw new Error("Satellite model sources cannot be empty.");

        switch (definition.target.kind) {
            case "default":
                if (defaultSource) {
                    throw new Error("The satellite model catalog has multiple defaults.");
                }
                defaultSource = definition.src;
                break;
            case "type":
                addUniqueMapping(
                    byType,
                    definition.target.type,
                    definition.src,
                    `object type ${definition.target.type}`
                );
                break;
            case "constellation":
                if (!Number.isSafeInteger(definition.target.id) || definition.target.id < 0) {
                    throw new Error("Satellite model constellation targets need a valid ID.");
                }
                addUniqueMapping(
                    byConstellation,
                    definition.target.id,
                    definition.src,
                    `constellation ${definition.target.id}`
                );
                break;
            case "cosparIds":
                if (definition.target.ids.length === 0) {
                    throw new Error(`Satellite model "${definition.src}" has no COSPAR IDs.`);
                }
                for (const id of definition.target.ids) {
                    const normalizedId = normalizeCosparId(id);
                    if (!normalizedId) {
                        throw new Error(
                            `Satellite model "${definition.src}" has an empty COSPAR ID.`
                        );
                    }
                    addUniqueMapping(
                        byCosparId,
                        normalizedId,
                        definition.src,
                        `COSPAR ID ${normalizedId}`
                    );
                }
                break;
        }
    }

    return { defaultSource, byType, byConstellation, byCosparId };
}

/**
 * Adds a mapping and reports duplicate selectors in the manifest.
 */
function addUniqueMapping<TKey>(
    map: Map<TKey, string>,
    key: TKey,
    source: string,
    selector: string
): void {
    if (map.has(key))
        throw new Error(`The satellite model catalog has multiple matches for ${selector}.`);
    map.set(key, source);
}

/**
 * Normalizes COSPAR IDs for manifest lookup.
 */
function normalizeCosparId(id: string): string {
    return id.trim().toUpperCase();
}
