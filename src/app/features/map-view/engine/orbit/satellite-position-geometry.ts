import { constants } from "satellite.js";
import { mercatorY } from "../geometry/projection";
import {
    SATELLITE_POSITION_SAMPLE_COUNT,
    SATELLITE_POSITION_SAMPLE_STRIDE,
    SATELLITE_POSITION_MERCATOR_OFFSET,
    SATELLITE_POSITION_STRIDE
} from "./satellite-position.model";

const TWO_PI = 2 * Math.PI;

/** Pack exact SGP4 samples into snapshot rows, optionally starting at a chunk offset. */
export function packSatellitePositions(
    ecfPositions: Float64Array,
    geodeticPositions: Float64Array,
    errors: Int8Array,
    satelliteCount: number,
    catalogIndices: readonly number[],
    activeSatelliteIndices: ReadonlySet<number>,
    activeSatelliteMask: Uint8Array,
    packedCatalogIndices: Uint32Array,
    validPositionMask: Uint8Array,
    packed: Float32Array,
    satelliteOffset = 0
): Float32Array {
    const earthRadius = constants.earthRadius;

    for (let satellite = 0; satellite < satelliteCount; satellite += 1) {
        const outputSatellite = satelliteOffset + satellite;
        const catalogIndex = catalogIndices[satellite] ?? outputSatellite;
        activeSatelliteMask[outputSatellite] = activeSatelliteIndices.has(catalogIndex) ? 1 : 0;
        packedCatalogIndices[outputSatellite] = catalogIndex;

        const firstDateIndex = satellite * SATELLITE_POSITION_SAMPLE_COUNT;
        const packedOffset = outputSatellite * SATELLITE_POSITION_STRIDE;
        let previousLongitude: number | null = null;
        let valid = true;

        for (let sample = 0; sample < SATELLITE_POSITION_SAMPLE_COUNT; sample += 1) {
            const dateIndex = firstDateIndex + sample;
            if (errors[dateIndex] !== 0) {
                valid = false;
                break;
            }

            const ecfOffset = dateIndex * 3;
            const geodeticOffset = dateIndex * 3;
            const latitude = geodeticPositions[geodeticOffset];
            let longitude = geodeticPositions[geodeticOffset + 1];
            if (previousLongitude !== null) {
                while (longitude - previousLongitude > Math.PI) longitude -= TWO_PI;
                while (longitude - previousLongitude < -Math.PI) longitude += TWO_PI;
            }
            previousLongitude = longitude;

            const globeX = ecfPositions[ecfOffset + 1] / earthRadius;
            const globeY = ecfPositions[ecfOffset + 2] / earthRadius;
            const globeZ = ecfPositions[ecfOffset] / earthRadius;
            const sampleMercatorY = mercatorY((latitude * 180) / Math.PI);
            if (
                !Number.isFinite(globeX) ||
                !Number.isFinite(globeY) ||
                !Number.isFinite(globeZ) ||
                !Number.isFinite(longitude) ||
                !Number.isFinite(sampleMercatorY)
            ) {
                valid = false;
                break;
            }
            const sampleOffset = packedOffset + sample * SATELLITE_POSITION_SAMPLE_STRIDE;
            packed[sampleOffset] = globeX;
            packed[sampleOffset + 1] = globeY;
            packed[sampleOffset + 2] = globeZ;
            packed[sampleOffset + 3] = longitude;
            packed[packedOffset + SATELLITE_POSITION_MERCATOR_OFFSET + sample] = sampleMercatorY;
        }

        if (!valid) continue;
        validPositionMask[outputSatellite] = 1;
    }

    return packed;
}
