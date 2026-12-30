/**
 * Describes the geo point contract.
 */
export interface GeoPoint {
    longitude: number;
    latitude: number;
}

/**
 * Describes the land polygon contract.
 */
export interface LandPolygon {
    outer: GeoPoint[];
    holes: GeoPoint[][];
}

/**
 * Describes the land meshes contract.
 */
export interface LandMeshes {
    globeSurface: Int16Array;
    mercatorSurface: Float32Array;
    countryBorderLines: Float32Array;
    countryBorderGeoLines: Int16Array;
}
