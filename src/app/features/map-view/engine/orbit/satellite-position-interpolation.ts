import { gstime } from "satellite.js";
import {
    SATELLITE_ORBIT_POSITION_STRIDE,
    SATELLITE_POSITION_SAMPLE_COUNT,
    SATELLITE_POSITION_SAMPLE_STRIDE,
    SATELLITE_SAMPLE_GLOBE_OFFSET,
    SATELLITE_SAMPLE_LONGITUDE_OFFSET,
    SATELLITE_SAMPLE_MERCATOR_Y_OFFSET,
    type SatelliteOrbit
} from "./satellite-position.model";

const EARTH_POLAR_RADIUS_RATIO = 6356.7523142 / 6378.137;
const TWO_PI = 2 * Math.PI;

export interface InterpolatedSatellitePosition {
    globeX: number;
    globeY: number;
    globeZ: number;
    longitude: number;
    mercatorY: number;
}

export function getSatellitePositionProgress(
    simulationTime: number,
    sampleTime: number,
    sampleDurationMs: number
): number {
    return Math.max((simulationTime - sampleTime) / Math.max(sampleDurationMs, 1), 0);
}

export function interpolateSatellitePosition(
    positions: Float32Array,
    offset: number,
    progress: number
): InterpolatedSatellitePosition {
    const sampleIntervals = SATELLITE_POSITION_SAMPLE_COUNT - 1;
    const sampleProgress = progress * sampleIntervals;
    const lastSample = SATELLITE_POSITION_SAMPLE_COUNT - 1;
    const lastSegment = lastSample - 1;
    let globeX: number;
    let globeY: number;
    let globeZ: number;
    let longitude: number;
    let mercatorY: number;

    if (progress > 1) {
        const previous = getGlobeSample(positions, offset, lastSample - 1);
        const end = getGlobeSample(positions, offset, lastSample);
        const previousRadius = length(previous);
        const endRadius = length(end);
        const previousDirection = normalize(previous, previousRadius);
        const endDirection = normalize(end, endRadius);
        const axisVector = cross(previousDirection, endDirection);
        const axis = normalize(axisVector, length(axisVector));
        const angle = Math.acos(clamp(dot(previousDirection, endDirection), -1, 1));
        const extraIntervals = sampleProgress - sampleIntervals;
        const rotatedDirection = rotateAroundAxis(
            endDirection,
            axis,
            wrapAngle(angle * extraIntervals)
        );
        const globePosition = normalize(rotatedDirection, length(rotatedDirection));
        const radialStep = Math.min(extraIntervals, 1);
        const radius = Math.max(
            earthSurfaceRadius(globePosition),
            endRadius + (endRadius - previousRadius) * radialStep
        );
        globeX = globePosition.x * radius;
        globeY = globePosition.y * radius;
        globeZ = globePosition.z * radius;

        longitude = extrapolateMapComponent(
            positions,
            offset,
            lastSample,
            SATELLITE_SAMPLE_LONGITUDE_OFFSET,
            extraIntervals
        );
        mercatorY = extrapolateMapComponent(
            positions,
            offset,
            lastSample,
            SATELLITE_SAMPLE_MERCATOR_Y_OFFSET,
            extraIntervals
        );
    } else {
        const segment = Math.min(Math.floor(sampleProgress), lastSegment);
        const segmentProgress = sampleProgress - segment;
        const start = getGlobeSample(positions, offset, segment);
        const end = getGlobeSample(positions, offset, segment + 1);
        const startRadius = length(start);
        const endRadius = length(end);
        const direction = slerp(
            normalize(start, startRadius),
            normalize(end, endRadius),
            segmentProgress
        );
        const radius = Math.max(
            earthSurfaceRadius(direction),
            startRadius + (endRadius - startRadius) * segmentProgress
        );
        globeX = direction.x * radius;
        globeY = direction.y * radius;
        globeZ = direction.z * radius;
        longitude = interpolateMapComponent(
            positions,
            offset,
            segment,
            segmentProgress,
            SATELLITE_SAMPLE_LONGITUDE_OFFSET
        );
        mercatorY = interpolateMapComponent(
            positions,
            offset,
            segment,
            segmentProgress,
            SATELLITE_SAMPLE_MERCATOR_Y_OFFSET
        );
    }

    return { globeX, globeY, globeZ, longitude, mercatorY };
}

/** Interpolate on the selected orbit's rendered segments so its marker stays on the line. */
export function interpolateSatelliteOrbitPosition(
    orbit: SatelliteOrbit,
    simulationTime: number
): InterpolatedSatellitePosition | null {
    const sampleCount = orbit.positions.length / SATELLITE_ORBIT_POSITION_STRIDE;
    if (sampleCount < 2 || orbit.durationMs <= 0) return null;

    const progress =
        clamp((simulationTime - orbit.sampleTime) / orbit.durationMs, 0, 1) * (sampleCount - 1);
    const segment = Math.min(Math.floor(progress), sampleCount - 2);
    const segmentProgress = progress - segment;
    const startOffset = segment * SATELLITE_ORBIT_POSITION_STRIDE;
    const endOffset = startOffset + SATELLITE_ORBIT_POSITION_STRIDE;
    const eciX = interpolateComponent(orbit.positions, startOffset, endOffset, 0, segmentProgress);
    const eciY = interpolateComponent(orbit.positions, startOffset, endOffset, 1, segmentProgress);
    const eciZ = interpolateComponent(orbit.positions, startOffset, endOffset, 2, segmentProgress);
    const longitude = interpolateComponent(
        orbit.positions,
        startOffset,
        endOffset,
        3,
        segmentProgress
    );
    const mercatorY = interpolateComponent(
        orbit.positions,
        startOffset,
        endOffset,
        4,
        segmentProgress
    );
    const gmst = gstime(new Date(simulationTime));
    const sinGmst = Math.sin(gmst);
    const cosGmst = Math.cos(gmst);

    return {
        globeX: -eciX * sinGmst + eciY * cosGmst,
        globeY: eciZ,
        globeZ: eciX * cosGmst + eciY * sinGmst,
        longitude,
        mercatorY
    };
}

function interpolateComponent(
    positions: Float32Array,
    startOffset: number,
    endOffset: number,
    componentOffset: number,
    progress: number
): number {
    const start = positions[startOffset + componentOffset];
    return start + (positions[endOffset + componentOffset] - start) * progress;
}

function interpolateMapComponent(
    positions: Float32Array,
    offset: number,
    segment: number,
    progress: number,
    componentOffset: number
): number {
    const startOffset = offset + segment * SATELLITE_POSITION_SAMPLE_STRIDE + componentOffset;
    const endOffset = startOffset + SATELLITE_POSITION_SAMPLE_STRIDE;
    return positions[startOffset] + (positions[endOffset] - positions[startOffset]) * progress;
}

function extrapolateMapComponent(
    positions: Float32Array,
    offset: number,
    endSample: number,
    componentOffset: number,
    extraIntervals: number
): number {
    const endOffset = offset + endSample * SATELLITE_POSITION_SAMPLE_STRIDE + componentOffset;
    const previousOffset = endOffset - SATELLITE_POSITION_SAMPLE_STRIDE;
    const value =
        positions[endOffset] + (positions[endOffset] - positions[previousOffset]) * extraIntervals;
    return componentOffset === SATELLITE_SAMPLE_LONGITUDE_OFFSET ? wrapAngle(value) : value;
}

function getGlobeSample(
    positions: Float32Array,
    offset: number,
    sample: number
): { x: number; y: number; z: number } {
    const sampleOffset = offset + sample * SATELLITE_POSITION_SAMPLE_STRIDE;
    return {
        x: positions[sampleOffset + SATELLITE_SAMPLE_GLOBE_OFFSET],
        y: positions[sampleOffset + SATELLITE_SAMPLE_GLOBE_OFFSET + 1],
        z: positions[sampleOffset + SATELLITE_SAMPLE_GLOBE_OFFSET + 2]
    };
}

function slerp(
    start: { x: number; y: number; z: number },
    end: { x: number; y: number; z: number },
    progress: number
): { x: number; y: number; z: number } {
    const cosine = clamp(dot(start, end), -1, 1);
    if (cosine > 0.9995) {
        const direction = {
            x: start.x + (end.x - start.x) * progress,
            y: start.y + (end.y - start.y) * progress,
            z: start.z + (end.z - start.z) * progress
        };
        return normalize(direction, length(direction));
    }

    const angle = Math.acos(cosine);
    const sine = Math.sin(angle);
    const startWeight = Math.sin((1 - progress) * angle) / sine;
    const endWeight = Math.sin(progress * angle) / sine;
    return {
        x: start.x * startWeight + end.x * endWeight,
        y: start.y * startWeight + end.y * endWeight,
        z: start.z * startWeight + end.z * endWeight
    };
}

function rotateAroundAxis(
    vector: { x: number; y: number; z: number },
    axis: { x: number; y: number; z: number },
    angle: number
): { x: number; y: number; z: number } {
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const axisCrossVector = cross(axis, vector);
    const axisProjection = dot(axis, vector) * (1 - cosine);
    return {
        x: vector.x * cosine + axisCrossVector.x * sine + axis.x * axisProjection,
        y: vector.y * cosine + axisCrossVector.y * sine + axis.y * axisProjection,
        z: vector.z * cosine + axisCrossVector.z * sine + axis.z * axisProjection
    };
}

function normalize(
    vector: { x: number; y: number; z: number },
    vectorLength: number
): {
    x: number;
    y: number;
    z: number;
} {
    if (vectorLength < 1e-8) return { x: 1, y: 0, z: 0 };
    return {
        x: vector.x / vectorLength,
        y: vector.y / vectorLength,
        z: vector.z / vectorLength
    };
}

function length(vector: { x: number; y: number; z: number }): number {
    return Math.hypot(vector.x, vector.y, vector.z);
}

function earthSurfaceRadius(direction: { x: number; y: number; z: number }): number {
    return (
        1 /
        Math.sqrt(
            direction.x ** 2 + direction.y ** 2 + direction.z ** 2 / EARTH_POLAR_RADIUS_RATIO ** 2
        )
    );
}

function dot(
    left: { x: number; y: number; z: number },
    right: { x: number; y: number; z: number }
): number {
    return left.x * right.x + left.y * right.y + left.z * right.z;
}

function cross(
    left: { x: number; y: number; z: number },
    right: { x: number; y: number; z: number }
): { x: number; y: number; z: number } {
    return {
        x: left.y * right.z - left.z * right.y,
        y: left.z * right.x - left.x * right.z,
        z: left.x * right.y - left.y * right.x
    };
}

function wrapAngle(angle: number): number {
    return ((((angle + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;
}

function clamp(value: number, minimum: number, maximum: number): number {
    return Math.max(minimum, Math.min(maximum, value));
}
