import { SATELLITE_NETWORK_CODES, type SatelliteNetworkCode } from "./satellite-networks.data";

/** CONSTANTS */
const NETWORK_RULES: readonly { pattern: RegExp; code: SatelliteNetworkCode }[] = [
    { pattern: /\b(?:GPS|NAVSTAR)\b/i, code: SATELLITE_NETWORK_CODES.GPS },
    { pattern: /\bSTARLINK\b/i, code: SATELLITE_NETWORK_CODES.STARLINK },
    { pattern: /\bONE[\s-]?WEB\b/i, code: SATELLITE_NETWORK_CODES.ONEWEB },
    { pattern: /\bIRIDIUM\b/i, code: SATELLITE_NETWORK_CODES.IRIDIUM },
    { pattern: /\bGALILEO\b/i, code: SATELLITE_NETWORK_CODES.GALILEO },
    { pattern: /\b(?:BEIDOU|BEIDU)\b/i, code: SATELLITE_NETWORK_CODES.BEIDU },
    { pattern: /\b(?:KAIPER|KUIPER)\b/i, code: SATELLITE_NETWORK_CODES.KUIPER }
];

/** Classifies a satellite from the name already present in the source dataset. */
export function classifySatelliteNetwork(name: string): SatelliteNetworkCode {
    const normalizedName = name.trim();
    return (
        NETWORK_RULES.find(({ pattern }) => pattern.test(normalizedName))?.code ??
        SATELLITE_NETWORK_CODES.OTHER
    );
}
