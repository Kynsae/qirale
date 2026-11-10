/** CONSTANTS */
/** Canonical list of satellite network filter options. */
export const SATELLITE_NETWORKS = {
    GPS: "gps",
    STARLINK: "starlink",
    ONEWEB: "oneweb",
    IRIDIUM: "iridium",
    GALILEO: "galileo",
    BEIDU: "beidu",
    KUIPER: "kuiper",
    OTHER: "other"
} as const satisfies Record<string, string>;

export type SatelliteNetwork = (typeof SATELLITE_NETWORKS)[keyof typeof SATELLITE_NETWORKS];

export const SATELLITE_NETWORK_CODES = {
    GPS: 0,
    STARLINK: 1,
    ONEWEB: 2,
    IRIDIUM: 3,
    GALILEO: 4,
    BEIDU: 5,
    KUIPER: 6,
    OTHER: 9
} as const;

export type SatelliteNetworkCode =
    (typeof SATELLITE_NETWORK_CODES)[keyof typeof SATELLITE_NETWORK_CODES];

export const SATELLITE_NETWORK_LABELS: Record<SatelliteNetworkCode, string> = {
    [SATELLITE_NETWORK_CODES.GPS]: "GPS",
    [SATELLITE_NETWORK_CODES.STARLINK]: "STARLINK",
    [SATELLITE_NETWORK_CODES.ONEWEB]: "ONEWEB",
    [SATELLITE_NETWORK_CODES.IRIDIUM]: "IRIDIUM",
    [SATELLITE_NETWORK_CODES.GALILEO]: "GALILEO",
    [SATELLITE_NETWORK_CODES.BEIDU]: "BEIDU",
    [SATELLITE_NETWORK_CODES.KUIPER]: "KUIPER",
    [SATELLITE_NETWORK_CODES.OTHER]: "OTHER"
};
