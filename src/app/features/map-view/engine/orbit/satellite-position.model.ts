export interface SatellitePositionSnapshot {
    revision: number;
    /** Unix timestamp in simulated UTC when these samples begin. */
    sampleTime: number;
    /** Simulated duration covered by the interpolated samples. */
    sampleDurationMs: number;
    /** Twenty floats per catalog row: two projected positions and their time-scaled tangents. */
    positions: Float32Array;
    /** Validity flags aligned with positions; invalid rows keep their slot and are hidden. */
    validPositionMask: Uint8Array;
    /** Active flags aligned with positions; zero means inactive. */
    activeSatelliteMask: Uint8Array;
    catalogIndices: Uint32Array;
}

export interface SatelliteOrbit {
    catalogIndex: number;
    /** Interleaved inertial ECI xyz and Earth-fixed Mercator xy for each orbit sample. */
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
    | { type: "setPaused"; paused: boolean }
    | {
          type: "setClock";
          simulationTime: number;
          playing: boolean;
          rate: number;
      }
    | {
          type: "setActiveSatellites";
          catalogRevision: number;
          revision: number;
          activeSatelliteIndices: Uint32Array;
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
export const SATELLITE_POSITION_STRIDE = 20;

/** Per-satellite projected-position fields used by the CPU and vertex shader. */
export const SATELLITE_GLOBE_START_OFFSET = 0;
export const SATELLITE_MAP_START_OFFSET = 3;
export const SATELLITE_GLOBE_START_TANGENT_OFFSET = 5;
export const SATELLITE_MAP_START_TANGENT_OFFSET = 8;
export const SATELLITE_GLOBE_END_OFFSET = 10;
export const SATELLITE_MAP_END_OFFSET = 13;
export const SATELLITE_GLOBE_END_TANGENT_OFFSET = 15;
export const SATELLITE_MAP_END_TANGENT_OFFSET = 18;
