import { gstime } from "satellite.js";
import {
    SATELLITE_ORBIT_POSITION_STRIDE,
    SATELLITE_POSITION_MERCATOR_OFFSET,
    SATELLITE_POSITION_SAMPLE_COUNT,
    SATELLITE_POSITION_SAMPLE_STRIDE,
    type SatelliteOrbit
} from "./satellite-position.model";

const EARTH_POLAR_RADIUS_RATIO = 6356.7523142 / 6378.137;
const TWO_PI = 2 * Math.PI;

/**
 * Describes the interpolated satellite position contract.
 */
export interface InterpolatedSatellitePosition {
    globeX: number;
    globeY: number;
    globeZ: number;
    longitude: number;
    mercatorY: number;
}

/**
 * Describes the interpolated globe position contract.
 */
export interface InterpolatedGlobePosition {
    x: number;
    y: number;
    z: number;
}

/**
 * Returns satellite position progress.
 * @param simulationTime - Time used by this operation.
 * @param sampleTime - Time used by this operation.
 */
export function getSatellitePositionProgress(
    simulationTime: number,
    sampleTime: number,
    sampleDurationMs: number
): number {
    return Math.max((simulationTime - sampleTime) / Math.max(sampleDurationMs, 1), 0);
}

/**
 * Interpolates satellite position.
 */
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
            "longitude",
            extraIntervals
        );
        mercatorY = extrapolateMapComponent(
            positions,
            offset,
            lastSample,
            "mercatorY",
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
            "longitude"
        );
        mercatorY = interpolateMapComponent(
            positions,
            offset,
            segment,
            segmentProgress,
            "mercatorY"
        );
    }

    return { globeX, globeY, globeZ, longitude, mercatorY };
}

/**
 * Interpolates only the globe position for consumers that do not need map coordinates.
 */
export function interpolateSatelliteGlobePosition(
    positions: Float32Array,
    offset: number,
    progress: number,
    result: InterpolatedGlobePosition = { x: 0, y: 0, z: 0 }
): InterpolatedGlobePosition {
    const sampleIntervals = SATELLITE_POSITION_SAMPLE_COUNT - 1;
    const sampleProgress = progress * sampleIntervals;
    const lastSample = SATELLITE_POSITION_SAMPLE_COUNT - 1;
    const lastSegment = lastSample - 1;

    if (progress > 1) {
        const previousOffset = offset + (lastSample - 1) * SATELLITE_POSITION_SAMPLE_STRIDE;
        const endOffset = offset + lastSample * SATELLITE_POSITION_SAMPLE_STRIDE;
        const previousX = positions[previousOffset];
        const previousY = positions[previousOffset + 1];
        const previousZ = positions[previousOffset + 2];
        const endX = positions[endOffset];
        const endY = positions[endOffset + 1];
        const endZ = positions[endOffset + 2];
        const previousRadius = Math.hypot(previousX, previousY, previousZ);
        const endRadius = Math.hypot(endX, endY, endZ);
        const previousDirectionX = previousX / previousRadius;
        const previousDirectionY = previousY / previousRadius;
        const previousDirectionZ = previousZ / previousRadius;
        const endDirectionX = endX / endRadius;
        const endDirectionY = endY / endRadius;
        const endDirectionZ = endZ / endRadius;
        let axisX = previousDirectionY * endDirectionZ - previousDirectionZ * endDirectionY;
        let axisY = previousDirectionZ * endDirectionX - previousDirectionX * endDirectionZ;
        let axisZ = previousDirectionX * endDirectionY - previousDirectionY * endDirectionX;
        const axisLength = Math.hypot(axisX, axisY, axisZ);
        if (axisLength < 1e-8) {
            axisX = 1;
            axisY = 0;
            axisZ = 0;
        } else {
            axisX /= axisLength;
            axisY /= axisLength;
            axisZ /= axisLength;
        }
        const cosineAngle = clamp(
            previousDirectionX * endDirectionX +
                previousDirectionY * endDirectionY +
                previousDirectionZ * endDirectionZ,
            -1,
            1
        );
        const angle = Math.acos(cosineAngle);
        const extraIntervals = sampleProgress - sampleIntervals;
        const rotationAngle = wrapAngle(angle * extraIntervals);
        const cosine = Math.cos(rotationAngle);
        const sine = Math.sin(rotationAngle);
        const axisCrossEndX = axisY * endDirectionZ - axisZ * endDirectionY;
        const axisCrossEndY = axisZ * endDirectionX - axisX * endDirectionZ;
        const axisCrossEndZ = axisX * endDirectionY - axisY * endDirectionX;
        const axisProjection =
            (axisX * endDirectionX + axisY * endDirectionY + axisZ * endDirectionZ) * (1 - cosine);
        let directionX = endDirectionX * cosine + axisCrossEndX * sine + axisX * axisProjection;
        let directionY = endDirectionY * cosine + axisCrossEndY * sine + axisY * axisProjection;
        let directionZ = endDirectionZ * cosine + axisCrossEndZ * sine + axisZ * axisProjection;
        const directionLength = Math.hypot(directionX, directionY, directionZ);
        if (directionLength < 1e-8) {
            directionX = 1;
            directionY = 0;
            directionZ = 0;
        } else {
            directionX /= directionLength;
            directionY /= directionLength;
            directionZ /= directionLength;
        }
        const radialStep = Math.min(extraIntervals, 1);
        const radius = Math.max(
            earthSurfaceRadiusComponents(directionX, directionY, directionZ),
            endRadius + (endRadius - previousRadius) * radialStep
        );
        result.x = directionX * radius;
        result.y = directionY * radius;
        result.z = directionZ * radius;
        return result;
    }

    const segment = Math.min(Math.floor(sampleProgress), lastSegment);
    const segmentProgress = sampleProgress - segment;
    const startOffset = offset + segment * SATELLITE_POSITION_SAMPLE_STRIDE;
    const endOffset = startOffset + SATELLITE_POSITION_SAMPLE_STRIDE;
    const startX = positions[startOffset];
    const startY = positions[startOffset + 1];
    const startZ = positions[startOffset + 2];
    const endX = positions[endOffset];
    const endY = positions[endOffset + 1];
    const endZ = positions[endOffset + 2];
    const startRadius = Math.hypot(startX, startY, startZ);
    const endRadius = Math.hypot(endX, endY, endZ);
    const startDirectionX = startX / startRadius;
    const startDirectionY = startY / startRadius;
    const startDirectionZ = startZ / startRadius;
    const endDirectionX = endX / endRadius;
    const endDirectionY = endY / endRadius;
    const endDirectionZ = endZ / endRadius;
    const cosine = clamp(
        startDirectionX * endDirectionX +
            startDirectionY * endDirectionY +
            startDirectionZ * endDirectionZ,
        -1,
        1
    );
    let directionX: number;
    let directionY: number;
    let directionZ: number;
    if (cosine > 0.9995) {
        directionX = startDirectionX + (endDirectionX - startDirectionX) * segmentProgress;
        directionY = startDirectionY + (endDirectionY - startDirectionY) * segmentProgress;
        directionZ = startDirectionZ + (endDirectionZ - startDirectionZ) * segmentProgress;
        const directionLength = Math.hypot(directionX, directionY, directionZ);
        directionX /= directionLength;
        directionY /= directionLength;
        directionZ /= directionLength;
    } else {
        const angle = Math.acos(cosine);
        const sine = Math.sin(angle);
        const startWeight = Math.sin((1 - segmentProgress) * angle) / sine;
        const endWeight = Math.sin(segmentProgress * angle) / sine;
        directionX = startDirectionX * startWeight + endDirectionX * endWeight;
        directionY = startDirectionY * startWeight + endDirectionY * endWeight;
        directionZ = startDirectionZ * startWeight + endDirectionZ * endWeight;
    }
    const radius = Math.max(
        earthSurfaceRadiusComponents(directionX, directionY, directionZ),
        startRadius + (endRadius - startRadius) * segmentProgress
    );
    result.x = directionX * radius;
    result.y = directionY * radius;
    result.z = directionZ * radius;
    return result;
}

/**
 * Interpolate on the selected orbit's rendered segments so its marker stays on the line.
 */
export function interpolateSatelliteOrbitPosition(
    orbit: SatelliteOrbit,
    simulationTime: number,
    result?: InterpolatedSatellitePosition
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

    const position = result ?? {
        globeX: 0,
        globeY: 0,
        globeZ: 0,
        longitude: 0,
        mercatorY: 0
    };
    position.globeX = -eciX * sinGmst + eciY * cosGmst;
    position.globeY = eciZ;
    position.globeZ = eciX * cosGmst + eciY * sinGmst;
    // Orbit samples stay unwrapped for drawing a continuous line; point overlays need a
    // canonical longitude so the map's world-copy offsets can place them at every zoom.
    position.longitude = wrapLongitudeRadians(longitude);
    position.mercatorY = mercatorY;
    return position;
}

/**
 * Wraps longitude into the standard radian range.
 */
function wrapLongitudeRadians(longitude: number): number {
    return ((((longitude + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;
}

/**
 * Interpolates component.
 */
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

/**
 * Interpolates map component.
 */
function interpolateMapComponent(
    positions: Float32Array,
    offset: number,
    segment: number,
    progress: number,
    component: "longitude" | "mercatorY"
): number {
    const start = getMapSampleComponent(positions, offset, segment, component);
    const end = getMapSampleComponent(positions, offset, segment + 1, component);
    return start + (end - start) * progress;
}

/**
 * Extrapolates a map coordinate component over the requested time interval.
 */
function extrapolateMapComponent(
    positions: Float32Array,
    offset: number,
    endSample: number,
    component: "longitude" | "mercatorY",
    extraIntervals: number
): number {
    const end = getMapSampleComponent(positions, offset, endSample, component);
    const previous = getMapSampleComponent(positions, offset, endSample - 1, component);
    const value = end + (end - previous) * extraIntervals;
    return component === "longitude" ? wrapAngle(value) : value;
}

/**
 * Returns map sample component.
 */
function getMapSampleComponent(
    positions: Float32Array,
    offset: number,
    sample: number,
    component: "longitude" | "mercatorY"
): number {
    if (component === "longitude") {
        return positions[offset + sample * SATELLITE_POSITION_SAMPLE_STRIDE + 3];
    }
    return positions[offset + SATELLITE_POSITION_MERCATOR_OFFSET + sample];
}

/**
 * Returns globe sample.
 */
function getGlobeSample(
    positions: Float32Array,
    offset: number,
    sample: number
): { x: number; y: number; z: number } {
    const sampleOffset = offset + sample * SATELLITE_POSITION_SAMPLE_STRIDE;
    return {
        x: positions[sampleOffset],
        y: positions[sampleOffset + 1],
        z: positions[sampleOffset + 2]
    };
}

/**
 * Interpolates between two unit vectors along the shortest spherical path.
 */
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

/**
 * Rotates around axis.
 */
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

/**
 * Normalizes a vector to unit length.
 */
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

/**
 * Returns the length of a vector.
 */
function length(vector: { x: number; y: number; z: number }): number {
    return Math.hypot(vector.x, vector.y, vector.z);
}

/**
 * Returns Earth surface radius at the supplied latitude.
 */
function earthSurfaceRadius(direction: { x: number; y: number; z: number }): number {
    return earthSurfaceRadiusComponents(direction.x, direction.y, direction.z);
}

/**
 * Returns the Earth radius components used for the requested latitude.
 */
function earthSurfaceRadiusComponents(x: number, y: number, z: number): number {
    return 1 / Math.sqrt(x ** 2 + y ** 2 + z ** 2 / EARTH_POLAR_RADIUS_RATIO ** 2);
}

/**
 * Returns the dot product of two vectors.
 */
function dot(
    left: { x: number; y: number; z: number },
    right: { x: number; y: number; z: number }
): number {
    return left.x * right.x + left.y * right.y + left.z * right.z;
}

/**
 * Returns the cross product of two vectors.
 */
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

/**
 * Wraps an angle into the standard radian range.
 */
function wrapAngle(angle: number): number {
    return ((((angle + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;
}

/**
 * Clamps a value between its minimum and maximum bounds.
 * @param value - Value to use for this operation.
 */
function clamp(value: number, minimum: number, maximum: number): number {
    return Math.max(minimum, Math.min(maximum, value));
}
