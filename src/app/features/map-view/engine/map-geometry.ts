export interface GeoPoint {
  longitude: number;
  latitude: number;
}

export interface LandPolygon {
  outer: GeoPoint[];
  holes: GeoPoint[][];
}

export interface FillDrawCommand {
  firstVertex: number;
  vertexCount: number;
  water: boolean;
}

export interface LandMeshes {
  globeSurface: Int16Array;
  globeFillCommands: FillDrawCommand[];
  mercatorSurface: Float32Array;
  mercatorFillCommands: FillDrawCommand[];
  countryBorderLines: Float32Array;
  countryBorderGeoLines: Int16Array;
}

// Latitude clamp in degrees; this value projects to Mercator Y = ±π.
export const MERCATOR_MAX_LATITUDE = 85.0511287798066;

// Fixed byte size of the ESRI shapefile header before record data begins.
const SHAPEFILE_HEADER_BYTES = 100;
// ESRI shapefile type code for polygon records.
const POLYGON_SHAPE_TYPE = 5;
// Numerical epsilon for treating near-zero geometry calculations as zero.
const EAR_EPSILON = 1e-10;
// Maximum point-to-segment deviation in projected Mercator units before simplification keeps a vertex.
const MESH_SIMPLIFICATION_TOLERANCE = 0.0001;
// Maximum subdivisions per triangle edge on the globe; smaller polygons use one division.
const GLOBE_TESSELLATION_DIVISIONS = 3;
// Polygon angular diagonal above which globe triangles and borders are subdivided.
const GLOBE_TESSELLATION_THRESHOLD_RADIANS = 20 * Math.PI / 180;

type GeoProjector = (point: GeoPoint) => GeoPoint;

function projectIdentity(point: GeoPoint): GeoPoint {
  return point;
}

function projectMercatorCoordinates(point: GeoPoint): GeoPoint {
  return {
    longitude: point.longitude * Math.PI / 180,
    latitude: mercatorY(point.latitude),
  };
}

function projectSouthPolar(point: GeoPoint): GeoPoint {
  const longitude = point.longitude * Math.PI / 180;
  const radius = Math.tan((90 + point.latitude) * Math.PI / 360);
  return {
    longitude: radius * Math.sin(longitude),
    latitude: -radius * Math.cos(longitude),
  };
}

function unprojectSouthPolar(point: GeoPoint): GeoPoint {
  const radius = Math.hypot(point.longitude, point.latitude);
  if (radius < EAR_EPSILON) return { longitude: 0, latitude: -90 };
  return {
    longitude: Math.atan2(point.longitude, -point.latitude) * 180 / Math.PI,
    latitude: -90 + 2 * Math.atan(radius) * 180 / Math.PI,
  };
}

/** Read the polygon records from an ESRI Polygon shapefile (shape type 5). */
export function parsePolygonShapefile(buffer: ArrayBuffer): LandPolygon[] {
  if (buffer.byteLength < SHAPEFILE_HEADER_BYTES) {
    throw new Error('The land data file is too short to be a shapefile.');
  }

  const view = new DataView(buffer);
  if (view.getInt32(0, false) !== 9994 || view.getInt32(28, true) !== 1000) {
    throw new Error('The land data file has an invalid shapefile header.');
  }

  const fileShapeType = view.getInt32(32, true);
  if (fileShapeType !== POLYGON_SHAPE_TYPE) {
    throw new Error(`Expected Polygon shapefile data, received shape type ${fileShapeType}.`);
  }

  const declaredLength = view.getInt32(24, false) * 2;
  if (declaredLength > buffer.byteLength || declaredLength < SHAPEFILE_HEADER_BYTES) {
    throw new Error('The land data file has an invalid length in its shapefile header.');
  }

  const polygons: LandPolygon[] = [];
  let offset = SHAPEFILE_HEADER_BYTES;

  while (offset < declaredLength) {
    if (offset + 8 > declaredLength) {
      throw new Error('The land data file ends in the middle of a record header.');
    }

    const contentLength = view.getInt32(offset + 4, false) * 2;
    const contentStart = offset + 8;
    const contentEnd = contentStart + contentLength;
    if (contentLength < 4 || contentEnd > declaredLength) {
      throw new Error('The land data file contains an invalid record length.');
    }

    const shapeType = view.getInt32(contentStart, true);
    if (shapeType === POLYGON_SHAPE_TYPE) {
      const recordPolygons = parsePolygonRecord(view, contentStart, contentEnd);
      polygons.push(...recordPolygons);
    } else if (shapeType !== 0) {
      throw new Error(`Unsupported shape type ${shapeType} in the land data file.`);
    }

    offset = contentEnd;
  }

  if (polygons.length === 0) {
    throw new Error('The land data file contains no polygon records.');
  }

  return polygons;
}

function parsePolygonRecord(view: DataView, start: number, end: number): LandPolygon[] {
  const minimumLength = 44;
  if (start + minimumLength > end) {
    throw new Error('The land data file contains a truncated polygon record.');
  }

  const partCount = view.getInt32(start + 36, true);
  const pointCount = view.getInt32(start + 40, true);
  if (partCount < 1 || pointCount < 3) {
    throw new Error('The land data file contains an empty polygon record.');
  }

  const pointsOffset = start + 44 + partCount * 4;
  const expectedEnd = pointsOffset + pointCount * 16;
  if (pointsOffset > end || expectedEnd > end) {
    throw new Error('The land data file contains a truncated polygon coordinate list.');
  }

  const parts: number[] = [];
  for (let i = 0; i < partCount; i += 1) {
    const partStart = view.getInt32(start + 44 + i * 4, true);
    if (partStart < 0 || partStart >= pointCount || (i === 0 && partStart !== 0)) {
      throw new Error('The land data file contains an invalid polygon part index.');
    }
    parts.push(partStart);
  }

  const points: GeoPoint[] = [];
  for (let i = 0; i < pointCount; i += 1) {
    const pointOffset = pointsOffset + i * 16;
    const longitude = view.getFloat64(pointOffset, true);
    const latitude = view.getFloat64(pointOffset + 8, true);
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) {
      throw new Error('The land data file contains a non-finite coordinate.');
    }
    points.push({ longitude, latitude });
  }

  const rings: GeoPoint[][] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const ring = unwrapRing(points.slice(parts[i], parts[i + 1] ?? pointCount));
    if (ring.length >= 3 && Math.abs(signedArea(ring)) > EAR_EPSILON) {
      rings.push(ring);
    }
  }

  const outers = rings.filter((ring) => signedArea(ring) < 0).map((ring) => ({
    outer: ring,
    holes: [] as GeoPoint[][],
  }));
  const holeRings = rings.filter((ring) => signedArea(ring) > 0);

  // ESRI shapefiles encode outer rings clockwise and holes counterclockwise.
  // If winding is absent, keep the record visible by treating its first ring as an outer.
  if (outers.length === 0 && rings.length > 0) {
    outers.push({ outer: rings[0], holes: [] });
    holeRings.splice(holeRings.indexOf(rings[0]), 1);
  }

  for (const ring of holeRings) {
    const alignedRing = alignLongitudes(ring, outers[0]?.outer ?? ring);
    const containingOuter = outers
      .filter(({ outer }) => pointInRing(alignedRing[0], alignLongitudes(outer, alignedRing)))
      .sort((a, b) => Math.abs(signedArea(a.outer)) - Math.abs(signedArea(b.outer)))[0];

    if (containingOuter) {
      containingOuter.holes.push(alignedRing);
    } else {
      // A standalone ring with opposite winding is still land, rather than missing data.
      outers.push({ outer: normalizeWinding(alignedRing, true), holes: [] });
    }
  }

  return outers;
}

/** Build separate fill meshes for the Mercator map and globe mask. */
export function buildLandMeshes(polygons: LandPolygon[]): LandMeshes {
  const globeSurface: number[] = [];
  const globeFillCommands: FillDrawCommand[] = [];
  const mercatorSurface: number[] = [];
  const mercatorFillCommands: FillDrawCommand[] = [];
  const countryBorderLines: number[] = [];
  const countryBorderGeoLines: number[] = [];

  const orderedPolygons = [...polygons].sort((a, b) =>
    Math.abs(signedArea(b.outer)) - Math.abs(signedArea(a.outer)));

  for (const polygon of orderedPolygons) {
    const outer = alignLongitudes(polygon.outer, polygon.outer);
    const southPolarCap = isSouthPolarCap(outer);
    const coastline = southPolarCap
      ? prepareRingForTriangulation(
        outer.filter(({ latitude }) => latitude > -89.9),
        projectSouthPolar,
        projectSouthPolar,
      )
      : prepareRingForTriangulation(outer);
    const mercatorCoastline = southPolarCap
      ? prepareRingForTriangulation(outer, projectMercatorCoordinates, projectMercatorCoordinates)
      : coastline;
    const globeDivisions = globeTessellationDivisions(coastline);
    const outerTriangles = southPolarCap
      ? triangulatePreparedRing(coastline, projectSouthPolar)
      : triangulatePreparedRing(coastline);
    const globeLandStart = globeSurface.length / 2;
    appendGlobeTriangles(
      outerTriangles,
      globeSurface,
      southPolarCap ? projectSouthPolar : projectIdentity,
      southPolarCap ? unprojectSouthPolar : projectIdentity,
      globeDivisions,
    );
    appendFillCommand(globeFillCommands, globeLandStart, globeSurface.length / 2, false);

    const mercatorLandStart = mercatorSurface.length / 2;
    // Mercator needs its own triangulation so internal edges follow the projected ring topology.
    const mercatorTriangles = triangulatePreparedRing(mercatorCoastline, projectMercatorCoordinates);
    appendMercatorTriangles(mercatorTriangles, mercatorSurface);
    appendFillCommand(mercatorFillCommands, mercatorLandStart, mercatorSurface.length / 2, false);
    appendCountryBorder(
      coastline,
      countryBorderLines,
      countryBorderGeoLines,
      southPolarCap ? projectSouthPolar : projectIdentity,
      southPolarCap ? unprojectSouthPolar : projectIdentity,
      southPolarCap,
      globeDivisions,
    );

    for (const sourceHole of polygon.holes) {
      const hole = alignLongitudes(sourceHole, outer);
      const triangulationRing = prepareRingForTriangulation(hole);
      const holeGlobeDivisions = globeTessellationDivisions(triangulationRing);
      const holeTriangles = triangulatePreparedRing(triangulationRing);
      const mercatorHoleTriangles = triangulatePreparedRing(
        triangulationRing,
        projectMercatorCoordinates,
      );
      const globeWaterStart = globeSurface.length / 2;
      appendGlobeTriangles(
        holeTriangles,
        globeSurface,
        projectIdentity,
        projectIdentity,
        holeGlobeDivisions,
      );
      appendFillCommand(globeFillCommands, globeWaterStart, globeSurface.length / 2, true);

      const mercatorWaterStart = mercatorSurface.length / 2;
      appendMercatorTriangles(mercatorHoleTriangles, mercatorSurface);
      appendFillCommand(mercatorFillCommands, mercatorWaterStart, mercatorSurface.length / 2, true);
      appendCountryBorder(
        triangulationRing,
        countryBorderLines,
        countryBorderGeoLines,
        projectIdentity,
        projectIdentity,
        false,
        holeGlobeDivisions,
      );
    }
  }

  return {
    globeSurface: packSpherePositions(globeSurface),
    globeFillCommands,
    mercatorSurface: new Float32Array(mercatorSurface),
    mercatorFillCommands,
    countryBorderLines: new Float32Array(countryBorderLines),
    countryBorderGeoLines: packSpherePositions(countryBorderGeoLines),
  };
}

function appendFillCommand(
  commands: FillDrawCommand[],
  firstVertex: number,
  endVertex: number,
  water: boolean,
): void {
  const vertexCount = endVertex - firstVertex;
  if (vertexCount === 0) return;

  const previous = commands[commands.length - 1];
  if (previous && previous.water === water && previous.firstVertex + previous.vertexCount === firstVertex) {
    previous.vertexCount += vertexCount;
    return;
  }

  commands.push({ firstVertex, vertexCount, water });
}

function appendGlobeTriangles(
  triangles: number[],
  output: number[],
  project: GeoProjector = projectIdentity,
  unproject: GeoProjector = projectIdentity,
  divisions = GLOBE_TESSELLATION_DIVISIONS,
): void {
  for (let triangleOffset = 0; triangleOffset < triangles.length; triangleOffset += 6) {
    const a = project({ longitude: triangles[triangleOffset], latitude: triangles[triangleOffset + 1] });
    const b = project({ longitude: triangles[triangleOffset + 2], latitude: triangles[triangleOffset + 3] });
    const c = project({ longitude: triangles[triangleOffset + 4], latitude: triangles[triangleOffset + 5] });
    const grid: GeoPoint[][] = [];

    for (let alongB = 0; alongB <= divisions; alongB += 1) {
      const row: GeoPoint[] = [];
      for (let alongC = 0; alongB + alongC <= divisions; alongC += 1) {
        const alongA = divisions - alongB - alongC;
        row.push(unproject({
          longitude: (a.longitude * alongA + b.longitude * alongB + c.longitude * alongC) / divisions,
          latitude: (a.latitude * alongA + b.latitude * alongB + c.latitude * alongC) / divisions,
        }));
      }
      grid.push(row);
    }

    for (let alongB = 0; alongB < divisions; alongB += 1) {
      for (let alongC = 0; alongB + alongC < divisions; alongC += 1) {
        appendTriangle(
          output,
          grid[alongB][alongC],
          grid[alongB + 1][alongC],
          grid[alongB][alongC + 1],
        );

        if (alongB + alongC + 2 <= divisions) {
          appendTriangle(
            output,
            grid[alongB + 1][alongC],
            grid[alongB + 1][alongC + 1],
            grid[alongB][alongC + 1],
          );
        }
      }
    }
  }
}

function appendTriangle(output: number[], a: GeoPoint, b: GeoPoint, c: GeoPoint): void {
  appendPoint(output, a);
  appendPoint(output, b);
  appendPoint(output, c);
}

function appendCountryBorder(
  ring: GeoPoint[],
  mercatorLines: number[],
  geoLines: number[],
  project: GeoProjector = projectIdentity,
  unproject: GeoProjector = projectIdentity,
  subdivideMercatorPath = false,
  globeDivisions = GLOBE_TESSELLATION_DIVISIONS,
): void {
  if (ring.length < 2) return;

  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const sourceB = ring[(index + 1) % ring.length];
    let longitudeB = sourceB.longitude;
    while (longitudeB - a.longitude > 180) longitudeB -= 360;
    while (longitudeB - a.longitude < -180) longitudeB += 360;

    const ax = a.longitude * Math.PI / 180;
    const ay = mercatorY(a.latitude);
    const bx = longitudeB * Math.PI / 180;
    const by = mercatorY(sourceB.latitude);
    const dx = bx - ax;
    const dy = by - ay;
    const length = Math.hypot(dx, dy);
    if (length < EAR_EPSILON) continue;

    const globeStart = project(a);
    const globeEnd = project({ longitude: longitudeB, latitude: sourceB.latitude });
    if (!subdivideMercatorPath) mercatorLines.push(ax, ay, bx, by);

    for (let step = 0; step < globeDivisions; step += 1) {
      const start = step / globeDivisions;
      const end = (step + 1) / globeDivisions;
      const geoStart = unproject(interpolatePoint(globeStart, globeEnd, start));
      const geoEnd = unproject(interpolatePoint(globeStart, globeEnd, end));
      geoLines.push(
        geoStart.longitude,
        geoStart.latitude,
        geoEnd.longitude,
        geoEnd.latitude,
      );

      if (subdivideMercatorPath) appendWrappedMercatorLine(mercatorLines, geoStart, geoEnd);
    }
  }
}

function appendWrappedMercatorLine(output: number[], start: GeoPoint, end: GeoPoint): void {
  let endLongitude = end.longitude;
  while (endLongitude - start.longitude > 180) endLongitude -= 360;
  while (endLongitude - start.longitude < -180) endLongitude += 360;
  output.push(
    start.longitude * Math.PI / 180,
    mercatorY(start.latitude),
    endLongitude * Math.PI / 180,
    mercatorY(end.latitude),
  );
}

function interpolatePoint(a: GeoPoint, b: GeoPoint, fraction: number): GeoPoint {
  return {
    longitude: a.longitude + (b.longitude - a.longitude) * fraction,
    latitude: a.latitude + (b.latitude - a.latitude) * fraction,
  };
}

function isSouthPolarCap(ring: GeoPoint[]): boolean {
  if (ring.length < 4) return false;
  const latitudes = ring.map(({ latitude }) => latitude);
  const longitudes = ring.map(({ longitude }) => longitude);
  return Math.min(...latitudes) < -89.9
    && Math.max(...latitudes) < -60
    && Math.max(...longitudes) - Math.min(...longitudes) > 300;
}

function globeTessellationDivisions(ring: GeoPoint[]): number {
  if (ring.length < 3) return 1;

  let minLongitude = Number.POSITIVE_INFINITY;
  let maxLongitude = Number.NEGATIVE_INFINITY;
  let minLatitude = Number.POSITIVE_INFINITY;
  let maxLatitude = Number.NEGATIVE_INFINITY;

  for (const point of ring) {
    minLongitude = Math.min(minLongitude, point.longitude);
    maxLongitude = Math.max(maxLongitude, point.longitude);
    minLatitude = Math.min(minLatitude, point.latitude);
    maxLatitude = Math.max(maxLatitude, point.latitude);
  }

  const centerLatitude = (minLatitude + maxLatitude) * 0.5 * Math.PI / 180;
  const longitudeExtent = (maxLongitude - minLongitude) * Math.PI / 180 * Math.abs(Math.cos(centerLatitude));
  const latitudeExtent = (maxLatitude - minLatitude) * Math.PI / 180;
  return Math.hypot(longitudeExtent, latitudeExtent) > GLOBE_TESSELLATION_THRESHOLD_RADIANS
    ? GLOBE_TESSELLATION_DIVISIONS
    : 1;
}

export function mercatorY(latitude: number): number {
  const clippedLatitude = Math.max(
    -MERCATOR_MAX_LATITUDE,
    Math.min(MERCATOR_MAX_LATITUDE, latitude),
  );
  const radians = (clippedLatitude * Math.PI) / 180;
  return Math.log(Math.tan(Math.PI / 4 + radians / 2));
}

export function latitudeFromMercatorY(y: number): number {
  return (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * (180 / Math.PI);
}

export function wrapLongitude(longitude: number): number {
  return ((longitude + 180) % 360 + 360) % 360 - 180;
}

function appendMercatorTriangles(
  triangles: number[],
  output: number[],
  unwrapTriangle = false,
): void {
  // Clip in projected space so antimeridian and polar cuts match the rendered Mercator edges.
  for (let i = 0; i < triangles.length; i += 6) {
    const geographicTriangle: GeoPoint[] = [
      { longitude: triangles[i], latitude: triangles[i + 1] },
      { longitude: triangles[i + 2], latitude: triangles[i + 3] },
      { longitude: triangles[i + 4], latitude: triangles[i + 5] },
    ];
    if (unwrapTriangle) unwrapTriangleLongitudes(geographicTriangle);
    const triangle = geographicTriangle.map(({ longitude, latitude }) => ({
      longitude,
      latitude: mercatorY(latitude),
    }));
    const minLongitude = Math.min(...triangle.map(({ longitude }) => longitude));
    const maxLongitude = Math.max(...triangle.map(({ longitude }) => longitude));
    const firstStrip = Math.floor((minLongitude + 180) / 360);
    const lastStrip = Math.floor((maxLongitude + 180) / 360);

    for (let strip = firstStrip; strip <= lastStrip; strip += 1) {
      const west = -180 + strip * 360;
      const east = 180 + strip * 360;
      let clipped = clipAgainstLongitude(triangle, west, true);
      clipped = clipAgainstLongitude(clipped, east, false);
      clipped = clipAgainstMercatorY(clipped, -Math.PI, true);
      clipped = clipAgainstMercatorY(clipped, Math.PI, false);
      if (clipped.length < 3) continue;

      const offset = strip * 360;
      const anchor = {
        longitude: (clipped[0].longitude - offset) * Math.PI / 180,
        latitude: clipped[0].latitude,
      };
      for (let point = 1; point < clipped.length - 1; point += 1) {
        appendPoint(output, anchor);
        appendPoint(output, {
          longitude: (clipped[point].longitude - offset) * Math.PI / 180,
          latitude: clipped[point].latitude,
        });
        appendPoint(output, {
          longitude: (clipped[point + 1].longitude - offset) * Math.PI / 180,
          latitude: clipped[point + 1].latitude,
        });
      }
    }
  }
}

function unwrapTriangleLongitudes(triangle: GeoPoint[]): void {
  const original = triangle.map(({ longitude }) => longitude);
  let best = original;
  let bestSpan = Number.POSITIVE_INFINITY;

  for (const shiftB of [-360, 0, 360]) {
    for (const shiftC of [-360, 0, 360]) {
      const candidate = [original[0], original[1] + shiftB, original[2] + shiftC];
      const span = Math.max(...candidate) - Math.min(...candidate);
      if (span < bestSpan) {
        best = candidate;
        bestSpan = span;
      }
    }
  }

  triangle[1].longitude = best[1];
  triangle[2].longitude = best[2];
}

function clipAgainstLongitude(points: GeoPoint[], boundary: number, keepGreater: boolean): GeoPoint[] {
  return clipPolygon(points, (point) => keepGreater
    ? point.longitude >= boundary - EAR_EPSILON
    : point.longitude <= boundary + EAR_EPSILON,
    (a, b) => {
      const fraction = (boundary - a.longitude) / (b.longitude - a.longitude);
      return { longitude: boundary, latitude: a.latitude + (b.latitude - a.latitude) * fraction };
    });
}

function clipAgainstMercatorY(points: GeoPoint[], boundary: number, keepGreater: boolean): GeoPoint[] {
  return clipPolygon(points, (point) => keepGreater
    ? point.latitude >= boundary - EAR_EPSILON
    : point.latitude <= boundary + EAR_EPSILON,
    (a, b) => {
      const fraction = (boundary - a.latitude) / (b.latitude - a.latitude);
      return { longitude: a.longitude + (b.longitude - a.longitude) * fraction, latitude: boundary };
    });
}

function clipPolygon(
  points: GeoPoint[],
  isInside: (point: GeoPoint) => boolean,
  intersection: (a: GeoPoint, b: GeoPoint) => GeoPoint,
): GeoPoint[] {
  if (points.length === 0) return [];

  const result: GeoPoint[] = [];
  let previous = points[points.length - 1];
  let previousInside = isInside(previous);
  for (const current of points) {
    const currentInside = isInside(current);
    if (currentInside !== previousInside) {
      result.push(intersection(previous, current));
    }
    if (currentInside) result.push(current);
    previous = current;
    previousInside = currentInside;
  }
  return result;
}

function prepareRingForTriangulation(
  sourceRing: GeoPoint[],
  topologyProjection: GeoProjector = projectIdentity,
  simplificationProjection: GeoProjector = projectMercatorCoordinates,
): GeoPoint[] {
  const simplified = simplifyRing(sourceRing, simplificationProjection);
  return removeCollinearPoints(
    normalizeWinding(simplified, true, topologyProjection),
    topologyProjection,
  );
}

function triangulatePreparedRing(
  ring: GeoPoint[],
  projection: GeoProjector = projectIdentity,
): number[] {
  if (ring.length < 3) return [];

  const projectedRing = ring.map(projection);
  const vertices = ring.map((_, index) => index);
  const triangles: number[] = [];
  let stalledPasses = 0;

  while (vertices.length > 3) {
    let foundEar = false;
    for (let i = 0; i < vertices.length; i += 1) {
      const previousIndex = vertices[(i + vertices.length - 1) % vertices.length];
      const currentIndex = vertices[i];
      const nextIndex = vertices[(i + 1) % vertices.length];
      const a = projectedRing[previousIndex];
      const b = projectedRing[currentIndex];
      const c = projectedRing[nextIndex];

      if (cross(a, b, c) <= EAR_EPSILON) continue;
      if (vertices.some((pointIndex) => {
        if (pointIndex === previousIndex || pointIndex === currentIndex || pointIndex === nextIndex) return false;
        const point = projectedRing[pointIndex];
        if (samePoint(point, a) || samePoint(point, b) || samePoint(point, c)) return false;
        return pointInTriangle(point, a, b, c);
      })) continue;

      appendPoint(triangles, ring[previousIndex]);
      appendPoint(triangles, ring[currentIndex]);
      appendPoint(triangles, ring[nextIndex]);
      vertices.splice(i, 1);
      foundEar = true;
      break;
    }

    if (foundEar) {
      stalledPasses = 0;
    } else if (stalledPasses++ < 2) {
      const index = findLeastCurvedVertex(vertices, projectedRing);
      if (index < 0) break;
      vertices.splice(index, 1);
    } else {
      throw new Error('Could not triangulate a land polygon ring.');
    }
  }

  if (vertices.length === 3) {
    appendPoint(triangles, ring[vertices[0]]);
    appendPoint(triangles, ring[vertices[1]]);
    appendPoint(triangles, ring[vertices[2]]);
  }

  return triangles;
}

/** Keep map detail at subpixel scale while bounding triangulation cost for 10m data. */
function simplifyRing(
  source: GeoPoint[],
  projection: GeoProjector = projectMercatorCoordinates,
): GeoPoint[] {
  if (source.length < 4) return [...source];

  const points = [...source, source[0]];
  const projected = new Float64Array(points.length * 2);
  points.forEach((point, index) => {
    const projectedPoint = projection(point);
    projected[index * 2] = projectedPoint.longitude;
    projected[index * 2 + 1] = projectedPoint.latitude;
  });
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const stack = new Int32Array(points.length * 2);
  let stackLength = 0;
  stack[stackLength++] = 0;
  stack[stackLength++] = points.length - 1;
  const toleranceSquared = MESH_SIMPLIFICATION_TOLERANCE ** 2;

  while (stackLength > 0) {
    const end = stack[--stackLength];
    const start = stack[--stackLength];
    const ax = projected[start * 2];
    const ay = projected[start * 2 + 1];
    const bx = projected[end * 2];
    const by = projected[end * 2 + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    let greatestDistance = toleranceSquared;
    let greatestIndex = -1;

    for (let index = start + 1; index < end; index += 1) {
      const px = projected[index * 2] - ax;
      const py = projected[index * 2 + 1] - ay;
      const fraction = lengthSquared === 0
        ? 0
        : Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSquared));
      const offsetX = px - dx * fraction;
      const offsetY = py - dy * fraction;
      const distance = offsetX * offsetX + offsetY * offsetY;
      if (distance > greatestDistance) {
        greatestDistance = distance;
        greatestIndex = index;
      }
    }

    if (greatestIndex >= 0) {
      keep[greatestIndex] = 1;
      stack[stackLength++] = start;
      stack[stackLength++] = greatestIndex;
      stack[stackLength++] = greatestIndex;
      stack[stackLength++] = end;
    }
  }

  const simplified = points.filter((_, index) => keep[index]);
  simplified.pop();
  return simplified.length >= 3 ? simplified : [...source];
}

function findLeastCurvedVertex(vertices: number[], ring: GeoPoint[]): number {
  let bestIndex = -1;
  let bestCross = Number.POSITIVE_INFINITY;
  for (let i = 0; i < vertices.length; i += 1) {
    const a = ring[vertices[(i + vertices.length - 1) % vertices.length]];
    const b = ring[vertices[i]];
    const c = ring[vertices[(i + 1) % vertices.length]];
    const value = Math.abs(cross(a, b, c));
    if (value < bestCross) {
      bestCross = value;
      bestIndex = i;
    }
  }
  return bestIndex;
}

function normalizeWinding(
  ring: GeoPoint[],
  counterClockwise: boolean,
  projection: GeoProjector = projectIdentity,
): GeoPoint[] {
  const isCounterClockwise = signedArea(ring.map(projection)) > 0;
  return isCounterClockwise === counterClockwise ? [...ring] : [...ring].reverse();
}

function removeCollinearPoints(
  source: GeoPoint[],
  projection: GeoProjector = projectIdentity,
): GeoPoint[] {
  const points = source.filter((point, index) => !samePoint(point, source[(index + source.length - 1) % source.length]));
  let changed = true;
  while (changed && points.length > 3) {
    changed = false;
    for (let i = 0; i < points.length; i += 1) {
      const previous = projection(points[(i + points.length - 1) % points.length]);
      const current = projection(points[i]);
      const next = projection(points[(i + 1) % points.length]);
      if (Math.abs(cross(previous, current, next)) <= EAR_EPSILON) {
        points.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return points;
}

function unwrapRing(source: GeoPoint[]): GeoPoint[] {
  const points = source.filter((point, index) => !samePoint(point, source[(index + 1) % source.length]));
  if (points.length < 2) return points;

  const unwrapped = [{ ...points[0] }];
  for (let i = 1; i < points.length; i += 1) {
    let longitude = points[i].longitude;
    const previousLongitude = unwrapped[i - 1].longitude;
    while (longitude - previousLongitude > 180) longitude -= 360;
    while (longitude - previousLongitude < -180) longitude += 360;
    unwrapped.push({ longitude, latitude: points[i].latitude });
  }
  return unwrapped;
}

function alignLongitudes(ring: GeoPoint[], reference: GeoPoint[]): GeoPoint[] {
  if (ring.length === 0 || reference.length === 0) return [...ring];
  const ringCenter = ring.reduce((sum, point) => sum + point.longitude, 0) / ring.length;
  const referenceCenter = reference.reduce((sum, point) => sum + point.longitude, 0) / reference.length;
  const offset = Math.round((referenceCenter - ringCenter) / 360) * 360;
  return ring.map((point) => ({ longitude: point.longitude + offset, latitude: point.latitude }));
}

function signedArea(ring: GeoPoint[]): number {
  let area = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const current = ring[i];
    const next = ring[(i + 1) % ring.length];
    area += current.longitude * next.latitude - next.longitude * current.latitude;
  }
  return area / 2;
}

function pointInRing(point: GeoPoint, ring: GeoPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i];
    const b = ring[j];
    const intersects = (a.latitude > point.latitude) !== (b.latitude > point.latitude)
      && point.longitude < ((b.longitude - a.longitude) * (point.latitude - a.latitude))
        / (b.latitude - a.latitude) + a.longitude;
    if (intersects) inside = !inside;
  }
  return inside;
}

function pointInTriangle(point: GeoPoint, a: GeoPoint, b: GeoPoint, c: GeoPoint): boolean {
  const ab = cross(a, b, point);
  const bc = cross(b, c, point);
  const ca = cross(c, a, point);
  return ab >= -EAR_EPSILON && bc >= -EAR_EPSILON && ca >= -EAR_EPSILON;
}

function cross(a: GeoPoint, b: GeoPoint, c: GeoPoint): number {
  return (b.longitude - a.longitude) * (c.latitude - a.latitude)
    - (b.latitude - a.latitude) * (c.longitude - a.longitude);
}

function samePoint(a: GeoPoint, b: GeoPoint): boolean {
  return Math.abs(a.longitude - b.longitude) < EAR_EPSILON
    && Math.abs(a.latitude - b.latitude) < EAR_EPSILON;
}

function appendPoint(output: number[], point: GeoPoint): void {
  output.push(point.longitude, point.latitude);
}

/** Pack unit-sphere positions into normalized signed 16-bit vertex attributes. */
function packSpherePositions(geographicCoordinates: number[]): Int16Array {
  const packed = new Int16Array((geographicCoordinates.length / 2) * 3);
  let outputIndex = 0;

  for (let inputIndex = 0; inputIndex < geographicCoordinates.length; inputIndex += 2) {
    const longitude = geographicCoordinates[inputIndex] * Math.PI / 180;
    const latitude = geographicCoordinates[inputIndex + 1] * Math.PI / 180;
    const cosLatitude = Math.cos(latitude);
    packed[outputIndex] = Math.round(cosLatitude * Math.sin(longitude) * 32767);
    packed[outputIndex + 1] = Math.round(Math.sin(latitude) * 32767);
    packed[outputIndex + 2] = Math.round(cosLatitude * Math.cos(longitude) * 32767);
    outputIndex += 3;
  }

  return packed;
}
