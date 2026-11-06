import type { Satellite } from '../../../../core/models/satellite';
import {
  ORBIT_ARG_OF_PERICENTER,
  ORBIT_BSTAR,
  ORBIT_ECCENTRICITY,
  ORBIT_EPOCH,
  ORBIT_INCLINATION,
  ORBIT_MEAN_ANOMALY,
  ORBIT_MEAN_MOTION,
  ORBIT_MEAN_MOTION_DDOT,
  ORBIT_MEAN_MOTION_DOT,
  ORBIT_RA_OF_ASC_NODE,
  ORBITAL_ELEMENT_STRIDE,
} from '../../models/satellite-position';

/** Pack only orbital elements already present in output.csv for worker transfer. */
export function packSatelliteOrbitCatalog(satellites: readonly Satellite[]): Float64Array {
  const orbitalElements = new Float64Array(satellites.length * ORBITAL_ELEMENT_STRIDE);

  satellites.forEach((satellite, index) => {
    const offset = index * ORBITAL_ELEMENT_STRIDE;
    orbitalElements[offset + ORBIT_EPOCH] = satellite.epoch ?? Number.NaN;
    orbitalElements[offset + ORBIT_MEAN_MOTION] = satellite.meanMotion ?? Number.NaN;
    orbitalElements[offset + ORBIT_ECCENTRICITY] = satellite.eccentricity ?? Number.NaN;
    orbitalElements[offset + ORBIT_INCLINATION] = satellite.inclination ?? Number.NaN;
    orbitalElements[offset + ORBIT_RA_OF_ASC_NODE] = satellite.raOfAscNode ?? Number.NaN;
    orbitalElements[offset + ORBIT_ARG_OF_PERICENTER] = satellite.argOfPericenter ?? Number.NaN;
    orbitalElements[offset + ORBIT_MEAN_ANOMALY] = satellite.meanAnomaly ?? Number.NaN;
    orbitalElements[offset + ORBIT_BSTAR] = satellite.bstar ?? Number.NaN;
    orbitalElements[offset + ORBIT_MEAN_MOTION_DOT] = satellite.meanMotionDot ?? Number.NaN;
    orbitalElements[offset + ORBIT_MEAN_MOTION_DDOT] = satellite.meanMotionDdot ?? Number.NaN;
  });

  return orbitalElements;
}
