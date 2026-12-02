/**
 * CONSTANTS
 */
// Latitude clamp in degrees; this value projects to Mercator Y = ±π.
/**
 * Provides the value value.
 */
export const MERCATOR_MAX_LATITUDE = 85.0511287798066;
const WGS84_SEMI_MAJOR_AXIS_KM = 6378.137;
const WGS84_SEMI_MINOR_AXIS_KM = 6356.7523142;
const WGS84_FIRST_ECCENTRICITY_SQUARED =
    1 -
    (WGS84_SEMI_MINOR_AXIS_KM * WGS84_SEMI_MINOR_AXIS_KM) /
        (WGS84_SEMI_MAJOR_AXIS_KM * WGS84_SEMI_MAJOR_AXIS_KM);
const WGS84_SECOND_ECCENTRICITY_SQUARED =
    (WGS84_SEMI_MAJOR_AXIS_KM * WGS84_SEMI_MAJOR_AXIS_KM -
        WGS84_SEMI_MINOR_AXIS_KM * WGS84_SEMI_MINOR_AXIS_KM) /
    (WGS84_SEMI_MINOR_AXIS_KM * WGS84_SEMI_MINOR_AXIS_KM);

/**
 * Describes the mercator coordinates contract.
 */
export interface MercatorCoordinates {
    longitude: number;
    mercatorY: number;
}

/**
 * Project an Earth-fixed position (km) into the map's radian longitude and Mercator units.
 */
export function earthFixedToMercator(x: number, y: number, z: number): MercatorCoordinates {
    const horizontalRadius = Math.hypot(x, y);
    const theta = Math.atan2(
        z * WGS84_SEMI_MAJOR_AXIS_KM,
        horizontalRadius * WGS84_SEMI_MINOR_AXIS_KM
    );
    const sinTheta = Math.sin(theta);
    const cosTheta = Math.cos(theta);
    const latitude = Math.atan2(
        z + WGS84_SECOND_ECCENTRICITY_SQUARED * WGS84_SEMI_MINOR_AXIS_KM * sinTheta ** 3,
        horizontalRadius -
            WGS84_FIRST_ECCENTRICITY_SQUARED * WGS84_SEMI_MAJOR_AXIS_KM * cosTheta ** 3
    );

    return {
        longitude: Math.atan2(y, x),
        mercatorY: mercatorY((latitude * 180) / Math.PI)
    };
}

/**
 * Converts latitude to its Mercator y coordinate.
 */
export function mercatorY(latitude: number): number {
    const clippedLatitude = Math.max(
        -MERCATOR_MAX_LATITUDE,
        Math.min(MERCATOR_MAX_LATITUDE, latitude)
    );
    const radians = (clippedLatitude * Math.PI) / 180;
    return Math.log(Math.tan(Math.PI / 4 + radians / 2));
}

/**
 * Converts a Mercator y coordinate to latitude.
 */
export function latitudeFromMercatorY(y: number): number {
    return (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * (180 / Math.PI);
}

/**
 * Wraps longitude into the standard range.
 */
export function wrapLongitude(longitude: number): number {
    return ((((longitude + 180) % 360) + 360) % 360) - 180;
}
