import { constants } from "satellite.js";
import { MERCATOR_MAX_LATITUDE, mercatorY } from "../geometry/projection";
import {
    SATELLITE_GLOBE_END_OFFSET,
    SATELLITE_GLOBE_END_TANGENT_OFFSET,
    SATELLITE_GLOBE_START_OFFSET,
    SATELLITE_GLOBE_START_TANGENT_OFFSET,
    SATELLITE_MAP_END_OFFSET,
    SATELLITE_MAP_END_TANGENT_OFFSET,
    SATELLITE_MAP_START_OFFSET,
    SATELLITE_MAP_START_TANGENT_OFFSET,
    SATELLITE_POSITION_STRIDE
} from "./satellite-position.model";

/** WGS84 radii used by satellite.js when converting ECF positions to geodetic coordinates. */
const EARTH_SEMI_MAJOR_AXIS_KM = 6378.137;
const EARTH_SEMI_MINOR_AXIS_KM = 6356.7523142;
const EARTH_FLATTENING =
    (EARTH_SEMI_MAJOR_AXIS_KM - EARTH_SEMI_MINOR_AXIS_KM) / EARTH_SEMI_MAJOR_AXIS_KM;
const EARTH_ECCENTRICITY_SQUARED = 2 * EARTH_FLATTENING - EARTH_FLATTENING ** 2;
const EARTH_ROTATION_RATE_RADIANS_PER_SECOND = 7.292115e-5;
const TWO_PI = 2 * Math.PI;

interface ProjectedTangent {
    globeX: number;
    globeY: number;
    globeZ: number;
    longitude: number;
    mercatorY: number;
}

/** Pack two propagated samples and their projected velocities for Hermite interpolation. */
export function packSatellitePositions(
    eciPositions: Float64Array,
    eciVelocities: Float64Array,
    ecfPositions: Float64Array,
    geodeticPositions: Float64Array,
    ecfVelocities: Float64Array,
    errors: Int8Array,
    satelliteCount: number,
    sampleDurationMs: number,
    referenceGmst: number,
    catalogIndices: readonly number[],
    activeSatelliteIndices: ReadonlySet<number>,
    activeSatelliteMask: Uint8Array,
    packedCatalogIndices: Uint32Array,
    validPositionMask: Uint8Array
): Float32Array {
    const packed = new Float32Array(satelliteCount * SATELLITE_POSITION_STRIDE);
    const earthRadius = constants.earthRadius;
    const durationSeconds = sampleDurationMs / 1000;
    const cosReferenceGmst = Math.cos(referenceGmst);
    const sinReferenceGmst = Math.sin(referenceGmst);

    for (let satellite = 0; satellite < satelliteCount; satellite += 1) {
        const catalogIndex = catalogIndices[satellite] ?? satellite;
        activeSatelliteMask[satellite] = activeSatelliteIndices.has(catalogIndex) ? 1 : 0;
        packedCatalogIndices[satellite] = catalogIndex;
        const firstDateIndex = satellite * 2;
        const secondDateIndex = firstDateIndex + 1;
        if (errors[firstDateIndex] !== 0 || errors[secondDateIndex] !== 0) continue;

        const firstEciOffset = firstDateIndex * 3;
        const secondEciOffset = secondDateIndex * 3;
        const firstEcfOffset = firstDateIndex * 3;
        const secondEcfOffset = secondDateIndex * 3;
        const firstGeoOffset = firstDateIndex * 3;
        const secondGeoOffset = secondDateIndex * 3;
        const firstLongitude = geodeticPositions[firstGeoOffset + 1];
        let secondLongitude = geodeticPositions[secondGeoOffset + 1];

        while (secondLongitude - firstLongitude > Math.PI) secondLongitude -= TWO_PI;
        while (secondLongitude - firstLongitude < -Math.PI) secondLongitude += TWO_PI;

        // Keep the globe orbit in one inertial orientation for this snapshot. The Mercator
        // coordinates below remain Earth-fixed at each sample time, so they form a ground track.
        const firstGlobeX =
            (-eciPositions[firstEciOffset] * sinReferenceGmst +
                eciPositions[firstEciOffset + 1] * cosReferenceGmst) /
            earthRadius;
        const firstGlobeY = eciPositions[firstEciOffset + 2] / earthRadius;
        const firstGlobeZ =
            (eciPositions[firstEciOffset] * cosReferenceGmst +
                eciPositions[firstEciOffset + 1] * sinReferenceGmst) /
            earthRadius;
        const firstMapY = mercatorY((geodeticPositions[firstGeoOffset] * 180) / Math.PI);
        const secondGlobeX =
            (-eciPositions[secondEciOffset] * sinReferenceGmst +
                eciPositions[secondEciOffset + 1] * cosReferenceGmst) /
            earthRadius;
        const secondGlobeY = eciPositions[secondEciOffset + 2] / earthRadius;
        const secondGlobeZ =
            (eciPositions[secondEciOffset] * cosReferenceGmst +
                eciPositions[secondEciOffset + 1] * sinReferenceGmst) /
            earthRadius;
        const secondMapY = mercatorY((geodeticPositions[secondGeoOffset] * 180) / Math.PI);
        const firstTangent = getProjectedTangent(
            eciVelocities,
            ecfPositions,
            geodeticPositions,
            ecfVelocities,
            firstEciOffset,
            firstEcfOffset,
            firstGeoOffset,
            cosReferenceGmst,
            sinReferenceGmst,
            durationSeconds
        );
        const secondTangent = getProjectedTangent(
            eciVelocities,
            ecfPositions,
            geodeticPositions,
            ecfVelocities,
            secondEciOffset,
            secondEcfOffset,
            secondGeoOffset,
            cosReferenceGmst,
            sinReferenceGmst,
            durationSeconds
        );

        if (
            !Number.isFinite(firstGlobeX) ||
            !Number.isFinite(firstGlobeY) ||
            !Number.isFinite(firstGlobeZ) ||
            !Number.isFinite(firstLongitude) ||
            !Number.isFinite(firstMapY) ||
            !Number.isFinite(secondGlobeX) ||
            !Number.isFinite(secondGlobeY) ||
            !Number.isFinite(secondGlobeZ) ||
            !Number.isFinite(secondLongitude) ||
            !Number.isFinite(secondMapY) ||
            !isFiniteTangent(firstTangent) ||
            !isFiniteTangent(secondTangent)
        ) {
            continue;
        }

        const packedOffset = satellite * SATELLITE_POSITION_STRIDE;
        packed[packedOffset + SATELLITE_GLOBE_START_OFFSET] = firstGlobeX;
        packed[packedOffset + SATELLITE_GLOBE_START_OFFSET + 1] = firstGlobeY;
        packed[packedOffset + SATELLITE_GLOBE_START_OFFSET + 2] = firstGlobeZ;
        packed[packedOffset + SATELLITE_MAP_START_OFFSET] = firstLongitude;
        packed[packedOffset + SATELLITE_MAP_START_OFFSET + 1] = firstMapY;
        packed[packedOffset + SATELLITE_GLOBE_START_TANGENT_OFFSET] = firstTangent.globeX;
        packed[packedOffset + SATELLITE_GLOBE_START_TANGENT_OFFSET + 1] = firstTangent.globeY;
        packed[packedOffset + SATELLITE_GLOBE_START_TANGENT_OFFSET + 2] = firstTangent.globeZ;
        packed[packedOffset + SATELLITE_MAP_START_TANGENT_OFFSET] = firstTangent.longitude;
        packed[packedOffset + SATELLITE_MAP_START_TANGENT_OFFSET + 1] = firstTangent.mercatorY;
        packed[packedOffset + SATELLITE_GLOBE_END_OFFSET] = secondGlobeX;
        packed[packedOffset + SATELLITE_GLOBE_END_OFFSET + 1] = secondGlobeY;
        packed[packedOffset + SATELLITE_GLOBE_END_OFFSET + 2] = secondGlobeZ;
        packed[packedOffset + SATELLITE_MAP_END_OFFSET] = secondLongitude;
        packed[packedOffset + SATELLITE_MAP_END_OFFSET + 1] = secondMapY;
        packed[packedOffset + SATELLITE_GLOBE_END_TANGENT_OFFSET] = secondTangent.globeX;
        packed[packedOffset + SATELLITE_GLOBE_END_TANGENT_OFFSET + 1] = secondTangent.globeY;
        packed[packedOffset + SATELLITE_GLOBE_END_TANGENT_OFFSET + 2] = secondTangent.globeZ;
        packed[packedOffset + SATELLITE_MAP_END_TANGENT_OFFSET] = secondTangent.longitude;
        packed[packedOffset + SATELLITE_MAP_END_TANGENT_OFFSET + 1] = secondTangent.mercatorY;

        validPositionMask[satellite] = 1;
    }

    return packed;
}

function getProjectedTangent(
    eciVelocities: Float64Array,
    ecfPositions: Float64Array,
    geodeticPositions: Float64Array,
    ecfAxisVelocities: Float64Array,
    eciOffset: number,
    ecfOffset: number,
    geodeticOffset: number,
    cosReferenceGmst: number,
    sinReferenceGmst: number,
    durationSeconds: number
): ProjectedTangent {
    // Globe positions use a fixed frame for the duration of each snapshot, so rotate their
    // inertial velocity into that same frame without subtracting Earth's rotation.
    const globeXVelocity =
        -eciVelocities[eciOffset] * sinReferenceGmst +
        eciVelocities[eciOffset + 1] * cosReferenceGmst;
    const globeZVelocity =
        eciVelocities[eciOffset] * cosReferenceGmst +
        eciVelocities[eciOffset + 1] * sinReferenceGmst;
    const globeYVelocity = eciVelocities[eciOffset + 2];

    // satellite.js 7.1 rotates ECI velocity into ECF axes but leaves the rotating-frame
    // component in place. Remove omega x r to get the derivative of the ECF position.
    const velocityX =
        ecfAxisVelocities[ecfOffset] +
        EARTH_ROTATION_RATE_RADIANS_PER_SECOND * ecfPositions[ecfOffset + 1];
    const velocityY =
        ecfAxisVelocities[ecfOffset + 1] -
        EARTH_ROTATION_RATE_RADIANS_PER_SECOND * ecfPositions[ecfOffset];
    const velocityZ = ecfAxisVelocities[ecfOffset + 2];
    const latitude = geodeticPositions[geodeticOffset];
    const longitude = geodeticPositions[geodeticOffset + 1];
    const height = geodeticPositions[geodeticOffset + 2];
    const sinLatitude = Math.sin(latitude);
    const cosLatitude = Math.cos(latitude);
    const sinLongitude = Math.sin(longitude);
    const cosLongitude = Math.cos(longitude);
    const primeVerticalDenominator = Math.sqrt(1 - EARTH_ECCENTRICITY_SQUARED * sinLatitude ** 2);
    const primeVerticalRadius = EARTH_SEMI_MAJOR_AXIS_KM / primeVerticalDenominator;
    const meridianRadius =
        (EARTH_SEMI_MAJOR_AXIS_KM * (1 - EARTH_ECCENTRICITY_SQUARED)) /
        primeVerticalDenominator ** 3;
    const eastVelocity = -velocityX * sinLongitude + velocityY * cosLongitude;
    const northVelocity =
        -velocityX * sinLatitude * cosLongitude -
        velocityY * sinLatitude * sinLongitude +
        velocityZ * cosLatitude;
    const longitudeRate = eastVelocity / ((primeVerticalRadius + height) * cosLatitude);
    const latitudeRate = northVelocity / (meridianRadius + height);
    const latitudeDegrees = (latitude * 180) / Math.PI;
    const mercatorYRate =
        Math.abs(latitudeDegrees) >= MERCATOR_MAX_LATITUDE ? 0 : latitudeRate / cosLatitude;

    return {
        globeX: (globeXVelocity / constants.earthRadius) * durationSeconds,
        globeY: (globeYVelocity / constants.earthRadius) * durationSeconds,
        globeZ: (globeZVelocity / constants.earthRadius) * durationSeconds,
        longitude: longitudeRate * durationSeconds,
        mercatorY: mercatorYRate * durationSeconds
    };
}

function isFiniteTangent(tangent: ProjectedTangent): boolean {
    return (
        Number.isFinite(tangent.globeX) &&
        Number.isFinite(tangent.globeY) &&
        Number.isFinite(tangent.globeZ) &&
        Number.isFinite(tangent.longitude) &&
        Number.isFinite(tangent.mercatorY)
    );
}
