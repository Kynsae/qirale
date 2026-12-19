import type { FillDrawCommand, GeoPoint, LandMeshes, LandPolygon } from "./map-geometry.model";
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

/**
 * CONSTANTS
 */
const MESH_SIMPLIFICATION_TOLERANCE = 0.0001;
const GLOBE_TESSELLATION_DIVISIONS = 1;
const GLOBE_TESSELLATION_THRESHOLD_RADIANS = (10 * Math.PI) / 180;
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

    const longitudes = ring.map(({ longitude }) => longitude);
    const latitudes = ring.map(({ latitude }) => latitude);
    const centerLongitude = ((Math.min(...longitudes) + Math.max(...longitudes)) * Math.PI) / 360;
    const centerLatitude = ((Math.min(...latitudes) + Math.max(...latitudes)) * Math.PI) / 360;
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
    if (ring.some((point) => depth(point) <= 0.1)) {
        return { project: projectIdentity, unproject: projectIdentity };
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
    const globeFillCommands: FillDrawCommand[] = [];
    const mercatorSurface: number[] = [];
    const mercatorFillCommands: FillDrawCommand[] = [];
    const countryBorderLines: number[] = [];
    const countryBorderGeoLines: number[] = [];

    const orderedPolygons = [...polygons].sort(
        (a, b) => Math.abs(signedArea(b.outer)) - Math.abs(signedArea(a.outer))
    );

    for (const polygon of orderedPolygons) {
        const outer = alignLongitudes(polygon.outer, polygon.outer);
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
        const globeDivisions = globeTessellationDivisions(coastline);
        const globeCoordinates = southPolarCap
            ? { project: projectSouthPolar, unproject: unprojectSouthPolar }
            : globeProjection(coastline);
        const outerTriangles = triangulatePreparedRing(coastline, globeCoordinates.project);
        const globeLandStart = globeSurface.length / 2;
        appendGlobeTriangles(
            outerTriangles,
            globeSurface,
            globeCoordinates.project,
            globeCoordinates.unproject,
            globeDivisions
        );
        appendFillCommand(globeFillCommands, globeLandStart, globeSurface.length / 2, false);

        const mercatorLandStart = mercatorSurface.length / 2;
        // Mercator needs its own triangulation so internal edges follow the projected ring topology.
        const mercatorTriangles = triangulatePreparedRing(
            mercatorCoastline,
            projectMercatorCoordinates
        );
        appendMercatorTriangles(mercatorTriangles, mercatorSurface);
        appendFillCommand(
            mercatorFillCommands,
            mercatorLandStart,
            mercatorSurface.length / 2,
            false
        );
        appendCountryBorder(
            coastline,
            countryBorderLines,
            countryBorderGeoLines,
            globeCoordinates.project,
            globeCoordinates.unproject,
            southPolarCap,
            globeDivisions
        );

        for (const sourceHole of polygon.holes) {
            const hole = alignLongitudes(sourceHole, outer);
            const triangulationRing = prepareRingForTriangulation(hole);
            const holeGlobeDivisions = globeTessellationDivisions(triangulationRing);
            const holeCoordinates = globeProjection(triangulationRing);
            const holeTriangles = triangulatePreparedRing(
                triangulationRing,
                holeCoordinates.project
            );
            const mercatorHoleTriangles = triangulatePreparedRing(
                triangulationRing,
                projectMercatorCoordinates
            );
            const globeWaterStart = globeSurface.length / 2;
            appendGlobeTriangles(
                holeTriangles,
                globeSurface,
                holeCoordinates.project,
                holeCoordinates.unproject,
                holeGlobeDivisions
            );
            appendFillCommand(globeFillCommands, globeWaterStart, globeSurface.length / 2, true);

            const mercatorWaterStart = mercatorSurface.length / 2;
            appendMercatorTriangles(mercatorHoleTriangles, mercatorSurface);
            appendFillCommand(
                mercatorFillCommands,
                mercatorWaterStart,
                mercatorSurface.length / 2,
                true
            );
            appendCountryBorder(
                triangulationRing,
                countryBorderLines,
                countryBorderGeoLines,
                holeCoordinates.project,
                holeCoordinates.unproject,
                false,
                holeGlobeDivisions
            );
        }
    }

    return {
        globeSurface: packSpherePositions(globeSurface),
        globeFillCommands,
        mercatorSurface: new Float32Array(mercatorSurface),
        mercatorFillCommands,
        countryBorderLines: new Float32Array(countryBorderLines),
        countryBorderGeoLines: packSpherePositions(countryBorderGeoLines)
    };
}

/**
 * Adds a fill command to the geometry output.
 */
function appendFillCommand(
    commands: FillDrawCommand[],
    firstVertex: number,
    endVertex: number,
    water: boolean
): void {
    const vertexCount = endVertex - firstVertex;
    if (vertexCount === 0) return;

    const previous = commands[commands.length - 1];
    if (
        previous &&
        previous.water === water &&
        previous.firstVertex + previous.vertexCount === firstVertex
    ) {
        previous.vertexCount += vertexCount;
        return;
    }

    commands.push({ firstVertex, vertexCount, water });
}

/**
 * Adds globe triangles to the geometry output.
 */
function appendGlobeTriangles(
    triangles: number[],
    output: number[],
    project: GeoProjector = projectIdentity,
    unproject: GeoProjector = projectIdentity,
    divisions = GLOBE_TESSELLATION_DIVISIONS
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
        const grid: GeoPoint[][] = [];

        for (let alongB = 0; alongB <= divisions; alongB += 1) {
            const row: GeoPoint[] = [];
            for (let alongC = 0; alongB + alongC <= divisions; alongC += 1) {
                const alongA = divisions - alongB - alongC;
                row.push(
                    unproject({
                        longitude:
                            (a.longitude * alongA + b.longitude * alongB + c.longitude * alongC) /
                            divisions,
                        latitude:
                            (a.latitude * alongA + b.latitude * alongB + c.latitude * alongC) /
                            divisions
                    })
                );
            }
            grid.push(row);
        }

        for (let alongB = 0; alongB < divisions; alongB += 1) {
            for (let alongC = 0; alongB + alongC < divisions; alongC += 1) {
                appendTriangle(
                    output,
                    grid[alongB][alongC],
                    grid[alongB + 1][alongC],
                    grid[alongB][alongC + 1]
                );

                if (alongB + alongC + 2 <= divisions) {
                    appendTriangle(
                        output,
                        grid[alongB + 1][alongC],
                        grid[alongB + 1][alongC + 1],
                        grid[alongB][alongC + 1]
                    );
                }
            }
        }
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
    subdivideMercatorPath = false,
    globeDivisions = GLOBE_TESSELLATION_DIVISIONS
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

        for (let step = 0; step < globeDivisions; step += 1) {
            const start = step / globeDivisions;
            const end = (step + 1) / globeDivisions;
            const geoStart = unproject(interpolatePoint(globeStart, globeEnd, start));
            const geoEnd = unproject(interpolatePoint(globeStart, globeEnd, end));
            appendGlobePrimitive(geoLines, globeVertex(geoStart), globeVertex(geoEnd));

            if (subdivideMercatorPath) appendWrappedMercatorLine(mercatorLines, geoStart, geoEnd);
        }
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
 * @returns `true` when the condition holds; otherwise, `false`.
 */
function isSouthPolarCap(ring: GeoPoint[]): boolean {
    if (ring.length < 4) return false;
    const latitudes = ring.map(({ latitude }) => latitude);
    const longitudes = ring.map(({ longitude }) => longitude);
    return (
        Math.min(...latitudes) < -89.9 &&
        Math.max(...latitudes) < -60 &&
        Math.max(...longitudes) - Math.min(...longitudes) > 300
    );
}

/**
 * Returns the number of subdivisions used to tessellate a globe ring.
 */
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

    const centerLatitude = ((minLatitude + maxLatitude) * 0.5 * Math.PI) / 180;
    const longitudeExtent =
        (((maxLongitude - minLongitude) * Math.PI) / 180) * Math.abs(Math.cos(centerLatitude));
    const latitudeExtent = ((maxLatitude - minLatitude) * Math.PI) / 180;
    return Math.hypot(longitudeExtent, latitudeExtent) > GLOBE_TESSELLATION_THRESHOLD_RADIANS
        ? GLOBE_TESSELLATION_DIVISIONS
        : 1;
}

/**
 * Adds Mercator triangles to the geometry output.
 */
function appendMercatorTriangles(
    triangles: number[],
    output: number[],
    unwrapTriangle = false
): void {
    // Clip in projected space so antimeridian and polar cuts match the rendered Mercator edges.
    for (let i = 0; i < triangles.length; i += 6) {
        const geographicTriangle: GeoPoint[] = [
            { longitude: triangles[i], latitude: triangles[i + 1] },
            { longitude: triangles[i + 2], latitude: triangles[i + 3] },
            { longitude: triangles[i + 4], latitude: triangles[i + 5] }
        ];
        if (unwrapTriangle) unwrapTriangleLongitudes(geographicTriangle);
        const triangle = geographicTriangle.map(({ longitude, latitude }) => ({
            longitude,
            latitude: mercatorY(latitude)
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
 * Unwraps triangle longitudes so the triangle crosses the map seam correctly.
 */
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
