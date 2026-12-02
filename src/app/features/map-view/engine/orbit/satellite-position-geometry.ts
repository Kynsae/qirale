import { constants } from "satellite.js";
import { earthFixedToMercator } from "../geometry/projection";
import {
    SATELLITE_POSITION_SAMPLE_COUNT,
    SATELLITE_POSITION_SAMPLE_STRIDE,
    SATELLITE_POSITION_MERCATOR_OFFSET,
    SATELLITE_POSITION_STRIDE
} from "./satellite-position.model";

const TWO_PI = 2 * Math.PI;

/**
 * Pack exact SGP4 samples into snapshot rows, optionally starting at a chunk offset.
 */
export function packSatellitePositions(
    ecfPositions: Float64Array,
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
            const ecfX = ecfPositions[ecfOffset];
            const ecfY = ecfPositions[ecfOffset + 1];
            const ecfZ = ecfPositions[ecfOffset + 2];
            const mapPosition = earthFixedToMercator(ecfX, ecfY, ecfZ);
            let longitude = mapPosition.longitude;
            if (previousLongitude !== null) {
                while (longitude - previousLongitude > Math.PI) longitude -= TWO_PI;
                while (longitude - previousLongitude < -Math.PI) longitude += TWO_PI;
            }
            previousLongitude = longitude;

            const globeX = ecfY / earthRadius;
            const globeY = ecfZ / earthRadius;
            const globeZ = ecfX / earthRadius;
            const sampleMercatorY = mapPosition.mercatorY;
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

/**
 * Build a short two-sample bridge so an exact rebase keeps moving during the full refresh.
 */
export function packSatellitePositionBridge(
    ecfPositions: Float64Array,
    errors: Int8Array,
    satelliteCount: number,
    catalogIndices: readonly number[],
    activeSatelliteIndices: ReadonlySet<number>,
    activeSatelliteMask: Uint8Array,
    packedCatalogIndices: Uint32Array,
    validPositionMask: Uint8Array,
    packed: Float32Array
): Float32Array {
    const earthRadius = constants.earthRadius;

    for (let satellite = 0; satellite < satelliteCount; satellite += 1) {
        const catalogIndex = catalogIndices[satellite] ?? satellite;
        activeSatelliteMask[satellite] = activeSatelliteIndices.has(catalogIndex) ? 1 : 0;
        packedCatalogIndices[satellite] = catalogIndex;
        const firstDateIndex = satellite * 2;
        if (errors[firstDateIndex] !== 0) continue;

        const firstOffset = firstDateIndex * 3;
        const secondOffset = firstOffset + 3;
        const startX = ecfPositions[firstOffset + 1] / earthRadius;
        const startY = ecfPositions[firstOffset + 2] / earthRadius;
        const startZ = ecfPositions[firstOffset] / earthRadius;
        const startRadius = Math.hypot(startX, startY, startZ);
        const secondSampleIsValid =
            errors[firstDateIndex + 1] === 0 &&
            Number.isFinite(ecfPositions[secondOffset]) &&
            Number.isFinite(ecfPositions[secondOffset + 1]) &&
            Number.isFinite(ecfPositions[secondOffset + 2]);
        const endX = secondSampleIsValid ? ecfPositions[secondOffset + 1] / earthRadius : startX;
        const endY = secondSampleIsValid ? ecfPositions[secondOffset + 2] / earthRadius : startY;
        const endZ = secondSampleIsValid ? ecfPositions[secondOffset] / earthRadius : startZ;
        const endRadius = Math.hypot(endX, endY, endZ);
        if (startRadius < 1e-8 || endRadius < 1e-8) continue;

        const startDirectionX = startX / startRadius;
        const startDirectionY = startY / startRadius;
        const startDirectionZ = startZ / startRadius;
        const endDirectionX = endX / endRadius;
        const endDirectionY = endY / endRadius;
        const endDirectionZ = endZ / endRadius;
        const cosine = Math.max(
            -1,
            Math.min(
                1,
                startDirectionX * endDirectionX +
                    startDirectionY * endDirectionY +
                    startDirectionZ * endDirectionZ
            )
        );
        const angle = Math.acos(cosine);
        const sine = Math.sin(angle);
        const startMapPosition = earthFixedToMercator(
            ecfPositions[firstOffset],
            ecfPositions[firstOffset + 1],
            ecfPositions[firstOffset + 2]
        );
        const startLongitude = startMapPosition.longitude;
        const startMercatorY = startMapPosition.mercatorY;
        let longitudeDelta = 0;
        let endMercatorY = startMercatorY;
        if (secondSampleIsValid) {
            const endMapPosition = earthFixedToMercator(
                ecfPositions[secondOffset],
                ecfPositions[secondOffset + 1],
                ecfPositions[secondOffset + 2]
            );
            endMercatorY = endMapPosition.mercatorY;
            longitudeDelta = endMapPosition.longitude - startLongitude;
            while (longitudeDelta > Math.PI) longitudeDelta -= 2 * Math.PI;
            while (longitudeDelta < -Math.PI) longitudeDelta += 2 * Math.PI;
        }
        if (
            !Number.isFinite(startX) ||
            !Number.isFinite(startY) ||
            !Number.isFinite(startZ) ||
            !Number.isFinite(startLongitude) ||
            !Number.isFinite(startMercatorY) ||
            !Number.isFinite(longitudeDelta) ||
            !Number.isFinite(endMercatorY)
        ) {
            continue;
        }

        const packedOffset = satellite * SATELLITE_POSITION_STRIDE;
        for (let sample = 0; sample < SATELLITE_POSITION_SAMPLE_COUNT; sample += 1) {
            const progress = sample / (SATELLITE_POSITION_SAMPLE_COUNT - 1);
            let directionX: number;
            let directionY: number;
            let directionZ: number;
            if (cosine > 0.9995 || Math.abs(sine) < 1e-8) {
                directionX = startDirectionX + (endDirectionX - startDirectionX) * progress;
                directionY = startDirectionY + (endDirectionY - startDirectionY) * progress;
                directionZ = startDirectionZ + (endDirectionZ - startDirectionZ) * progress;
            } else {
                const startWeight = Math.sin((1 - progress) * angle) / sine;
                const endWeight = Math.sin(progress * angle) / sine;
                directionX = startDirectionX * startWeight + endDirectionX * endWeight;
                directionY = startDirectionY * startWeight + endDirectionY * endWeight;
                directionZ = startDirectionZ * startWeight + endDirectionZ * endWeight;
            }
            const directionLength = Math.hypot(directionX, directionY, directionZ);
            if (directionLength < 1e-8) continue;
            directionX /= directionLength;
            directionY /= directionLength;
            directionZ /= directionLength;
            const radius = Math.max(
                earthSurfaceRadius(directionX, directionY, directionZ),
                startRadius + (endRadius - startRadius) * progress
            );
            const longitude = startLongitude + longitudeDelta * progress;
            const sampleMercatorY = startMercatorY + (endMercatorY - startMercatorY) * progress;
            const sampleOffset = packedOffset + sample * SATELLITE_POSITION_SAMPLE_STRIDE;
            packed[sampleOffset] = directionX * radius;
            packed[sampleOffset + 1] = directionY * radius;
            packed[sampleOffset + 2] = directionZ * radius;
            packed[sampleOffset + 3] = longitude;
            packed[packedOffset + SATELLITE_POSITION_MERCATOR_OFFSET + sample] = sampleMercatorY;
        }
        validPositionMask[satellite] = 1;
    }

    return packed;
}

/**
 * Returns Earth surface radius at the supplied latitude.
 */
function earthSurfaceRadius(x: number, y: number, z: number): number {
    const polarRadiusRatio = 6356.7523142 / 6378.137;
    return 1 / Math.sqrt(x ** 2 + y ** 2 + z ** 2 / polarRadiusRatio ** 2);
}
