import type { Satellite } from '../models/satellite';
import { ORBITAL_REGIMES, type OrbitalRegime } from '../constants/orbital-regimes.data';

type OrbitalRegimeInput = Pick<
  Satellite,
  | 'inclination'
  | 'apogee'
  | 'perigee'
  | 'eccentricity'
  | 'semimajorAxis'
  | 'apoapsis'
  | 'periapsis'
>;

/**
 * Classify an Earth orbit using ESA Space Environment Report Table 1.2.
 * Heights are in km, semi-major axis in km from Earth's centre, and angles
 * in degrees. If inclusive ESA ranges overlap at a boundary, table order wins.
 *
 * ESA lists no numeric definition for UFO or ESO in that table. Here, an
 * eccentricity of at least 1 or a non-positive semi-major axis is treated as
 * an escape orbit (ESO); unmatched or insufficient data is UFO.
 */
export function classifyOrbitalRegime(satellite: OrbitalRegimeInput): OrbitalRegime {
  const inclination = satellite.inclination;
  const perigee = satellite.perigee ?? satellite.periapsis;
  const apogee = satellite.apogee ?? satellite.apoapsis;
  const eccentricity = satellite.eccentricity;
  const semimajorAxis = satellite.semimajorAxis;

  if (
    (isFiniteNumber(eccentricity) && eccentricity >= 1) ||
    (isFiniteNumber(semimajorAxis) && semimajorAxis <= 0)
  ) {
    return ORBITAL_REGIMES.ESO;
  }

  // Keep the ESA table's row order to resolve overlapping inclusive limits.
  if (
    isInRange(inclination, 0, 25) &&
    isInRange(perigee, 35586, 35986) &&
    isInRange(apogee, 35586, 35986)
  ) {
    return ORBITAL_REGIMES.GEO;
  }
  if (
    isInRange(semimajorAxis, 37948, 46380) &&
    isInRange(eccentricity, 0, 0.25) &&
    isInRange(inclination, 25, 180)
  ) {
    return ORBITAL_REGIMES.IGO;
  }
  if (
    isInRange(semimajorAxis, 37948, 46380) &&
    isInRange(eccentricity, 0, 0.25) &&
    isInRange(inclination, 0, 25)
  ) {
    return ORBITAL_REGIMES.EGO;
  }
  if (
    isInRange(inclination, 50, 70) &&
    isInRange(perigee, 18100, 24300) &&
    isInRange(apogee, 18100, 24300)
  ) {
    return ORBITAL_REGIMES.NSO;
  }
  if (
    isInRange(inclination, 0, 90) &&
    isInRange(perigee, 0, 2000) &&
    isInRange(apogee, 31570, 40002)
  ) {
    return ORBITAL_REGIMES.GTO;
  }
  if (isInRange(perigee, 2000, 31570) && isInRange(apogee, 2000, 31570)) {
    return ORBITAL_REGIMES.MEO;
  }
  if (isInRange(perigee, 31570, 40002) && isGreaterThan(apogee, 40002)) {
    return ORBITAL_REGIMES.GHO;
  }
  if (isInRange(perigee, 0, 2000) && isInRange(apogee, 0, 2000)) {
    return ORBITAL_REGIMES.LEO;
  }
  if (isGreaterThan(perigee, 40002) && isGreaterThan(apogee, 40002)) {
    return ORBITAL_REGIMES.HAO;
  }
  if (isInRange(perigee, 2000, 31570) && isInRange(apogee, 31570, 40002)) {
    return ORBITAL_REGIMES.MGO;
  }
  if (isInRange(perigee, 0, 31570) && isGreaterThan(apogee, 40002)) {
    return ORBITAL_REGIMES.HEO;
  }
  if (isInRange(perigee, 0, 2000) && isInRange(apogee, 2000, 31570)) {
    return ORBITAL_REGIMES.LMO;
  }

  return ORBITAL_REGIMES.UFO;
}

function isFiniteNumber(value: number | null): value is number {
  return value !== null && Number.isFinite(value);
}

function isInRange(value: number | null, minimum: number, maximum: number): value is number {
  return isFiniteNumber(value) && value >= minimum && value <= maximum;
}

function isGreaterThan(value: number | null, minimum: number): value is number {
  return isFiniteNumber(value) && value > minimum;
}
