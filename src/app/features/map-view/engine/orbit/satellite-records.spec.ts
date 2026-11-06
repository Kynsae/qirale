import { propagate } from 'satellite.js';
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
import { buildSatelliteRecords } from './satellite-records';

describe('buildSatelliteRecords', () => {
  it('skips missing or out-of-domain orbital fields', () => {
    const elements = new Float64Array(ORBITAL_ELEMENT_STRIDE * 3);
    elements.set(outputCsvOrbitalElements(), 0);
    elements.set(outputCsvOrbitalElements(), ORBITAL_ELEMENT_STRIDE);
    elements[ORBITAL_ELEMENT_STRIDE + ORBIT_ECCENTRICITY] = 1;
    elements.set(outputCsvOrbitalElements(), ORBITAL_ELEMENT_STRIDE * 2);
    elements[ORBITAL_ELEMENT_STRIDE * 2 + ORBIT_MEAN_MOTION] = Number.NaN;

    const records = buildSatelliteRecords(elements);

    expect(records[0]).not.toBeNull();
    expect(records[1]).toBeNull();
    expect(records[2]).toBeNull();
  });

  it('matches the SGP4 reference position for output.csv row 2 at its epoch', () => {
    const elements = outputCsvOrbitalElements();
    const satrec = buildSatelliteRecords(elements)[0];
    expect(satrec).not.toBeNull();

    const epoch = new Date(elements[ORBIT_EPOCH] * 1000);
    const state = propagate(satrec!, epoch);

    expect(state).not.toBeNull();
    expect(satrec!.error).toBe(0);
    expect(state!.position.x).toBeCloseTo(-5245.370298809539, 3);
    expect(state!.position.y).toBeCloseTo(-4306.751317469846, 3);
    expect(state!.position.z).toBeCloseTo(-0.0034215784210112057, 3);
  });
});

function outputCsvOrbitalElements(): Float64Array {
  // The first record's orbital values are copied from output.csv row 2.
  const elements = new Float64Array(ORBITAL_ELEMENT_STRIDE);
  elements[ORBIT_EPOCH] = 1793745654;
  elements[ORBIT_MEAN_MOTION] = 15.47566228;
  elements[ORBIT_ECCENTRICITY] = 0.02321601;
  elements[ORBIT_INCLINATION] = 42.0139;
  elements[ORBIT_RA_OF_ASC_NODE] = 219.388;
  elements[ORBIT_ARG_OF_PERICENTER] = 274.1179;
  elements[ORBIT_MEAN_ANOMALY] = 83.3162;
  elements[ORBIT_BSTAR] = 0.0007431985;
  elements[ORBIT_MEAN_MOTION_DOT] = 0.0011916;
  elements[ORBIT_MEAN_MOTION_DDOT] = 0.000010143072;
  return elements;
}
