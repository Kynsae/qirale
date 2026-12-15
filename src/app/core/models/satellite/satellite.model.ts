import type { OrbitalRegime } from "./orbital-regimes.data";
import type { SatelliteNetwork } from "./satellite-networks.data";
import type { SatelliteType } from "./satellite-types.data";

/**
 * Describes the satellite contract.
 */
export interface Satellite {
    id: string;
    noradId: number | null;
    type: SatelliteType;
    name: string;
    constellationId: number | null;
    network: SatelliteNetwork;
    owner: string;
    launchDate: string;
    launchSite: string;
    period: number | null;
    inclination: number | null;
    epoch: number | null;
    meanMotion: number | null;
    eccentricity: number | null;
    raOfAscNode: number | null;
    argOfPericenter: number | null;
    meanAnomaly: number | null;
    revAtEpoch: number | null;
    bstar: number | null;
    semimajorAxis: number | null;
    apoapsis: number | null;
    periapsis: number | null;
    orbitalRegime: OrbitalRegime;
}
