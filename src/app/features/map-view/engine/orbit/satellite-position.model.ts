export interface SatellitePositionSnapshot {
    revision: number;
    sampleTime: number;
    sampleDurationMs: number;
    /** Ten floats per satellite: globe xyz + Mercator xy at both sample times. */
    positions: Float32Array;
    /** Search-result flags aligned with the packed positions after invalid samples are omitted. */
    searchResultMask?: Uint8Array;
    /** Catalog row indexes aligned with the packed positions after invalid samples are omitted. */
    catalogIndices?: Uint32Array;
}

export interface SatelliteOrbit {
    catalogIndex: number;
    /** Interleaved globe xyz and Mercator xy coordinates for each orbit sample. */
    positions: Float32Array;
}

/** CONSTANTS */
export const SATELLITE_ORBIT_POSITION_STRIDE = 5;

export type SatellitePropagationRequest =
    | {
          type: "initialize";
          catalogRevision: number;
          orbitalElements: Float64Array;
      }
    | {
          type: "orbit";
          catalogRevision: number;
          requestId: number;
          catalogIndex: number;
      }
    | {
          type: "clearOrbit";
          catalogRevision: number;
          requestId: number;
      }
    | {
          type: "select";
          catalogRevision: number;
          revision: number;
          indices: Uint32Array;
      };

export type SatellitePropagationResponse =
    | { type: "initialized"; catalogRevision: number }
    | {
          type: "positions";
          catalogRevision: number;
          snapshot: SatellitePositionSnapshot;
      }
    | {
          type: "orbit";
          catalogRevision: number;
          requestId: number;
          orbit: SatelliteOrbit;
      }
    | { type: "error"; catalogRevision: number; message: string };

/** CONSTANTS */
/** Packed orbital field indexes transferred from the satellite CSV-backed model. */
export const ORBIT_EPOCH = 0;
export const ORBIT_MEAN_MOTION = 1;
export const ORBIT_ECCENTRICITY = 2;
export const ORBIT_INCLINATION = 3;
export const ORBIT_RA_OF_ASC_NODE = 4;
export const ORBIT_ARG_OF_PERICENTER = 5;
export const ORBIT_MEAN_ANOMALY = 6;
export const ORBIT_BSTAR = 7;
export const ORBIT_NORAD_ID = 8;
export const ORBITAL_ELEMENT_STRIDE = 9;
export const SATELLITE_POSITION_STRIDE = 10;
