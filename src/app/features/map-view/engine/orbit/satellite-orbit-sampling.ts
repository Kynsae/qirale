import { constants, eciToEcf, gstime, propagate, type SatRec } from "satellite.js";
import { earthFixedToMercator } from "../geometry/projection";
import {
    SATELLITE_ORBIT_POSITION_STRIDE,
    type SatelliteOrbitBatch
} from "./satellite-position.model";

// The renderer requires at least two samples to create an orbit path.
const MIN_SAMPLES_PER_REVOLUTION = 2;
// Safety limit for pathological orbital elements; the chord-error target is best-effort above it.
const MAX_SAMPLES_PER_REVOLUTION = 120;
// Target maximum path chord error, measured in Earth radii.
const MAX_CHORD_DEVIATION_EARTH_RADII = 0.014;
// Orbit slots in the first, smaller batch sent to the renderer.
const FIRST_BATCH_CAPACITY = 512;
// Orbit slots in each batch after the first one.
const BATCH_CAPACITY = 1024;
// Maximum packed position vertices in one transferable batch.
const MAX_BATCH_POSITION_COUNT = 76_536;
// Maximum sampling work units before yielding control to other worker tasks.
const SAMPLE_YIELD_BUDGET = 2048;
// Maximum elapsed time between worker yields, in milliseconds.
const SAMPLE_YIELD_DURATION_MS = 100;
// Radians in one full revolution.
const TWO_PI = 2 * Math.PI;

type OrbitVector = { x: number; y: number; z: number };

export interface OrbitBatchBuildOptions {
    catalogRecordIndices: readonly number[];
    records: readonly (SatRec | null)[];
    buildId: number;
    sampleTime: number;
    isCurrent: () => boolean;
    yieldTurn: () => Promise<void>;
    postBatch: (batch: SatelliteOrbitBatch) => void;
}

/** Builds catalog paths from one current SGP4 state and its osculating Keplerian ellipse. */
export async function buildSatelliteOrbitBatches(
    options: OrbitBatchBuildOptions
): Promise<{ batchCount: number } | null> {
    const {
        catalogRecordIndices,
        records,
        buildId,
        sampleTime,
        isCurrent,
        yieldTurn,
        postBatch: sendBatch
    } = options;
    const positionStride = SATELLITE_ORBIT_POSITION_STRIDE;
    let batchCapacity = FIRST_BATCH_CAPACITY;
    let positions = new Float32Array(
        batchCapacity * MIN_SAMPLES_PER_REVOLUTION * positionStride
    );
    let catalogIndices = new Uint32Array(batchCapacity);
    let orbitSampleOffsets = new Uint32Array(batchCapacity);
    let orbitSampleCounts = new Uint16Array(batchCapacity);
    let orbitCount = 0;
    let positionCount = 0;
    let batchIndex = 0;
    let chunkMinimumLongitude = Number.POSITIVE_INFINITY;
    let chunkMaximumLongitude = Number.NEGATIVE_INFINITY;
    let sampleWorkSinceYield = 0;
    let lastYieldTime = performance.now();

    const ensurePositionCapacity = (requiredVertexCount: number): void => {
        const currentVertexCapacity = positions.length / positionStride;
        if (requiredVertexCount <= currentVertexCapacity) return;

        const maximumVertexCapacity = Math.min(
            batchCapacity * MAX_SAMPLES_PER_REVOLUTION,
            MAX_BATCH_POSITION_COUNT
        );
        if (requiredVertexCount > maximumVertexCapacity) {
            throw new RangeError("Satellite orbit batch exceeded its sample capacity.");
        }
        const nextVertexCapacity = Math.min(
            maximumVertexCapacity,
            Math.max(requiredVertexCount, currentVertexCapacity * 2)
        );
        const expandedPositions = new Float32Array(nextVertexCapacity * positionStride);
        expandedPositions.set(positions.subarray(0, positionCount * positionStride));
        positions = expandedPositions;
    };

    const postBatch = (): void => {
        const batch: SatelliteOrbitBatch = {
            buildId,
            batchIndex,
            sampleTime,
            minLongitude: Number.isFinite(chunkMinimumLongitude) ? chunkMinimumLongitude : 0,
            maxLongitude: Number.isFinite(chunkMaximumLongitude) ? chunkMaximumLongitude : 0,
            catalogIndices: catalogIndices.slice(0, orbitCount),
            orbitSampleOffsets: orbitSampleOffsets.slice(0, orbitCount),
            orbitSampleCounts: orbitSampleCounts.slice(0, orbitCount),
            positions: positions.slice(0, positionCount * positionStride)
        };
        sendBatch(batch);
        batchIndex += 1;
        batchCapacity = BATCH_CAPACITY;
        positions = new Float32Array(
            batchCapacity * MIN_SAMPLES_PER_REVOLUTION * positionStride
        );
        catalogIndices = new Uint32Array(batchCapacity);
        orbitSampleOffsets = new Uint32Array(batchCapacity);
        orbitSampleCounts = new Uint16Array(batchCapacity);
        orbitCount = 0;
        positionCount = 0;
        chunkMinimumLongitude = Number.POSITIVE_INFINITY;
        chunkMaximumLongitude = Number.NEGATIVE_INFINITY;
    };

    const yieldAndCheck = async (): Promise<boolean> => {
        await yieldTurn();
        sampleWorkSinceYield = 0;
        lastYieldTime = performance.now();
        return isCurrent();
    };

    for (let recordIndex = 0; recordIndex < catalogRecordIndices.length; recordIndex += 1) {
        if (!isCurrent()) return null;

        const catalogIndex = catalogRecordIndices[recordIndex];
        const record = records[catalogIndex];
        if (!record || !Number.isFinite(record.no) || record.no <= 0) continue;

        const periodMs = (TWO_PI / record.no) * 60_000;
        if (!Number.isFinite(periodMs) || periodMs <= 0) continue;
        const orbitRecord: SatRec = { ...record };
        const currentState = propagate(orbitRecord, new Date(sampleTime), {
            communityDecayCheckEnabled: true
        });
        sampleWorkSinceYield += 1;
        if (
            sampleWorkSinceYield >= SAMPLE_YIELD_BUDGET ||
            performance.now() - lastYieldTime >= SAMPLE_YIELD_DURATION_MS
        ) {
            if (!(await yieldAndCheck())) return null;
        }
        if (!currentState?.position || !currentState.velocity) continue;

        const osculatingOrbit = createOsculatingOrbit(currentState.position, currentState.velocity);
        if (!osculatingOrbit) continue;
        const sampleCountForOrbit = getOrbitSampleCount(
            osculatingOrbit.semiMajorAxisKm / constants.earthRadius,
            osculatingOrbit.eccentricity
        );
        if (
            orbitCount === batchCapacity ||
            (orbitCount > 0 && positionCount + sampleCountForOrbit > MAX_BATCH_POSITION_COUNT)
        ) {
            postBatch();
            if (!(await yieldAndCheck())) return null;
        }
        ensurePositionCapacity(positionCount + sampleCountForOrbit);

        const orbitStartTime = sampleTime - periodMs / 2;
        const orbitSampleOffset = positionCount;
        const date = new Date(orbitStartTime);
        const startTrueAnomaly = getTrueAnomalyFromEccentricAnomaly(
            osculatingOrbit.startEccentricAnomaly,
            osculatingOrbit.eccentricity
        );
        let previousEccentricAnomaly = osculatingOrbit.startEccentricAnomaly;
        let previousLongitude: number | null = null;
        let sampleCount = 0;
        let pathMinimumLongitude = Number.POSITIVE_INFINITY;
        let pathMaximumLongitude = Number.NEGATIVE_INFINITY;

        for (let sample = 0; sample < sampleCountForOrbit; sample += 1) {
            let eccentricAnomaly: number;
            if (sample === 0) {
                eccentricAnomaly = osculatingOrbit.startEccentricAnomaly;
            } else if (sample === sampleCountForOrbit - 1) {
                eccentricAnomaly = osculatingOrbit.startEccentricAnomaly + TWO_PI;
            } else {
                const sampleProgress = sample / (sampleCountForOrbit - 1);
                const trueAnomaly = startTrueAnomaly + TWO_PI * sampleProgress;
                eccentricAnomaly = getEccentricAnomalyFromTrueAnomaly(
                    trueAnomaly,
                    osculatingOrbit.eccentricity
                );
                while (eccentricAnomaly < previousEccentricAnomaly) {
                    eccentricAnomaly += TWO_PI;
                }
            }
            previousEccentricAnomaly = eccentricAnomaly;
            const meanAnomaly =
                eccentricAnomaly -
                osculatingOrbit.eccentricity * Math.sin(eccentricAnomaly);
            date.setTime(
                orbitStartTime +
                    ((meanAnomaly - osculatingOrbit.startMeanAnomaly) * periodMs) / TWO_PI
            );
            sampleWorkSinceYield += 1;
            if (
                sampleWorkSinceYield >= SAMPLE_YIELD_BUDGET ||
                performance.now() - lastYieldTime >= SAMPLE_YIELD_DURATION_MS
            ) {
                if (!(await yieldAndCheck())) return null;
            }

            const cosineEccentricAnomaly = Math.cos(eccentricAnomaly);
            const sineEccentricAnomaly = Math.sin(eccentricAnomaly);
            const perifocalX =
                osculatingOrbit.semiMajorAxisKm *
                (cosineEccentricAnomaly - osculatingOrbit.eccentricity);
            const perifocalY =
                osculatingOrbit.semiMajorAxisKm *
                Math.sqrt(1 - osculatingOrbit.eccentricity ** 2) *
                sineEccentricAnomaly;
            const position = {
                x:
                    osculatingOrbit.periapsisAxis.x * perifocalX +
                    osculatingOrbit.transverseAxis.x * perifocalY,
                y:
                    osculatingOrbit.periapsisAxis.y * perifocalX +
                    osculatingOrbit.transverseAxis.y * perifocalY,
                z:
                    osculatingOrbit.periapsisAxis.z * perifocalX +
                    osculatingOrbit.transverseAxis.z * perifocalY
            };

            const earthFixed = eciToEcf(position, gstime(date));
            const mapPosition = earthFixedToMercator(earthFixed.x, earthFixed.y, earthFixed.z);
            let longitude = mapPosition.longitude;
            if (previousLongitude !== null) {
                while (longitude - previousLongitude > Math.PI) longitude -= TWO_PI;
                while (longitude - previousLongitude < -Math.PI) longitude += TWO_PI;
            }

            const eciX = position.x / constants.earthRadius;
            const eciY = position.y / constants.earthRadius;
            const eciZ = position.z / constants.earthRadius;
            const offset = (orbitSampleOffset + sample) * positionStride;
            if (
                !Number.isFinite(eciX) ||
                !Number.isFinite(eciY) ||
                !Number.isFinite(eciZ) ||
                !Number.isFinite(longitude) ||
                !Number.isFinite(mapPosition.mercatorY)
            ) {
                break;
            }

            positions[offset] = eciX;
            positions[offset + 1] = eciY;
            positions[offset + 2] = eciZ;
            positions[offset + 3] = longitude;
            positions[offset + 4] = mapPosition.mercatorY;
            pathMinimumLongitude = Math.min(pathMinimumLongitude, longitude);
            pathMaximumLongitude = Math.max(pathMaximumLongitude, longitude);
            previousLongitude = longitude;
            sampleCount += 1;
        }

        if (sampleCount === sampleCountForOrbit) {
            catalogIndices[orbitCount] = catalogIndex;
            orbitSampleOffsets[orbitCount] = orbitSampleOffset;
            orbitSampleCounts[orbitCount] = sampleCountForOrbit;
            orbitCount += 1;
            positionCount += sampleCountForOrbit;
            chunkMinimumLongitude = Math.min(chunkMinimumLongitude, pathMinimumLongitude);
            chunkMaximumLongitude = Math.max(chunkMaximumLongitude, pathMaximumLongitude);
        }

        if (orbitCount === batchCapacity) {
            postBatch();
            if (!(await yieldAndCheck())) return null;
        }
    }

    if (!isCurrent()) return null;
    if (orbitCount > 0 || batchIndex === 0) postBatch();

    return { batchCount: batchIndex };
}

function getOrbitSampleCount(semiMajorAxisEarthRadii: number, eccentricity: number): number {
    if (
        !Number.isFinite(semiMajorAxisEarthRadii) ||
        semiMajorAxisEarthRadii <= 0 ||
        !Number.isFinite(eccentricity)
    ) {
        return MIN_SAMPLES_PER_REVOLUTION;
    }

    // For equal-true-anomaly samples, this bounds the ellipse's chord-error curvature term.
    const boundedEccentricity = Math.max(0, Math.min(eccentricity, 0.9999));
    const curvatureScale =
        (semiMajorAxisEarthRadii * (1 + boundedEccentricity)) / (1 - boundedEccentricity);
    const requiredSegments = Math.ceil(
        TWO_PI * Math.sqrt(curvatureScale / (8 * MAX_CHORD_DEVIATION_EARTH_RADII))
    );
    return Math.max(
        MIN_SAMPLES_PER_REVOLUTION,
        Math.min(MAX_SAMPLES_PER_REVOLUTION, requiredSegments + 1)
    );
}

interface OsculatingOrbit {
    semiMajorAxisKm: number;
    eccentricity: number;
    periapsisAxis: OrbitVector;
    transverseAxis: OrbitVector;
    startEccentricAnomaly: number;
    startMeanAnomaly: number;
}

/** Derives a two-body orbit frame from one current SGP4 state. */
function createOsculatingOrbit(
    position: OrbitVector,
    velocity: OrbitVector
): OsculatingOrbit | null {
    const { x: rx, y: ry, z: rz } = position;
    const { x: vx, y: vy, z: vz } = velocity;
    const radius = Math.hypot(rx, ry, rz);
    const speed = Math.hypot(vx, vy, vz);
    if (!Number.isFinite(radius) || radius <= 0 || !Number.isFinite(speed) || speed <= 0) {
        return null;
    }

    const angularMomentum = {
        x: ry * vz - rz * vy,
        y: rz * vx - rx * vz,
        z: rx * vy - ry * vx
    };
    const angularMomentumMagnitude = Math.hypot(
        angularMomentum.x,
        angularMomentum.y,
        angularMomentum.z
    );
    if (!Number.isFinite(angularMomentumMagnitude) || angularMomentumMagnitude <= 0) return null;

    const speedSquared = vx * vx + vy * vy + vz * vz;
    const semiMajorAxisKm =
        1 / (2 / radius - speedSquared / constants.mu);
    const eccentricityVector = cross(velocity, angularMomentum);
    eccentricityVector.x = eccentricityVector.x / constants.mu - rx / radius;
    eccentricityVector.y = eccentricityVector.y / constants.mu - ry / radius;
    eccentricityVector.z = eccentricityVector.z / constants.mu - rz / radius;
    const eccentricity = Math.hypot(
        eccentricityVector.x,
        eccentricityVector.y,
        eccentricityVector.z
    );
    if (
        !Number.isFinite(semiMajorAxisKm) ||
        semiMajorAxisKm <= 0 ||
        !Number.isFinite(eccentricity) ||
        eccentricity >= 1
    ) {
        return null;
    }

    const angularMomentumAxis = {
        x: angularMomentum.x / angularMomentumMagnitude,
        y: angularMomentum.y / angularMomentumMagnitude,
        z: angularMomentum.z / angularMomentumMagnitude
    };
    const periapsisAxis =
        eccentricity < 1e-7
            ? { x: rx / radius, y: ry / radius, z: rz / radius }
            : {
                  x: eccentricityVector.x / eccentricity,
                  y: eccentricityVector.y / eccentricity,
                  z: eccentricityVector.z / eccentricity
              };
    const transverseAxis = cross(angularMomentumAxis, periapsisAxis);
    const eccentricityForAnomaly = eccentricity < 1e-7 ? 0 : eccentricity;
    let trueAnomaly = 0;
    if (eccentricityForAnomaly > 0) {
        const eccentricityCrossPosition = cross(eccentricityVector, position);
        const cosineTrueAnomaly =
            dot(eccentricityVector, position) / (eccentricity * radius);
        const sineTrueAnomaly =
            dot(angularMomentum, eccentricityCrossPosition) /
            (angularMomentumMagnitude * eccentricity * radius);
        trueAnomaly = Math.atan2(sineTrueAnomaly, cosineTrueAnomaly);
    }

    const currentEccentricAnomaly = getEccentricAnomalyFromTrueAnomaly(
        trueAnomaly,
        eccentricityForAnomaly
    );
    const currentMeanAnomaly =
        currentEccentricAnomaly -
        eccentricityForAnomaly * Math.sin(currentEccentricAnomaly);
    const startMeanAnomaly = currentMeanAnomaly - Math.PI;
    const startEccentricAnomaly = solveEccentricAnomaly(startMeanAnomaly, eccentricityForAnomaly);

    return {
        semiMajorAxisKm,
        eccentricity: eccentricityForAnomaly,
        periapsisAxis,
        transverseAxis,
        startEccentricAnomaly,
        startMeanAnomaly
    };
}

function getEccentricAnomalyFromTrueAnomaly(trueAnomaly: number, eccentricity: number): number {
    return 2 * Math.atan2(
        Math.sqrt(1 - eccentricity) * Math.sin(trueAnomaly / 2),
        Math.sqrt(1 + eccentricity) * Math.cos(trueAnomaly / 2)
    );
}

function getTrueAnomalyFromEccentricAnomaly(
    eccentricAnomaly: number,
    eccentricity: number
): number {
    let trueAnomaly = Math.atan2(
        Math.sqrt(1 - eccentricity * eccentricity) * Math.sin(eccentricAnomaly),
        Math.cos(eccentricAnomaly) - eccentricity
    );
    while (trueAnomaly - eccentricAnomaly > Math.PI) trueAnomaly -= TWO_PI;
    while (trueAnomaly - eccentricAnomaly < -Math.PI) trueAnomaly += TWO_PI;
    return trueAnomaly;
}

function solveEccentricAnomaly(meanAnomaly: number, eccentricity: number): number {
    const revolutions = Math.floor((meanAnomaly + Math.PI) / TWO_PI);
    const normalizedMeanAnomaly = meanAnomaly - revolutions * TWO_PI;
    let lowerBound = -Math.PI;
    let upperBound = Math.PI;
    for (let iteration = 0; iteration < 40; iteration += 1) {
        const eccentricAnomaly = (lowerBound + upperBound) / 2;
        const candidateMeanAnomaly =
            eccentricAnomaly - eccentricity * Math.sin(eccentricAnomaly);
        if (candidateMeanAnomaly < normalizedMeanAnomaly) lowerBound = eccentricAnomaly;
        else upperBound = eccentricAnomaly;
    }
    return (lowerBound + upperBound) / 2 + revolutions * TWO_PI;
}

function cross(left: OrbitVector, right: OrbitVector): OrbitVector {
    return {
        x: left.y * right.z - left.z * right.y,
        y: left.z * right.x - left.x * right.z,
        z: left.x * right.y - left.y * right.x
    };
}

function dot(left: OrbitVector, right: OrbitVector): number {
    return left.x * right.x + left.y * right.y + left.z * right.z;
}
