/**
 * CONSTANTS
 */
/**
 * Special network value used when a satellite name does not match a constellation.
 */
export const SATELLITE_NETWORKS = {
    OTHER: "OTHER"
} as const satisfies Record<string, string>;

/**
 * Constellation labels come from the constellation patterns CSV.
 */
export type SatelliteNetwork = string;
