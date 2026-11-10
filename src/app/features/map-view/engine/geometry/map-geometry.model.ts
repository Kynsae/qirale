export interface GeoPoint {
    longitude: number;
    latitude: number;
}

export interface LandPolygon {
    outer: GeoPoint[];
    holes: GeoPoint[][];
}

export interface FillDrawCommand {
    firstVertex: number;
    vertexCount: number;
    water: boolean;
}

export interface LandMeshes {
    globeSurface: Int16Array;
    globeFillCommands: FillDrawCommand[];
    mercatorSurface: Float32Array;
    mercatorFillCommands: FillDrawCommand[];
    countryBorderLines: Float32Array;
    countryBorderGeoLines: Int16Array;
}
