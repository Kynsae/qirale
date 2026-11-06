import { constants, degreesToRadians } from 'satellite.js';
import { mercatorY } from '../geometry/projection';
import { packSatellitePositions } from './satellite-position-geometry';

describe('packSatellitePositions', () => {
  it('preserves orbital altitude and unwraps longitude across the dateline', () => {
    const radius = constants.earthRadius;
    const startLongitude = degreesToRadians(179);
    const endLongitude = degreesToRadians(-179);
    const positions = packSatellitePositions(
      new Float64Array([0, radius * 2, 0, 0, radius * 2, 0]),
      new Float64Array([
        degreesToRadians(20),
        startLongitude,
        0,
        degreesToRadians(21),
        endLongitude,
        0,
      ]),
      new Int8Array([0, 0]),
      1,
    );

    expect(positions).toHaveLength(10);
    expect(Math.hypot(positions[0], positions[1], positions[2])).toBeCloseTo(2, 5);
    expect(positions[3]).toBeCloseTo(startLongitude, 5);
    expect(positions[8]).toBeCloseTo(degreesToRadians(181), 5);
    expect(positions[4]).toBeCloseTo(mercatorY(20), 5);
    expect(positions[9]).toBeCloseTo(mercatorY(21), 5);
  });

  it('omits satellites with failed propagation samples', () => {
    const radius = constants.earthRadius;
    const positions = packSatellitePositions(
      new Float64Array([0, 0, radius, 0, 0, radius]),
      new Float64Array([0, 0, 0, 0, 0, 0]),
      new Int8Array([0, 6]),
      1,
    );

    expect(positions).toHaveLength(0);
  });
});
