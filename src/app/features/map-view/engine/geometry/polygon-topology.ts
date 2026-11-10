import type { GeoPoint } from "./map-geometry.model";

/** CONSTANTS */
export const GEOMETRY_EPSILON = 1e-10;

type GeoProjector = (point: GeoPoint) => GeoPoint;

function projectIdentity(point: GeoPoint): GeoPoint {
    return point;
}

export function normalizeWinding(
    ring: GeoPoint[],
    counterClockwise: boolean,
    projection: GeoProjector = projectIdentity
): GeoPoint[] {
    const isCounterClockwise = signedArea(ring.map(projection)) > 0;
    return isCounterClockwise === counterClockwise ? [...ring] : [...ring].reverse();
}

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

export function alignLongitudes(ring: GeoPoint[], reference: GeoPoint[]): GeoPoint[] {
    if (ring.length === 0 || reference.length === 0) return [...ring];
    const ringCenter = ring.reduce((sum, point) => sum + point.longitude, 0) / ring.length;
    const referenceCenter =
        reference.reduce((sum, point) => sum + point.longitude, 0) / reference.length;
    const offset = Math.round((referenceCenter - ringCenter) / 360) * 360;
    return ring.map((point) => ({ longitude: point.longitude + offset, latitude: point.latitude }));
}

export function signedArea(ring: GeoPoint[]): number {
    let area = 0;
    for (let i = 0; i < ring.length; i += 1) {
        const current = ring[i];
        const next = ring[(i + 1) % ring.length];
        area += current.longitude * next.latitude - next.longitude * current.latitude;
    }
    return area / 2;
}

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

export function pointInTriangle(point: GeoPoint, a: GeoPoint, b: GeoPoint, c: GeoPoint): boolean {
    const ab = cross(a, b, point);
    const bc = cross(b, c, point);
    const ca = cross(c, a, point);
    return ab >= -GEOMETRY_EPSILON && bc >= -GEOMETRY_EPSILON && ca >= -GEOMETRY_EPSILON;
}

export function cross(a: GeoPoint, b: GeoPoint, c: GeoPoint): number {
    return (
        (b.longitude - a.longitude) * (c.latitude - a.latitude) -
        (b.latitude - a.latitude) * (c.longitude - a.longitude)
    );
}

export function samePoint(a: GeoPoint, b: GeoPoint): boolean {
    return (
        Math.abs(a.longitude - b.longitude) < GEOMETRY_EPSILON &&
        Math.abs(a.latitude - b.latitude) < GEOMETRY_EPSILON
    );
}
