import type { GeoPoint } from "./map-geometry.model";

/**
 * CONSTANTS
 */
/**
 * Provides the value value.
 */
export const GEOMETRY_EPSILON = 1e-10;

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
 * Normalizes winding.
 */
export function normalizeWinding(
    ring: GeoPoint[],
    counterClockwise: boolean,
    projection: GeoProjector = projectIdentity
): GeoPoint[] {
    const isCounterClockwise = signedArea(ring.map(projection)) > 0;
    return isCounterClockwise === counterClockwise ? [...ring] : [...ring].reverse();
}

/**
 * Removes collinear points.
 * @param source - Source data to process.
 */
export function removeCollinearPoints(
    source: GeoPoint[],
    projection: GeoProjector = projectIdentity
): GeoPoint[] {
    const points = source.filter(
        (point, index) => !samePoint(point, source[(index + source.length - 1) % source.length])
    );
    let changed = true;
    while (changed && points.length > 3) {
        changed = false;
        for (let i = 0; i < points.length; i += 1) {
            const previous = projection(points[(i + points.length - 1) % points.length]);
            const current = projection(points[i]);
            const next = projection(points[(i + 1) % points.length]);
            if (Math.abs(cross(previous, current, next)) <= GEOMETRY_EPSILON) {
                points.splice(i, 1);
                changed = true;
                break;
            }
        }
    }
    return points;
}

/**
 * Unwraps ring longitudes to keep adjacent points continuous.
 * @param source - Source data to process.
 */
export function unwrapRing(source: GeoPoint[]): GeoPoint[] {
    const points = source.filter(
        (point, index) => !samePoint(point, source[(index + 1) % source.length])
    );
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

/**
 * Shifts a ring so its longitudes align with the surrounding geometry.
 */
export function alignLongitudes(ring: GeoPoint[], reference: GeoPoint[]): GeoPoint[] {
    if (ring.length === 0 || reference.length === 0) return [...ring];
    const ringCenter = ring.reduce((sum, point) => sum + point.longitude, 0) / ring.length;
    const referenceCenter =
        reference.reduce((sum, point) => sum + point.longitude, 0) / reference.length;
    const offset = Math.round((referenceCenter - ringCenter) / 360) * 360;
    return ring.map((point) => ({ longitude: point.longitude + offset, latitude: point.latitude }));
}

/**
 * Calculates the signed area of a polygon ring.
 */
export function signedArea(ring: GeoPoint[]): number {
    let area = 0;
    for (let i = 0; i < ring.length; i += 1) {
        const current = ring[i];
        const next = ring[(i + 1) % ring.length];
        area += current.longitude * next.latitude - next.longitude * current.latitude;
    }
    return area / 2;
}

/**
 * Checks whether a point lies inside a polygon ring.
 */
export function pointInRing(point: GeoPoint, ring: GeoPoint[]): boolean {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
        const a = ring[i];
        const b = ring[j];
        const intersects =
            a.latitude > point.latitude !== b.latitude > point.latitude &&
            point.longitude <
                ((b.longitude - a.longitude) * (point.latitude - a.latitude)) /
                    (b.latitude - a.latitude) +
                    a.longitude;
        if (intersects) inside = !inside;
    }
    return inside;
}

/**
 * Checks whether a point lies inside a triangle.
 */
export function pointInTriangle(point: GeoPoint, a: GeoPoint, b: GeoPoint, c: GeoPoint): boolean {
    const ab = cross(a, b, point);
    const bc = cross(b, c, point);
    const ca = cross(c, a, point);
    return ab >= -GEOMETRY_EPSILON && bc >= -GEOMETRY_EPSILON && ca >= -GEOMETRY_EPSILON;
}

/**
 * Returns the cross product of two vectors.
 */
export function cross(a: GeoPoint, b: GeoPoint, c: GeoPoint): number {
    return (
        (b.longitude - a.longitude) * (c.latitude - a.latitude) -
        (b.latitude - a.latitude) * (c.longitude - a.longitude)
    );
}

/**
 * Checks whether two points have the same coordinates.
 */
export function samePoint(a: GeoPoint, b: GeoPoint): boolean {
    return (
        Math.abs(a.longitude - b.longitude) < GEOMETRY_EPSILON &&
        Math.abs(a.latitude - b.latitude) < GEOMETRY_EPSILON
    );
}
