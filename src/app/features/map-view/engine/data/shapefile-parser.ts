import type { GeoPoint, LandPolygon } from "../geometry/map-geometry.model";
import {
    alignLongitudes,
    GEOMETRY_EPSILON,
    normalizeWinding,
    pointInRing,
    signedArea,
    unwrapRing
} from "../geometry/polygon-topology";

/**
 * CONSTANTS
 */
const SHAPEFILE_HEADER_BYTES = 100;
const POLYGON_SHAPE_TYPE = 5;

/**
 * Read the polygon records from an ESRI Polygon shapefile (shape type 5).
 */
export function parsePolygonShapefile(buffer: ArrayBuffer): LandPolygon[] {
    if (buffer.byteLength < SHAPEFILE_HEADER_BYTES) {
        throw new Error("The land data file is too short to be a shapefile.");
    }

    const view = new DataView(buffer);
    if (view.getInt32(0, false) !== 9994 || view.getInt32(28, true) !== 1000) {
        throw new Error("The land data file has an invalid shapefile header.");
    }

    const fileShapeType = view.getInt32(32, true);
    if (fileShapeType !== POLYGON_SHAPE_TYPE) {
        throw new Error(`Expected Polygon shapefile data, received shape type ${fileShapeType}.`);
    }

    const declaredLength = view.getInt32(24, false) * 2;
    if (declaredLength > buffer.byteLength || declaredLength < SHAPEFILE_HEADER_BYTES) {
        throw new Error("The land data file has an invalid length in its shapefile header.");
    }

    const polygons: LandPolygon[] = [];
    let offset = SHAPEFILE_HEADER_BYTES;

    while (offset < declaredLength) {
        if (offset + 8 > declaredLength) {
            throw new Error("The land data file ends in the middle of a record header.");
        }

        const contentLength = view.getInt32(offset + 4, false) * 2;
        const contentStart = offset + 8;
        const contentEnd = contentStart + contentLength;
        if (contentLength < 4 || contentEnd > declaredLength) {
            throw new Error("The land data file contains an invalid record length.");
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
        throw new Error("The land data file contains no polygon records.");
    }

    return polygons;
}

/**
 * Parses polygon record.
 */
function parsePolygonRecord(view: DataView, start: number, end: number): LandPolygon[] {
    const minimumLength = 44;
    if (start + minimumLength > end) {
        throw new Error("The land data file contains a truncated polygon record.");
    }

    const partCount = view.getInt32(start + 36, true);
    const pointCount = view.getInt32(start + 40, true);
    if (partCount < 1 || pointCount < 3) {
        throw new Error("The land data file contains an empty polygon record.");
    }

    const pointsOffset = start + 44 + partCount * 4;
    const expectedEnd = pointsOffset + pointCount * 16;
    if (pointsOffset > end || expectedEnd > end) {
        throw new Error("The land data file contains a truncated polygon coordinate list.");
    }

    const parts: number[] = [];
    for (let i = 0; i < partCount; i += 1) {
        const partStart = view.getInt32(start + 44 + i * 4, true);
        if (partStart < 0 || partStart >= pointCount || (i === 0 && partStart !== 0)) {
            throw new Error("The land data file contains an invalid polygon part index.");
        }
        parts.push(partStart);
    }

    const points: GeoPoint[] = [];
    for (let i = 0; i < pointCount; i += 1) {
        const pointOffset = pointsOffset + i * 16;
        const longitude = view.getFloat64(pointOffset, true);
        const latitude = view.getFloat64(pointOffset + 8, true);
        if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) {
            throw new Error("The land data file contains a non-finite coordinate.");
        }
        points.push({ longitude, latitude });
    }

    const rings: GeoPoint[][] = [];
    for (let i = 0; i < parts.length; i += 1) {
        const ring = unwrapRing(points.slice(parts[i], parts[i + 1] ?? pointCount));
        if (ring.length >= 3 && Math.abs(signedArea(ring)) > GEOMETRY_EPSILON) {
            rings.push(ring);
        }
    }

    const outers = rings
        .filter((ring) => signedArea(ring) < 0)
        .map((ring) => ({
            outer: ring,
            holes: [] as GeoPoint[][]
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
