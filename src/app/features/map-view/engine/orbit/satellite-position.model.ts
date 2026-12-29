/**
 * Describes the satellite position snapshot contract.
 */
export interface SatellitePositionSnapshot {
    revision: number;
    /**
     * Clock discontinuity revision used to calculate this snapshot.
     */
    clockRevision: number;
    /**
     * Shared epoch used to express each row's sample start time as a small offset.
     */
    sampleTime: number;
    /**
     * Default simulated duration for rows without explicit sample timing data.
     */
    sampleDurationMs: number;
    /**
     * Per row, sample start offset from sampleTime and the simulated sample duration.
     */
    sampleTimings: Float32Array;
    /**
     * Projected position samples per catalog row.
     */
    positions: Float32Array;
    /**
     * Validity flags aligned with positions; invalid rows keep their slot and are hidden.
     */
    validPositionMask: Uint8Array;
    /**
     * Active flags aligned with positions; zero means inactive.
     */
    activeSatelliteMask: Uint8Array;
    catalogIndices: Uint32Array;
}

/**
 * Describes the satellite position batch start contract.
 */
export interface SatellitePositionBatchStart {
    batchId: number;
    revision: number;
    /**
     * Clock discontinuity revision used to calculate this batch.
     */
    clockRevision: number;
    /**
     * Atomic batches replace the current snapshot only after all chunks are ready.
     */
    atomic?: boolean;
    sampleTime: number;
    sampleDurationMs: number;
}

/**
 * Describes the satellite position chunk contract.
 */
export interface SatellitePositionChunk extends SatellitePositionBatchStart {
    start: number;
    positions: Float32Array;
    validPositionMask: Uint8Array;
    activeSatelliteMask: Uint8Array;
    catalogIndices: Uint32Array;
}

/**
 * Defines the satellite position stream event type.
 */
export type SatellitePositionStreamEvent =
    | {
          type: "activeMask";
          revision: number;
          activeSatelliteMask: Uint8Array;
      }
    | ({ type: "batchStarted" } & SatellitePositionBatchStart & {
              sampleTimings: Float32Array;
              satelliteCount: number;
          })
    | ({ type: "chunk" } & SatellitePositionChunk);

/**
 * Describes the satellite orbit contract.
 */
export interface SatelliteOrbit {
    catalogIndex: number;
    /**
     * Maximum future revolutions available in the prediction sample buffer.
     */
    revolutions: number;
    /**
     * Unix timestamp in simulated UTC when these orbit samples begin.
     */
    sampleTime: number;
    /**
     * Simulated duration covered by the orbit samples.
     */
    durationMs: number;
    /**
     * Simulated duration of one revolution.
     */
    periodMs: number;
    /**
     * Interleaved inertial ECI xyz and Earth-fixed Mercator xy for each orbit sample.
     */
    positions: Float32Array;
}

/**
 * Describes sampled one-revolution paths for the satellite catalog.
 */
export interface SatelliteOrbitBatch {
    /** Identifies one complete refresh of the catalog orbit set. */
    buildId: number;
    batchIndex: number;
    sampleTime: number;
    minLongitude: number;
    maxLongitude: number;
    catalogIndices: Uint32Array;
    /** Starting vertex offset for each orbit in the packed positions array. */
    orbitSampleOffsets: Uint32Array;
    /** Number of vertices in each orbit path. */
    orbitSampleCounts: Uint16Array;
    positions: Float32Array;
}

export type OrbitDisplayMode = "selected" | "all";

/**
 * Default and supported future orbit prediction horizon.
 */
export const ORBIT_PREDICTION_MIN_REVOLUTIONS = 1.0;
export const ORBIT_PREDICTION_MAX_REVOLUTIONS = 9;
export const ORBIT_PREDICTION_DEFAULT_REVOLUTIONS = 1;

/**
 * Stride used for satellite orbit position data.
 */
export const SATELLITE_ORBIT_POSITION_STRIDE = 5;

/**
 * Defines the satellite propagation request type.
 */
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
          revolutions: number;
      }
    | {
          type: "allOrbits";
          catalogRevision: number;
          requestId: number;
      }
    | {
          type: "clearAllOrbits";
          catalogRevision: number;
          requestId: number;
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
          clockRevision: number;
          /**
           * True when the requested time jumped and needs an immediate exact-position preview.
           */
          timeJump: boolean;
          sentAt: number;
      }
    | {
          type: "setActiveSatellites";
          catalogRevision: number;
          revision: number;
          activeSatelliteIndices: Uint32Array;
          hasPositionSnapshot: boolean;
      };

/**
 * Defines the satellite propagation response type.
 */
export type SatellitePropagationResponse =
    | { type: "initialized"; catalogRevision: number }
    | {
          type: "positions";
          catalogRevision: number;
          snapshot: SatellitePositionSnapshot;
      }
    | {
          type: "positionBatchStarted";
          catalogRevision: number;
          batch: SatellitePositionBatchStart;
          satelliteCount: number;
      }
    | {
          type: "positionChunk";
          catalogRevision: number;
          chunk: SatellitePositionChunk;
      }
    | {
          type: "positionBatchCompleted";
          catalogRevision: number;
          batchId: number;
          revision: number;
          clockRevision: number;
      }
    | {
          type: "orbit";
          catalogRevision: number;
          requestId: number;
          orbit: SatelliteOrbit;
      }
    | {
          type: "allOrbits";
          catalogRevision: number;
          requestId: number;
          batch: SatelliteOrbitBatch;
      }
    | {
          type: "allOrbitsCompleted";
          catalogRevision: number;
          requestId: number;
          buildId: number;
          batchCount: number;
      }
    | { type: "error"; catalogRevision: number; message: string };

/**
 * Packed orbital field indexes transferred from the satellite CSV-backed model.
 */
export const ORBIT_EPOCH = 0;
export const ORBIT_MEAN_MOTION = 1;
export const ORBIT_ECCENTRICITY = 2;
export const ORBIT_INCLINATION = 3;
export const ORBIT_RA_OF_ASC_NODE = 4;
export const ORBIT_ARG_OF_PERICENTER = 5;
export const ORBIT_MEAN_ANOMALY = 6;
export const ORBIT_BSTAR = 7;
export const ORBIT_NORAD_ID = 8;
/**
 * Stride used for orbital element data.
 */
export const ORBITAL_ELEMENT_STRIDE = 9;
export const SATELLITE_POSITION_SAMPLE_COUNT = 24;
/**
 * Each sample stores globe xyz and unwrapped longitude; Mercator y values follow in a separate block.
 */
export const SATELLITE_POSITION_SAMPLE_STRIDE = 4;
export const SATELLITE_POSITION_MERCATOR_OFFSET =
    SATELLITE_POSITION_SAMPLE_COUNT * SATELLITE_POSITION_SAMPLE_STRIDE;
/**
 * RGBA32F texels per satellite row, with up to four Mercator y values packed per texel.
 */
export const SATELLITE_POSITION_TEXTURE_TEXELS_PER_SATELLITE =
    SATELLITE_POSITION_SAMPLE_COUNT + Math.ceil(SATELLITE_POSITION_SAMPLE_COUNT / 4);
/**
 * Pad each row to a complete number of RGBA32F texels for direct texture upload.
 */
export const SATELLITE_POSITION_STRIDE = SATELLITE_POSITION_TEXTURE_TEXELS_PER_SATELLITE * 4;
