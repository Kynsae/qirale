import type { Satellite } from "../../../core/models/satellite/satellite.model";
import {
    SATELLITE_NETWORKS,
    type SatelliteNetwork
} from "../../../core/models/satellite/satellite-networks.data";

/**
 * Networks that can be used as constellation groups in the model catalog.
 * `OTHER` is intentionally excluded because it does not identify one constellation.
 */
export type SatelliteConstellationId = Exclude<SatelliteNetwork, typeof SATELLITE_NETWORKS.OTHER>;

/**
 * Describes which satellites a model asset represents.
 */
export type SatelliteModelTarget =
    | { kind: "default" }
    | { kind: "constellation"; id: SatelliteConstellationId }
    | { kind: "cosparIds"; ids: readonly string[] };

/**
 * Describes a GLB asset and the satellites it applies to.
 */
export interface SatelliteModelDefinition {
    src: string;
    target: SatelliteModelTarget;
}

/**
 * Model catalog. Add GLBs under `public/data/` and map them here.
 * COSPAR IDs should use the expanded form stored in `Satellite.id`.
 * Exact COSPAR matches take precedence over constellation matches.
 */
export const SATELLITE_MODEL_MANIFEST = [
    { src: "data/iss.glb", target: { kind: "cosparIds", ids: ["1998-067A"] } },
    { src: "data/suomi_npp.glb", target: { kind: "cosparIds", ids: ["2011-061A"] } },
    { src: "data/swot.glb", target: { kind: "cosparIds", ids: ["2022-173A"] } },
    {
        src: "data/landsat_1_2_3.glb",
        target: { kind: "cosparIds", ids: ["1972-058A", "1975-004A", "1978-026A"] }
    },
    { 
        src: "data/landsat_7.glb", target: { 
            kind: "cosparIds", 
            ids: ["1999-020A", "1984-021A"] 
        } 
    },
    {
        src: "data/tdrs.glb",
        target: {
            kind: "cosparIds",
            ids: [
                "1983-026B",
                "1988-091B",
                "1989-021B",
                "1991-054B",
                "1993-003B",
                "1995-035B",
                "2000-034A",
                "2002-011A",
                "2002-055A",
                "2013-004A",
                "2014-004A",
                "2017-047A"
            ]
        }
    },
    {
        src: "data/landsat_8.glb",
        target: { kind: "cosparIds", ids: ["2013-008A", "2021-088A"] }
    },
    {
        src: "data/hubble.glb",
        target: {
            kind: "cosparIds",
            ids: ["2025-135AL", "2025-135AP", "2025-135BS", "2025-135BT"]
        }
    },
    {
        src: "data/cygnss.glb",
        target: {
            kind: "cosparIds",
            ids: [
                "2016-078A",
                "2016-078B",
                "2016-078C",
                "2016-078D",
                "2016-078E",
                "2016-078F",
                "2016-078G",
                "2016-078H"
            ]
        }
    },
    { src: "data/starlink.glb", target: { kind: "constellation", id: "STARLINK" } },
    { src: "data/oneweb.glb", target: { kind: "constellation", id: "ONEWEB" } },
] as const satisfies readonly SatelliteModelDefinition[];

interface SatelliteModelIndex {
    defaultSource: string | null;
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

    if (satellite.network !== SATELLITE_NETWORKS.OTHER) {
        const constellationSource = modelIndex.byConstellation.get(satellite.network);
        if (constellationSource) return constellationSource;
    }

    return modelIndex.defaultSource;
}

/**
 * Builds and validates the model lookup maps once when the catalog is loaded.
 */
function createModelIndex(definitions: readonly SatelliteModelDefinition[]): SatelliteModelIndex {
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
            case "constellation":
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

    return { defaultSource, byConstellation, byCosparId };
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
