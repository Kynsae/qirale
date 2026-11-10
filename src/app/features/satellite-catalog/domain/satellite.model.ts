import type { OrbitalRegime } from "./orbital-regimes.data";
import type { SatelliteNetworkCode } from "./satellite-networks.data";

export interface Satellite {
    id: string;
    noradId: number | null;
    type: number;
    name: string;
    network: SatelliteNetworkCode;
    countryCode: string;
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
