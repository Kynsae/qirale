import type { OrbitalRegime } from '../constants/orbital-regimes.data';

export interface Satellite {
  objectId: string;
  orbitalRegime: OrbitalRegime;
  objectType: number;
  satName: string;
  countryCode: string;
  launchDate: string;
  launchSite: string;
  period: number | null;
  inclination: number | null;
  apogee: number | null;
  perigee: number | null;
  epoch: number | null;
  meanMotion: number | null;
  eccentricity: number | null;
  raOfAscNode: number | null;
  argOfPericenter: number | null;
  meanAnomaly: number | null;
  revAtEpoch: number | null;
  bstar: number | null;
  meanMotionDot: number | null;
  meanMotionDdot: number | null;
  semimajorAxis: number | null;
  apoapsis: number | null;
  periapsis: number | null;
}
