/** Canonical object type names stored in the satellite CSV. */
export const SATELLITE_TYPES = {
    PAYLOAD: "PAYLOAD",
    ROCKET_BODY: "ROCKET BODY",
    DEBRIS: "DEBRIS",
    UNKNOWN: "UNKNOWN",
    OTHER: "OTHER"
} as const satisfies Record<string, string>;

export type SatelliteType = (typeof SATELLITE_TYPES)[keyof typeof SATELLITE_TYPES];
