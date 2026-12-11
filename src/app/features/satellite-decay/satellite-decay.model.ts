import type { GPSCoordinates } from "../../core/models/geo/gps-coordinates.model";

export interface SatelliteDecayPrediction {
    readonly satelliteId: string;
    /** Simulated UTC time when the descending 120 km altitude threshold is crossed. */
    readonly crossingTime: number;
    /** Earth-fixed location of the predicted threshold crossing. */
    readonly impactCenter: GPSCoordinates;
    /** Inertial position at the predicted threshold crossing, in kilometres. */
    readonly impactPositionEciKm: readonly [number, number, number];
    /** Forward end of the illustrative along-track area, or null when track direction is unknown. */
    readonly impactCorridorEnd: GPSCoordinates | null;
    /** Center of the full corridor bounds, used to keep the impact-area label centered. */
    readonly impactCorridorLabelCenter: GPSCoordinates | null;
}

export interface SatelliteDecayWorkerRequest {
    readonly type: "predict";
    readonly requestId: number;
    readonly satelliteId: string;
    readonly calculationHorizonMs: number;
    readonly orbitalElements: Float64Array;
}

export interface SatelliteDecayWorkerResponse {
    readonly type: "prediction";
    readonly requestId: number;
    readonly prediction: SatelliteDecayPrediction | null;
}

export const SATELLITE_DECAY_ALTITUDE_KM = 120;
export const SATELLITE_DECAY_CALCULATION_HORIZON_MS = 5 * 365 * 24 * 60 * 60 * 1000;
export const SATELLITE_DECAY_AREA_RADIUS_KM = 900;
export const SATELLITE_DECAY_OUTLINE_OFFSET_KM = 400;
export const SATELLITE_DECAY_CORRIDOR_CENTER_OFFSET_KM = 2900;
export const SATELLITE_DECAY_AREA_END_RADIUS_MULTIPLIER = 2;
