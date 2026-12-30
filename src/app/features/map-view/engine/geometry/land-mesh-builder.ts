import type { GeoPoint, LandMeshes, LandPolygon } from "./map-geometry.model";
import {
    alignLongitudes,
    cross,
    GEOMETRY_EPSILON,
    normalizeWinding,
    pointInTriangle,
    removeCollinearPoints,
    samePoint,
    signedArea
} from "./polygon-topology";
import { mercatorY } from "./projection";

const MESH_SIMPLIFICATION_TOLERANCE = 0.0001;
// Limit horizon gaps to about 0.035% of the globe radius.
const GLOBE_MAX_EDGE_COSINE = Math.cos((13 * Math.PI) / 180);

/**
 * Defines the geo projector type.
 */
type GeoProjector = (point: GeoPoint) => GeoPoint;

/**
 * Projects identity.
 */
function projectIdentity(point: GeoPoint): GeoPoint {
    return point;
}

/**
 * Projects mercator coordinates.
 */
function projectMercatorCoordinates(point: GeoPoint): GeoPoint {
    return {
        longitude: (point.longitude * Math.PI) / 180,
        latitude: mercatorY(point.latitude)
    };
}

/**
 * Projects south polar.
 */
function projectSouthPolar(point: GeoPoint): GeoPoint {
    const longitude = (point.longitude * Math.PI) / 180;
    const radius = Math.tan(((90 + point.latitude) * Math.PI) / 360);
    return {
        longitude: radius * Math.sin(longitude),
        latitude: -radius * Math.cos(longitude)
    };
}

/**
 * Converts a point from the south polar projection to geographic coordinates.
 */
function unprojectSouthPolar(point: GeoPoint): GeoPoint {
    const radius = Math.hypot(point.longitude, point.latitude);
    if (radius < GEOMETRY_EPSILON) return { longitude: 0, latitude: -90 };
    return {
        longitude: (Math.atan2(point.longitude, -point.latitude) * 180) / Math.PI,
        latitude: -90 + (2 * Math.atan(radius) * 180) / Math.PI
    };
}

/**
 * Uses a tangent-plane projection to triangulate spherical polygons without
 * introducing long, curved diagonals through narrow coastal features.
 */
function globeProjection(ring: GeoPoint[]): { project: GeoProjector; unproject: GeoProjector } {
    if (ring.length === 0) return { project: projectIdentity, unproject: projectIdentity };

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
    const centerLongitude = ((minLongitude + maxLongitude) * Math.PI) / 360;
    const centerLatitude = ((minLatitude + maxLatitude) * Math.PI) / 360;
    const sinCenter = Math.sin(centerLatitude);
    const cosCenter = Math.cos(centerLatitude);
    const radians = Math.PI / 180;
    const depth = (point: GeoPoint): number => {
        const latitude = point.latitude * radians;
        const longitude = point.longitude * radians - centerLongitude;
        return (
            sinCenter * Math.sin(latitude) + cosCenter * Math.cos(latitude) * Math.cos(longitude)
        );
    };

    // A tangent plane cannot represent points on or beyond its horizon.
    for (const point of ring) {
        if (depth(point) <= 0.1) {
            return { project: projectIdentity, unproject: projectIdentity };
        }
    }

    return {
        project: (point) => {
            const latitude = point.latitude * radians;
            const longitude = point.longitude * radians - centerLongitude;
            const scale = 1 / (depth(point) * radians);
            return {
                longitude: Math.cos(latitude) * Math.sin(longitude) * scale,
                latitude:
                    (cosCenter * Math.sin(latitude) -
                        sinCenter * Math.cos(latitude) * Math.cos(longitude)) *
                    scale
            };
        },
        unproject: (point) => {
            const x = point.longitude * radians;
            const y = point.latitude * radians;
            const radius = Math.hypot(x, y);
            if (radius < GEOMETRY_EPSILON) {
                return { longitude: centerLongitude / radians, latitude: centerLatitude / radians };
            }
            const angle = Math.atan(radius);
            const sinAngle = Math.sin(angle);
            const cosAngle = Math.cos(angle);
            return {
                longitude:
                    (centerLongitude +
                        Math.atan2(
                            x * sinAngle,
                            radius * cosCenter * cosAngle - y * sinCenter * sinAngle
                        )) /
                    radians,
                latitude:
                    Math.asin(
                        Math.max(
                            -1,
                            Math.min(1, cosAngle * sinCenter + (y * sinAngle * cosCenter) / radius)
                        )
                    ) / radians
            };
        }
    };
}

/**
 * Build separate fill meshes for the Mercator map and globe mask.
 */
export function buildLandMeshes(polygons: LandPolygon[]): LandMeshes {
    const globeSurface: number[] = [];
    const mercatorSurface: number[] = [];
    const countryBorderLines: number[] = [];
    const countryBorderGeoLines: number[] = [];

    // Preserve large-to-small fill order while calculating each ring's area only once.
    const orderedPolygons = polygons
        .map((polygon) => ({ polygon, area: Math.abs(signedArea(polygon.outer)) }))
        .sort((a, b) => b.area - a.area);

    for (const { polygon } of orderedPolygons) {
        // The parser already unwraps each outer ring, so aligning it to itself only copied it.
        const outer = polygon.outer;
        const southPolarCap = isSouthPolarCap(outer);
        const coastline = southPolarCap
            ? prepareRingForTriangulation(
                  outer.filter(({ latitude }) => latitude > -89.9),
                  projectSouthPolar,
                  projectSouthPolar
              )
            : prepareRingForTriangulation(outer);
        const mercatorCoastline = southPolarCap
            ? prepareRingForTriangulation(
                  outer,
                  projectMercatorCoordinates,
                  projectMercatorCoordinates
              )
            : coastline;
        const globeCoordinates = southPolarCap
            ? { project: projectSouthPolar, unproject: unprojectSouthPolar }
            : globeProjection(coastline);
        const outerTriangles = triangulatePreparedRing(coastline, globeCoordinates.project);
        appendGlobeTriangles(
            outerTriangles,
            globeSurface,
            globeCoordinates.project,
            globeCoordinates.unproject
        );

        // Mercator needs its own triangulation so internal edges follow the projected ring topology.
        const mercatorTriangles = triangulatePreparedRing(
            mercatorCoastline,
            projectMercatorCoordinates
        );
        appendMercatorTriangles(mercatorTriangles, mercatorSurface);
        appendCountryBorder(
            coastline,
            countryBorderLines,
            countryBorderGeoLines,
            globeCoordinates.project,
            globeCoordinates.unproject,
            southPolarCap
        );

        for (const sourceHole of polygon.holes) {
            const hole = alignLongitudes(sourceHole, outer);
            const triangulationRing = prepareRingForTriangulation(hole);
            const holeCoordinates = globeProjection(triangulationRing);
            appendCountryBorder(
                triangulationRing,
                countryBorderLines,
                countryBorderGeoLines,
                holeCoordinates.project,
                holeCoordinates.unproject,
                false
            );
        }
    }

    return {
        globeSurface: packSpherePositions(globeSurface),
        mercatorSurface: new Float32Array(mercatorSurface),
        countryBorderLines: new Float32Array(countryBorderLines),
        countryBorderGeoLines: packSpherePositions(countryBorderGeoLines)
    };
}

/**
 * Adds globe triangles to the geometry output.
 */
function appendGlobeTriangles(
    triangles: number[],
    output: number[],
    project: GeoProjector = projectIdentity,
    unproject: GeoProjector = projectIdentity
): void {
    for (let triangleOffset = 0; triangleOffset < triangles.length; triangleOffset += 6) {
        const a = project({
            longitude: triangles[triangleOffset],
            latitude: triangles[triangleOffset + 1]
        });
        const b = project({
            longitude: triangles[triangleOffset + 2],
            latitude: triangles[triangleOffset + 3]
        });
        const c = project({
            longitude: triangles[triangleOffset + 4],
            latitude: triangles[triangleOffset + 5]
        });
        // Globe tessellation is currently one subdivision. Keep the same project/unproject
        // round-trip while avoiding a grid and three temporary rows for every source triangle.
        appendTriangle(output, unproject(a), unproject(b), unproject(c));
    }
}

/** A geographic point and its unit-sphere position. */
type GlobeVertex = { point: GeoPoint; x: number; y: number; z: number };

function globeVertex(point: GeoPoint): GlobeVertex {
    const longitude = (point.longitude * Math.PI) / 180;
    const latitude = (point.latitude * Math.PI) / 180;
    const cosLatitude = Math.cos(latitude);
    return {
        point,
        x: cosLatitude * Math.sin(longitude),
        y: Math.sin(latitude),
        z: cosLatitude * Math.cos(longitude)
    };
}

function globeEdgeCosine(a: GlobeVertex, b: GlobeVertex): number {
    return a.x * b.x + a.y * b.y + a.z * b.z;
}

/** Bisect long edges on the sphere so land and border chords meet near the horizon. */
function appendGlobePrimitive(
    output: number[],
    a: GlobeVertex,
    b: GlobeVertex,
    c?: GlobeVertex
): void {
    const ab = globeEdgeCosine(a, b);
    const bc = c ? globeEdgeCosine(b, c) : 1;
    const ca = c ? globeEdgeCosine(c, a) : 1;
    const longest = Math.min(ab, bc, ca);
    if (longest >= GLOBE_MAX_EDGE_COSINE) {
        appendPoint(output, a.point);
        appendPoint(output, b.point);
        if (c) appendPoint(output, c.point);
        return;
    }
    if (c && longest === bc) [a, b, c] = [b, c, a];
    else if (c && longest === ca) [a, b, c] = [c, a, b];
    const x = a.x + b.x;
    const y = a.y + b.y;
    const z = a.z + b.z;
    const length = Math.hypot(x, y, z);
    if (length < 1e-12) throw new Error("Cannot subdivide an antipodal globe edge.");
    const middle: GlobeVertex = {
        point: {
            longitude: (Math.atan2(x, z) * 180) / Math.PI,
            latitude: (Math.asin(Math.max(-1, Math.min(1, y / length))) * 180) / Math.PI
        },
        x: x / length,
        y: y / length,
        z: z / length
    };
    appendGlobePrimitive(output, a, middle, c);
    appendGlobePrimitive(output, middle, b, c);
}

function appendTriangle(output: number[], a: GeoPoint, b: GeoPoint, c: GeoPoint): void {
    appendGlobePrimitive(output, globeVertex(a), globeVertex(b), globeVertex(c));
}

/**
 * Adds a country border to the geometry output.
 */
function appendCountryBorder(
    ring: GeoPoint[],
    mercatorLines: number[],
    geoLines: number[],
    project: GeoProjector = projectIdentity,
    unproject: GeoProjector = projectIdentity,
    subdivideMercatorPath = false
): void {
    if (ring.length < 2) return;

    for (let index = 0; index < ring.length; index += 1) {
        const a = ring[index];
        const sourceB = ring[(index + 1) % ring.length];
        let longitudeB = sourceB.longitude;
        while (longitudeB - a.longitude > 180) longitudeB -= 360;
        while (longitudeB - a.longitude < -180) longitudeB += 360;

        const ax = (a.longitude * Math.PI) / 180;
        const ay = mercatorY(a.latitude);
        const bx = (longitudeB * Math.PI) / 180;
        const by = mercatorY(sourceB.latitude);
        const dx = bx - ax;
        const dy = by - ay;
        const length = Math.hypot(dx, dy);
        if (length < GEOMETRY_EPSILON) continue;

        const globeStart = project(a);
        const globeEnd = project({ longitude: longitudeB, latitude: sourceB.latitude });
        if (!subdivideMercatorPath) mercatorLines.push(ax, ay, bx, by);

        const geoStart = unproject(interpolatePoint(globeStart, globeEnd, 0));
        const geoEnd = unproject(interpolatePoint(globeStart, globeEnd, 1));
        appendGlobePrimitive(geoLines, globeVertex(geoStart), globeVertex(geoEnd));

        if (subdivideMercatorPath) appendWrappedMercatorLine(mercatorLines, geoStart, geoEnd);
    }
}

/**
 * Adds a wrapped Mercator line to the geometry output.
 */
function appendWrappedMercatorLine(output: number[], start: GeoPoint, end: GeoPoint): void {
    let endLongitude = end.longitude;
    while (endLongitude - start.longitude > 180) endLongitude -= 360;
    while (endLongitude - start.longitude < -180) endLongitude += 360;
    output.push(
        (start.longitude * Math.PI) / 180,
        mercatorY(start.latitude),
        (endLongitude * Math.PI) / 180,
        mercatorY(end.latitude)
    );
}

/**
 * Interpolates point.
 */
function interpolatePoint(a: GeoPoint, b: GeoPoint, fraction: number): GeoPoint {
    return {
        longitude: a.longitude + (b.longitude - a.longitude) * fraction,
        latitude: a.latitude + (b.latitude - a.latitude) * fraction
    };
}

/**
 * Checks whether a polygon ring encloses the south pole.
 */
function isSouthPolarCap(ring: GeoPoint[]): boolean {
    if (ring.length < 4) return false;
    let minLatitude = Number.POSITIVE_INFINITY;
    let maxLatitude = Number.NEGATIVE_INFINITY;
    let minLongitude = Number.POSITIVE_INFINITY;
    let maxLongitude = Number.NEGATIVE_INFINITY;
    for (const point of ring) {
        minLatitude = Math.min(minLatitude, point.latitude);
        maxLatitude = Math.max(maxLatitude, point.latitude);
        minLongitude = Math.min(minLongitude, point.longitude);
        maxLongitude = Math.max(maxLongitude, point.longitude);
    }
    return minLatitude < -89.9 && maxLatitude < -60 && maxLongitude - minLongitude > 300;
}

/**
 * Adds Mercator triangles to the geometry output.
 */
function appendMercatorTriangles(triangles: number[], output: number[]): void {
    // Clip in projected space so antimeridian and polar cuts match the rendered Mercator edges.
    for (let i = 0; i < triangles.length; i += 6) {
        const longitudeA = triangles[i];
        const longitudeB = triangles[i + 2];
        const longitudeC = triangles[i + 4];
        const triangle: GeoPoint[] = [
            { longitude: longitudeA, latitude: mercatorY(triangles[i + 1]) },
            { longitude: longitudeB, latitude: mercatorY(triangles[i + 3]) },
            { longitude: longitudeC, latitude: mercatorY(triangles[i + 5]) }
        ];
        const minLongitude = Math.min(longitudeA, longitudeB, longitudeC);
        const maxLongitude = Math.max(longitudeA, longitudeB, longitudeC);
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
                longitude: ((clipped[0].longitude - offset) * Math.PI) / 180,
                latitude: clipped[0].latitude
            };
            for (let point = 1; point < clipped.length - 1; point += 1) {
                appendPoint(output, anchor);
                appendPoint(output, {
                    longitude: ((clipped[point].longitude - offset) * Math.PI) / 180,
                    latitude: clipped[point].latitude
                });
                appendPoint(output, {
                    longitude: ((clipped[point + 1].longitude - offset) * Math.PI) / 180,
                    latitude: clipped[point + 1].latitude
                });
            }
        }
    }
}

/**
 * Clips a polygon against a longitude boundary.
 */
function clipAgainstLongitude(
    points: GeoPoint[],
    boundary: number,
    keepGreater: boolean
): GeoPoint[] {
    return clipPolygon(
        points,
        (point) =>
            keepGreater
                ? point.longitude >= boundary - GEOMETRY_EPSILON
                : point.longitude <= boundary + GEOMETRY_EPSILON,
        (a, b) => {
            const fraction = (boundary - a.longitude) / (b.longitude - a.longitude);
            return {
                longitude: boundary,
                latitude: a.latitude + (b.latitude - a.latitude) * fraction
            };
        }
    );
}

/**
 * Clips a polygon against a Mercator y boundary.
 */
function clipAgainstMercatorY(
    points: GeoPoint[],
    boundary: number,
    keepGreater: boolean
): GeoPoint[] {
    return clipPolygon(
        points,
        (point) =>
            keepGreater
                ? point.latitude >= boundary - GEOMETRY_EPSILON
                : point.latitude <= boundary + GEOMETRY_EPSILON,
        (a, b) => {
            const fraction = (boundary - a.latitude) / (b.latitude - a.latitude);
            return {
                longitude: a.longitude + (b.longitude - a.longitude) * fraction,
                latitude: boundary
            };
        }
    );
}

/**
 * Clips a polygon to the requested boundary.
 */
function clipPolygon(
    points: GeoPoint[],
    isInside: (point: GeoPoint) => boolean,
    intersection: (a: GeoPoint, b: GeoPoint) => GeoPoint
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

/**
 * Prepares ring for triangulation.
 */
function prepareRingForTriangulation(
    sourceRing: GeoPoint[],
    topologyProjection: GeoProjector = projectIdentity,
    simplificationProjection: GeoProjector = projectMercatorCoordinates
): GeoPoint[] {
    const simplified = simplifyRing(sourceRing, simplificationProjection);
    return removeCollinearPoints(
        normalizeWinding(simplified, true, topologyProjection),
        topologyProjection
    );
}

/**
 * Triangulates a prepared polygon ring into fill triangles.
 */
function triangulatePreparedRing(
    ring: GeoPoint[],
    projection: GeoProjector = projectIdentity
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

            if (cross(a, b, c) <= GEOMETRY_EPSILON) continue;
            if (
                vertices.some((pointIndex) => {
                    if (
                        pointIndex === previousIndex ||
                        pointIndex === currentIndex ||
                        pointIndex === nextIndex
                    )
                        return false;
                    const point = projectedRing[pointIndex];
                    if (samePoint(point, a) || samePoint(point, b) || samePoint(point, c))
                        return false;
                    return pointInTriangle(point, a, b, c);
                })
            )
                continue;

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
            throw new Error("Could not triangulate a land polygon ring.");
        }
    }

    if (vertices.length === 3) {
        appendPoint(triangles, ring[vertices[0]]);
        appendPoint(triangles, ring[vertices[1]]);
        appendPoint(triangles, ring[vertices[2]]);
    }

    return triangles;
}

/**
 * Keep map detail at subpixel scale while bounding triangulation cost for 10m data.
 */
function simplifyRing(
    source: GeoPoint[],
    projection: GeoProjector = projectMercatorCoordinates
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
            const fraction =
                lengthSquared === 0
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

/**
 * Finds least curved vertex.
 */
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

/**
 * Adds a point to the output buffer.
 */
function appendPoint(output: number[], point: GeoPoint): void {
    output.push(point.longitude, point.latitude);
}

/**
 * Pack unit-sphere positions into normalized signed 16-bit vertex attributes.
 */
function packSpherePositions(geographicCoordinates: number[]): Int16Array {
    const packed = new Int16Array((geographicCoordinates.length / 2) * 3);
    let outputIndex = 0;

    for (let inputIndex = 0; inputIndex < geographicCoordinates.length; inputIndex += 2) {
        const longitude = (geographicCoordinates[inputIndex] * Math.PI) / 180;
        const latitude = (geographicCoordinates[inputIndex + 1] * Math.PI) / 180;
        const cosLatitude = Math.cos(latitude);
        packed[outputIndex] = Math.round(cosLatitude * Math.sin(longitude) * 32767);
        packed[outputIndex + 1] = Math.round(Math.sin(latitude) * 32767);
        packed[outputIndex + 2] = Math.round(cosLatitude * Math.cos(longitude) * 32767);
        outputIndex += 3;
    }

    return packed;
}
