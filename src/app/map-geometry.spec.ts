import { describe, expect, it } from 'vitest';
import {
  buildLandMeshes,
  latitudeFromMercatorY,
  mercatorY,
  MERCATOR_MAX_LATITUDE,
  parsePolygonShapefile,
  wrapLongitude,
  type LandPolygon,
} from './map-geometry';

describe('polygon shapefile parsing', () => {
  it('parses a polygon record with a hole and an antimeridian crossing', () => {
    const polygons = parsePolygonShapefile(makePolygonShapefile([
      [point(170, -10), point(170, 10), point(-170, 10), point(-170, -10), point(170, -10)],
      [point(175, -2), point(-175, -2), point(-175, 2), point(175, 2), point(175, -2)],
    ]));

    expect(polygons).toHaveLength(1);
    expect(polygons[0].holes).toHaveLength(1);
    expect(Math.max(...polygons[0].outer.map(({ longitude }) => longitude))).toBe(190);
    expect(polygons[0].holes[0].every(({ latitude }) => Number.isFinite(latitude))).toBe(true);
  });

  it('triangulates concave land and clips antimeridian geometry for Mercator', () => {
    const polygons = parsePolygonShapefile(makePolygonShapefile([
      [
        point(170, -10), point(170, 10), point(180, 6), point(-170, 10),
        point(-170, -10), point(170, -10),
      ],
      [point(175, -2), point(-175, -2), point(-175, 2), point(175, 2), point(175, -2)],
    ]));

    const meshes = buildLandMeshes(polygons);
    expect(meshes.mercatorLand.length).toBeGreaterThan(0);
    expect(meshes.mercatorWater.length).toBeGreaterThan(0);
    expect(meshes.countryBorderLines.length).toBeGreaterThan(0);
    expect(meshes.countryBorderGeoLines.length).toBeGreaterThan(0);
    expect(meshes.mercatorLand.length % 6).toBe(0);
    expect(meshes.mercatorWater.length % 6).toBe(0);
    expect(meshes.countryBorderLines.length % 4).toBe(0);
    expect(meshes.countryBorderGeoLines.length % 4).toBe(0);

    for (const mesh of [meshes.mercatorLand, meshes.mercatorWater]) {
      for (let i = 0; i < mesh.length; i += 6) {
        const longitudes = [mesh[i], mesh[i + 2], mesh[i + 4]];
        expect(Math.max(...longitudes) - Math.min(...longitudes)).toBeLessThanOrEqual(180);
        expect(longitudes.every((longitude) => longitude >= -180 && longitude <= 180)).toBe(true);
      }
    }
  });

  it('fills a south polar cap across the Mercator world edge', () => {
    const antarctica: LandPolygon = {
      outer: [
        point(-180, -70), point(-90, -74), point(0, -72), point(90, -74), point(180, -70),
        point(180, -90), point(0, -90),
      ],
      holes: [],
    };
    const mesh = buildLandMeshes([antarctica]).mercatorLand;
    const bottomEdgeLongitudes: number[] = [];

    for (let i = 0; i < mesh.length; i += 2) {
      if (Math.abs(mesh[i + 1] + MERCATOR_MAX_LATITUDE) < 0.001) {
        bottomEdgeLongitudes.push(mesh[i]);
      }
    }

    expect(Math.max(...bottomEdgeLongitudes) - Math.min(...bottomEdgeLongitudes)).toBeGreaterThan(300);
  });

  it('simplifies dense country outlines before triangulating them', () => {
    const denseOutline: LandPolygon = {
      outer: Array.from({ length: 720 }, (_, index) => {
        const angle = (index / 720) * Math.PI * 2;
        return point(Math.cos(angle), Math.sin(angle));
      }),
      holes: [],
    };

    const meshes = buildLandMeshes([denseOutline]);
    expect(meshes.mercatorLand.length / 6).toBeLessThan(100);
  });
});

describe('Mercator projection helpers', () => {
  it('clamps the poles to the finite Web Mercator world edge', () => {
    expect(mercatorY(90)).toBeCloseTo(Math.PI, 6);
    expect(mercatorY(-90)).toBeCloseTo(-Math.PI, 6);
    expect(latitudeFromMercatorY(Math.PI)).toBeCloseTo(MERCATOR_MAX_LATITUDE, 6);
  });

  it('wraps longitude around the antimeridian', () => {
    expect(wrapLongitude(181)).toBe(-179);
    expect(wrapLongitude(-181)).toBe(179);
    expect(wrapLongitude(540)).toBe(-180);
  });
});

function makePolygonShapefile(rings: Array<Array<{ longitude: number; latitude: number }>>): ArrayBuffer {
  const points = rings.flat();
  const contentBytes = 44 + rings.length * 4 + points.length * 16;
  const fileBytes = 100 + 8 + contentBytes;
  const buffer = new ArrayBuffer(fileBytes);
  const view = new DataView(buffer);

  view.setInt32(0, 9994, false);
  view.setInt32(24, fileBytes / 2, false);
  view.setInt32(28, 1000, true);
  view.setInt32(32, 5, true);

  const longitudes = points.map(({ longitude }) => longitude);
  const latitudes = points.map(({ latitude }) => latitude);
  view.setFloat64(36, Math.min(...longitudes), true);
  view.setFloat64(44, Math.min(...latitudes), true);
  view.setFloat64(52, Math.max(...longitudes), true);
  view.setFloat64(60, Math.max(...latitudes), true);

  view.setInt32(100, 1, false);
  view.setInt32(104, contentBytes / 2, false);
  view.setInt32(108, 5, true);
  view.setFloat64(112, Math.min(...longitudes), true);
  view.setFloat64(120, Math.min(...latitudes), true);
  view.setFloat64(128, Math.max(...longitudes), true);
  view.setFloat64(136, Math.max(...latitudes), true);
  view.setInt32(144, rings.length, true);
  view.setInt32(148, points.length, true);

  let start = 0;
  rings.forEach((ring, index) => {
    view.setInt32(152 + index * 4, start, true);
    start += ring.length;
  });

  let offset = 152 + rings.length * 4;
  for (const { longitude, latitude } of points) {
    view.setFloat64(offset, longitude, true);
    view.setFloat64(offset + 8, latitude, true);
    offset += 16;
  }

  return buffer;
}

function point(longitude: number, latitude: number): { longitude: number; latitude: number } {
  return { longitude, latitude };
}
