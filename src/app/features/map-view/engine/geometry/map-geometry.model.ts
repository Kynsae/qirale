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
 * Describes the fill draw command contract.
 */
export interface FillDrawCommand {
    firstVertex: number;
    vertexCount: number;
    water: boolean;
}

/**
 * Describes the land meshes contract.
 */
export interface LandMeshes {
    globeSurface: Int16Array;
    globeFillCommands: FillDrawCommand[];
    mercatorSurface: Float32Array;
    mercatorFillCommands: FillDrawCommand[];
    countryBorderLines: Float32Array;
    countryBorderGeoLines: Int16Array;
}
