/** CONSTANTS */
/** Canonical network names stored in the satellite CSV. */
export const SATELLITE_NETWORKS = {
    GPS: "GPS",
    STARLINK: "STARLINK",
    ONEWEB: "ONEWEB",
    IRIDIUM: "IRIDIUM",
    GALILEO: "GALILEO",
    BEIDOU: "BEIDOU",
    KUIPER: "KUIPER",
    OTHER: "OTHER"
} as const satisfies Record<string, string>;

export type SatelliteNetwork = (typeof SATELLITE_NETWORKS)[keyof typeof SATELLITE_NETWORKS];
