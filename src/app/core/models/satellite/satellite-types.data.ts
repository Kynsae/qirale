/**
 * Canonical object type labels used by the live app after CSV codes are decoded.
 */
export const SATELLITE_TYPES = {
    PAYLOAD: "PAYLOAD",
    ROCKET_BODY: "ROCKET BODY",
    DEBRIS: "DEBRIS",
    UNKNOWN: "UNKNOWN",
    OTHER: "OTHER"
} as const satisfies Record<string, string>;

/**
 * Defines the satellite type type.
 */
export type SatelliteType = (typeof SATELLITE_TYPES)[keyof typeof SATELLITE_TYPES];
