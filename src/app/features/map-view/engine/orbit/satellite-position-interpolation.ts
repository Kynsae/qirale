import {
    SATELLITE_GLOBE_END_OFFSET,
    SATELLITE_GLOBE_END_TANGENT_OFFSET,
    SATELLITE_GLOBE_START_OFFSET,
    SATELLITE_GLOBE_START_TANGENT_OFFSET,
    SATELLITE_MAP_END_OFFSET,
    SATELLITE_MAP_END_TANGENT_OFFSET,
    SATELLITE_MAP_START_OFFSET,
    SATELLITE_MAP_START_TANGENT_OFFSET
} from "./satellite-position.model";

/** Return a timestamp that stays comparable between the worker and window clocks. */
export function getMonotonicTimestamp(): number {
    return performance.timeOrigin + performance.now();
}

export interface InterpolatedSatellitePosition {
    globeX: number;
    globeY: number;
    globeZ: number;
    longitude: number;
    mercatorY: number;
}

export function interpolateSatellitePosition(
    positions: Float32Array,
    offset: number,
    progress: number
): InterpolatedSatellitePosition {
    return {
        globeX: interpolateSatellitePositionComponent(
            positions,
            offset,
            progress,
            SATELLITE_GLOBE_START_OFFSET,
            SATELLITE_GLOBE_START_TANGENT_OFFSET,
            SATELLITE_GLOBE_END_OFFSET,
            SATELLITE_GLOBE_END_TANGENT_OFFSET
        ),
        globeY: interpolateSatellitePositionComponent(
            positions,
            offset,
            progress,
            SATELLITE_GLOBE_START_OFFSET + 1,
            SATELLITE_GLOBE_START_TANGENT_OFFSET + 1,
            SATELLITE_GLOBE_END_OFFSET + 1,
            SATELLITE_GLOBE_END_TANGENT_OFFSET + 1
        ),
        globeZ: interpolateSatellitePositionComponent(
            positions,
            offset,
            progress,
            SATELLITE_GLOBE_START_OFFSET + 2,
            SATELLITE_GLOBE_START_TANGENT_OFFSET + 2,
            SATELLITE_GLOBE_END_OFFSET + 2,
            SATELLITE_GLOBE_END_TANGENT_OFFSET + 2
        ),
        longitude: interpolateSatellitePositionComponent(
            positions,
            offset,
            progress,
            SATELLITE_MAP_START_OFFSET,
            SATELLITE_MAP_START_TANGENT_OFFSET,
            SATELLITE_MAP_END_OFFSET,
            SATELLITE_MAP_END_TANGENT_OFFSET
        ),
        mercatorY: interpolateSatellitePositionComponent(
            positions,
            offset,
            progress,
            SATELLITE_MAP_START_OFFSET + 1,
            SATELLITE_MAP_START_TANGENT_OFFSET + 1,
            SATELLITE_MAP_END_OFFSET + 1,
            SATELLITE_MAP_END_TANGENT_OFFSET + 1
        )
    };
}

/** Evaluate one projected coordinate using endpoint positions and time-scaled tangents. */
export function interpolateSatellitePositionComponent(
    positions: Float32Array,
    offset: number,
    progress: number,
    startOffset: number,
    startTangentOffset: number,
    endOffset: number,
    endTangentOffset: number
): number {
    const progressSquared = progress * progress;
    const progressCubed = progressSquared * progress;
    const startWeight = 2 * progressCubed - 3 * progressSquared + 1;
    const startTangentWeight = progressCubed - 2 * progressSquared + progress;
    const endWeight = -2 * progressCubed + 3 * progressSquared;
    const endTangentWeight = progressCubed - progressSquared;

    return (
        startWeight * positions[offset + startOffset] +
        startTangentWeight * positions[offset + startTangentOffset] +
        endWeight * positions[offset + endOffset] +
        endTangentWeight * positions[offset + endTangentOffset]
    );
}
