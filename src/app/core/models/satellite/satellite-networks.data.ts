/**
 * CONSTANTS
 */
/**
 * Canonical network labels used by the live app after CSV codes are decoded.
 */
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

/**
 * Defines the satellite network type.
 */
export type SatelliteNetwork = (typeof SATELLITE_NETWORKS)[keyof typeof SATELLITE_NETWORKS];

/**
 * Network codes stored in the compact satellite CSV, mapped back to app labels.
 */
export const SATELLITE_NETWORK_CODE_TO_NAME = {
    "0": SATELLITE_NETWORKS.GPS,
    "1": SATELLITE_NETWORKS.STARLINK,
    "2": SATELLITE_NETWORKS.ONEWEB,
    "3": SATELLITE_NETWORKS.IRIDIUM,
    "4": SATELLITE_NETWORKS.GALILEO,
    "5": SATELLITE_NETWORKS.BEIDOU,
    "6": SATELLITE_NETWORKS.KUIPER,
    "7": SATELLITE_NETWORKS.OTHER
} as const satisfies Record<string, SatelliteNetwork>;
