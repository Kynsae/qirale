/** CONSTANTS */
// Latitude clamp in degrees; this value projects to Mercator Y = ±π.
export const MERCATOR_MAX_LATITUDE = 85.0511287798066;

export function mercatorY(latitude: number): number {
    const clippedLatitude = Math.max(
        -MERCATOR_MAX_LATITUDE,
        Math.min(MERCATOR_MAX_LATITUDE, latitude)
    );
    const radians = (clippedLatitude * Math.PI) / 180;
    return Math.log(Math.tan(Math.PI / 4 + radians / 2));
}

export function latitudeFromMercatorY(y: number): number {
    return (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * (180 / Math.PI);
}

export function wrapLongitude(longitude: number): number {
    return ((((longitude + 180) % 360) + 360) % 360) - 180;
}
