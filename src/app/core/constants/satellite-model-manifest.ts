import {
    SATELLITE_NETWORKS,
    type SatelliteNetwork
} from "../models/satellite/satellite-networks.data";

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
 * Model catalog. Add GLBs under `public/data/satellites/models/` and map them here.
 * COSPAR IDs should use the expanded form stored in `Satellite.id`.
 * Exact COSPAR matches take precedence over constellation matches.
 */
export const SATELLITE_MODEL_MANIFEST = [
    {
        src: "data/satellites/models/themis.glb",
        target: {
            kind: "cosparIds",
            ids: [
                "2007-004A",
                "2007-004B",
                "2007-004C",
                "2007-004D",
                "2007-004E"
            ]
        }
    },
    {
        src: "data/satellites/models/acs3.glb",
        target: {
            kind: "cosparIds",
            ids: ["2024-077B"]
        }
    },
    {
        src: "data/satellites/models/terra.glb",
        target: {
            kind: "cosparIds",
            ids: ["1999-068A"]
        }
    },
    {
        src: "data/satellites/models/iss.glb",
        target: {
            kind: "cosparIds",
            ids: ["1998-067A"]
        }
    },
    {
        src: "data/satellites/models/suomi_npp.glb",
        target: {
            kind: "cosparIds",
            ids: ["2011-061A"]
        }
    },
    {
        src: "data/satellites/models/swot.glb",
        target: {
            kind: "cosparIds",
            ids: ["2022-173A"]
        }
    },
    {
        src: "data/satellites/models/landsat_1_2_3.glb",
        target: {
            kind: "cosparIds",
            ids: ["1972-058A", "1975-004A", "1978-026A"]
        }
    },
    {
        src: "data/satellites/models/landsat_7.glb",
        target: {
            kind: "cosparIds",
            ids: ["1999-020A", "1984-021A"]
        }
    },
    {
        src: "data/satellites/models/landsat_8.glb",
        target: {
            kind: "cosparIds",
            ids: ["2013-008A", "2021-088A"]
        }
    },
    {
        src: "data/satellites/models/tdrs.glb",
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
        src: "data/satellites/models/hubble.glb",
        target: {
            kind: "cosparIds",
            ids: ["1990-037B"]
        }
    },
    {
        src: "data/satellites/models/cygnss.glb",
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
    {
        src: "data/satellites/models/starlink.glb",
        target: { kind: "constellation", id: "STARLINK" }
    },
    {
        src: "data/satellites/models/oneweb.glb",
        target: { kind: "constellation", id: "ONEWEB" }
    }
] as const satisfies readonly SatelliteModelDefinition[];
