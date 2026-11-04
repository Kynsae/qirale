/** Canonical list of satellite network filter options. */
export const SATELLITE_NETWORKS = {
	GPS: "gps",
	STARLINK: "starlink",
	ONEWEB: "oneweb",
	IRIDIUM: "iridium",
	GALILEO: "galileo",
	BEIDOU: "beidou",
	KUIPER: "kuiper"
} as const satisfies Record<string, string>;

export type SatelliteNetwork = (typeof SATELLITE_NETWORKS)[keyof typeof SATELLITE_NETWORKS];
