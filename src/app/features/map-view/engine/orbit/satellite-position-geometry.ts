import { constants } from "satellite.js";
import { mercatorY } from "../geometry/projection";
import { SATELLITE_POSITION_STRIDE } from "./satellite-position.model";

/** CONSTANTS */
const TWO_PI = 2 * Math.PI;

/** Pack two propagated ECF/geodetic samples into the renderer's interleaved format. */
export function packSatellitePositions(
    ecfPositions: Float64Array,
    geodeticPositions: Float64Array,
    errors: Int8Array,
    satelliteCount: number,
    catalogIndices?: readonly number[],
    searchResultIndices: ReadonlySet<number> = new Set(),
    searchResultMask?: Uint8Array,
    packedCatalogIndices?: Uint32Array
): Float32Array {
    const packed = new Float32Array(satelliteCount * SATELLITE_POSITION_STRIDE);
    let packedLength = 0;
    const earthRadius = constants.earthRadius;

    for (let satellite = 0; satellite < satelliteCount; satellite += 1) {
        const firstDateIndex = satellite * 2;
        const secondDateIndex = firstDateIndex + 1;
        if (errors[firstDateIndex] !== 0 || errors[secondDateIndex] !== 0) continue;

        const firstEcfOffset = firstDateIndex * 3;
        const secondEcfOffset = secondDateIndex * 3;
        const firstGeoOffset = firstDateIndex * 3;
        const secondGeoOffset = secondDateIndex * 3;
        const firstLongitude = geodeticPositions[firstGeoOffset + 1];
        let secondLongitude = geodeticPositions[secondGeoOffset + 1];

        while (secondLongitude - firstLongitude > Math.PI) secondLongitude -= TWO_PI;
        while (secondLongitude - firstLongitude < -Math.PI) secondLongitude += TWO_PI;

        const globeStartX = ecfPositions[firstEcfOffset + 1] / earthRadius;
        const globeStartY = ecfPositions[firstEcfOffset + 2] / earthRadius;
        const globeStartZ = ecfPositions[firstEcfOffset] / earthRadius;
        const mapStartY = mercatorY((geodeticPositions[firstGeoOffset] * 180) / Math.PI);
        const globeEndX = ecfPositions[secondEcfOffset + 1] / earthRadius;
        const globeEndY = ecfPositions[secondEcfOffset + 2] / earthRadius;
        const globeEndZ = ecfPositions[secondEcfOffset] / earthRadius;
        const mapEndY = mercatorY((geodeticPositions[secondGeoOffset] * 180) / Math.PI);
        if (
            !Number.isFinite(globeStartX) ||
            !Number.isFinite(globeStartY) ||
            !Number.isFinite(globeStartZ) ||
            !Number.isFinite(firstLongitude) ||
            !Number.isFinite(mapStartY) ||
            !Number.isFinite(globeEndX) ||
            !Number.isFinite(globeEndY) ||
            !Number.isFinite(globeEndZ) ||
            !Number.isFinite(secondLongitude) ||
            !Number.isFinite(mapEndY)
        ) {
            continue;
        }

        packed[packedLength] = globeStartX;
        packed[packedLength + 1] = globeStartY;
        packed[packedLength + 2] = globeStartZ;
        packed[packedLength + 3] = firstLongitude;
        packed[packedLength + 4] = mapStartY;
        packed[packedLength + 5] = globeEndX;
        packed[packedLength + 6] = globeEndY;
        packed[packedLength + 7] = globeEndZ;
        packed[packedLength + 8] = secondLongitude;
        packed[packedLength + 9] = mapEndY;
        if (searchResultMask) {
            const catalogIndex = catalogIndices?.[satellite] ?? satellite;
            searchResultMask[packedLength / SATELLITE_POSITION_STRIDE] = searchResultIndices.has(
                catalogIndex
            )
                ? 1
                : 0;
        }
        if (packedCatalogIndices) {
            packedCatalogIndices[packedLength / SATELLITE_POSITION_STRIDE] =
                catalogIndices?.[satellite] ?? satellite;
        }
        packedLength += SATELLITE_POSITION_STRIDE;
    }

    return packed.subarray(0, packedLength);
}
