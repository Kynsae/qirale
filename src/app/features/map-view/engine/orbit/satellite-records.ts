import { json2satrec, type OMMJsonObject, type SatRec } from 'satellite.js';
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

/** Build SGP4 records from the orbital columns packed from output.csv. */
export function buildSatelliteRecords(orbitalElements: Float64Array): (SatRec | null)[] {
  const recordCount = Math.floor(orbitalElements.length / ORBITAL_ELEMENT_STRIDE);
  const records: (SatRec | null)[] = new Array(recordCount).fill(null);

  for (let index = 0; index < recordCount; index += 1) {
    const offset = index * ORBITAL_ELEMENT_STRIDE;
    const epoch = orbitalElements[offset + ORBIT_EPOCH];
    const meanMotion = orbitalElements[offset + ORBIT_MEAN_MOTION];
    const eccentricity = orbitalElements[offset + ORBIT_ECCENTRICITY];
    const inclination = orbitalElements[offset + ORBIT_INCLINATION];
    const raOfAscNode = orbitalElements[offset + ORBIT_RA_OF_ASC_NODE];
    const argOfPericenter = orbitalElements[offset + ORBIT_ARG_OF_PERICENTER];
    const meanAnomaly = orbitalElements[offset + ORBIT_MEAN_ANOMALY];
    const bstar = orbitalElements[offset + ORBIT_BSTAR];
    const meanMotionDot = orbitalElements[offset + ORBIT_MEAN_MOTION_DOT];
    const meanMotionDdot = orbitalElements[offset + ORBIT_MEAN_MOTION_DDOT];

    if (
      !Number.isFinite(epoch) ||
      !Number.isFinite(meanMotion) ||
      !Number.isFinite(eccentricity) ||
      !Number.isFinite(inclination) ||
      !Number.isFinite(raOfAscNode) ||
      !Number.isFinite(argOfPericenter) ||
      !Number.isFinite(meanAnomaly) ||
      !Number.isFinite(bstar) ||
      !Number.isFinite(meanMotionDot) ||
      !Number.isFinite(meanMotionDdot) ||
      meanMotion <= 0 ||
      eccentricity < 0 ||
      eccentricity >= 1 ||
      inclination < 0 ||
      inclination > 180
    ) {
      continue;
    }

    const epochDate = new Date(epoch * 1000);
    if (!Number.isFinite(epochDate.getTime())) continue;

    const omm: OMMJsonObject = {
      OBJECT_NAME: `output.csv row ${index + 2}`,
      OBJECT_ID: `output-row-${index}`,
      EPOCH: epochDate.toISOString(),
      MEAN_MOTION: meanMotion,
      ECCENTRICITY: eccentricity,
      INCLINATION: inclination,
      RA_OF_ASC_NODE: raOfAscNode,
      ARG_OF_PERICENTER: argOfPericenter,
      MEAN_ANOMALY: meanAnomaly,
      EPHEMERIS_TYPE: 0,
      CLASSIFICATION_TYPE: 'U',
      // output.csv has no NORAD catalog or element-set number. These metadata
      // values are deterministic internal placeholders and do not affect SGP4.
      NORAD_CAT_ID: index + 1,
      ELEMENT_SET_NO: index + 1,
      BSTAR: bstar,
      MEAN_MOTION_DOT: meanMotionDot,
      MEAN_MOTION_DDOT: meanMotionDdot,
    };

    try {
      records[index] = json2satrec(omm);
    } catch {
      // Keep malformed orbital rows out of the marker layer.
    }
  }

  return records;
}
