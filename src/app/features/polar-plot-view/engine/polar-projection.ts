import { gstime } from "satellite.js";
import type { GPSCoordinates } from "../../../core/models/geo/gps-coordinates.model";

const EARTH_EQUATORIAL_RADIUS_KM = 6378.137;
const EARTH_POLAR_RADIUS_KM = 6356.7523142;
const EARTH_ECCENTRICITY_SQUARED = 1 - (EARTH_POLAR_RADIUS_KM / EARTH_EQUATORIAL_RADIUS_KM) ** 2;
const DEGREES_PER_RADIAN = 180 / Math.PI;

/**
 * Describes the polar coordinates contract.
 */
export interface PolarCoordinates {
    readonly azimuthDegrees: number;
    readonly elevationDegrees: number;
}

/**
 * Describes the topocentric coordinates contract.
 */
export interface TopocentricCoordinates {
    east: number;
    north: number;
    up: number;
    horizontalRange: number;
}

/**
 * Defines the topocentric projector type.
 */
export type TopocentricProjector = (
    globeX: number,
    globeY: number,
    globeZ: number,
    result: TopocentricCoordinates
) => boolean;

/**
 * Describes the plot point contract.
 */
export interface PlotPoint {
    readonly x: number;
    readonly y: number;
}

/**
 * Convert the map renderer's (Y, Z, X) Earth-fixed coordinates to local azimuth/elevation.
 */
export function earthFixedGlobeToPolar(
    globeX: number,
    globeY: number,
    globeZ: number,
    observer: GPSCoordinates
): PolarCoordinates | null {
    const topocentric = createTopocentricCoordinates();
    return createTopocentricProjector(observer)(globeX, globeY, globeZ, topocentric)
        ? topocentricToPolar(topocentric)
        : null;
}

/**
 * Precomputes the observer's local tangent frame for projecting many satellite positions.
 */
export function createTopocentricProjector(observer: GPSCoordinates): TopocentricProjector {
    const latitude = (observer[0] * Math.PI) / 180;
    const longitude = (observer[1] * Math.PI) / 180;
    const sinLatitude = Math.sin(latitude);
    const cosLatitude = Math.cos(latitude);
    const sinLongitude = Math.sin(longitude);
    const cosLongitude = Math.cos(longitude);
    const primeVerticalRadius = 1 / Math.sqrt(1 - EARTH_ECCENTRICITY_SQUARED * sinLatitude ** 2);
    const observerX = primeVerticalRadius * cosLatitude * cosLongitude;
    const observerY = primeVerticalRadius * cosLatitude * sinLongitude;
    const observerZ = primeVerticalRadius * (1 - EARTH_ECCENTRICITY_SQUARED) * sinLatitude;

    return (globeX, globeY, globeZ, result) => {
        if (!Number.isFinite(globeX) || !Number.isFinite(globeY) || !Number.isFinite(globeZ)) {
            return false;
        }

        // Position snapshots store (ECF Y, ECF Z, ECF X), normalized by the equatorial radius.
        const deltaX = globeZ - observerX;
        const deltaY = globeX - observerY;
        const deltaZ = globeY - observerZ;

        const east = -sinLongitude * deltaX + cosLongitude * deltaY;
        const north =
            -sinLatitude * cosLongitude * deltaX -
            sinLatitude * sinLongitude * deltaY +
            cosLatitude * deltaZ;
        const up =
            cosLatitude * cosLongitude * deltaX +
            cosLatitude * sinLongitude * deltaY +
            sinLatitude * deltaZ;
        const horizontalRange = Math.hypot(east, north);
        if (horizontalRange ** 2 + up ** 2 < 1e-16) return false;

        result.east = east;
        result.north = north;
        result.up = up;
        result.horizontalRange = horizontalRange;
        return true;
    };
}

/**
 * Creates topocentric coordinates.
 */
export function createTopocentricCoordinates(): TopocentricCoordinates {
    return { east: 0, north: 0, up: 0, horizontalRange: 0 };
}

/**
 * Converts topocentric coordinates to polar plot coordinates.
 */
export function topocentricToPolar(coordinates: TopocentricCoordinates): PolarCoordinates {
    return {
        azimuthDegrees:
            (Math.atan2(coordinates.east, coordinates.north) * DEGREES_PER_RADIAN + 360) % 360,
        elevationDegrees:
            Math.atan2(coordinates.up, coordinates.horizontalRange) * DEGREES_PER_RADIAN
    };
}

/**
 * Project a topocentric vector without converting azimuth to degrees and back to radians.
 */
export function topocentricToPlotPoint(
    coordinates: TopocentricCoordinates,
    centerX: number,
    centerY: number,
    horizonRadius: number,
    result?: { x: number; y: number }
): PlotPoint {
    const elevationRadians = Math.atan2(coordinates.up, coordinates.horizontalRange);
    const elevationDegrees = elevationRadians * DEGREES_PER_RADIAN;
    const radius = horizonRadius * (1 - Math.max(0, Math.min(90, elevationDegrees)) / 90);
    const point = result ?? { x: centerX, y: centerY };
    if (coordinates.horizontalRange < 1e-8) {
        point.x = centerX;
        point.y = centerY;
        return point;
    }

    point.x = centerX + (coordinates.east / coordinates.horizontalRange) * radius;
    point.y = centerY - (coordinates.north / coordinates.horizontalRange) * radius;
    return point;
}

/**
 * Project zenith distance linearly so the horizon stays on the outer circle.
 */
export function polarToPlotPoint(
    azimuthDegrees: number,
    elevationDegrees: number,
    centerX: number,
    centerY: number,
    horizonRadius: number
): PlotPoint {
    const radius = horizonRadius * (1 - Math.max(0, Math.min(90, elevationDegrees)) / 90);
    const azimuth = (azimuthDegrees * Math.PI) / 180;
    return {
        x: centerX + Math.sin(azimuth) * radius,
        y: centerY - Math.cos(azimuth) * radius
    };
}

/**
 * Convert an already normalized inertial orbit sample to Earth-fixed coordinates.
 */
export function eciToEarthFixedGlobe(
    eciX: number,
    eciY: number,
    eciZ: number,
    timestamp: number
): { x: number; y: number; z: number } {
    const gmst = gstime(new Date(timestamp));
    const sinGmst = Math.sin(gmst);
    const cosGmst = Math.cos(gmst);

    return {
        x: -eciX * sinGmst + eciY * cosGmst,
        y: eciZ,
        z: eciX * cosGmst + eciY * sinGmst
    };
}
