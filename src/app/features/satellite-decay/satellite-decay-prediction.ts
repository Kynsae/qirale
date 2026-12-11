import { eciToGeodetic, gstime, propagate, SatRecError, type SatRec } from "satellite.js";
import type { GPSCoordinates } from "../../core/models/geo/gps-coordinates.model";
import type { SatelliteDecayPrediction } from "./satellite-decay.model";
import {
    SATELLITE_DECAY_ALTITUDE_KM,
    SATELLITE_DECAY_AREA_END_RADIUS_MULTIPLIER,
    SATELLITE_DECAY_AREA_RADIUS_KM,
    SATELLITE_DECAY_CORRIDOR_CENTER_OFFSET_KM,
    SATELLITE_DECAY_OUTLINE_OFFSET_KM
} from "./satellite-decay.model";

const TWO_PI = Math.PI * 2;
const PROPAGATION_SAMPLE_TOLERANCE_MS = 1000;
const MAX_SAMPLES_PER_ORBIT = 12;
const MIN_SAMPLE_INTERVAL_MS = 5000;
const EARTH_MEAN_RADIUS_KM = 6371.0088;
const TRACK_DIRECTION_SAMPLE_INTERVAL_MS = MIN_SAMPLE_INTERVAL_MS;

interface PropagatedSample {
    readonly time: number;
    readonly altitudeKm: number;
    readonly radialVelocityKmPerSecond: number;
    readonly eciPositionKm: readonly [number, number, number];
    readonly latitude: number;
    readonly longitude: number;
}

/**
 * Finds the first descending 100 km crossing on a trajectory anchored to the element epoch.
 * The result is independent of simulation time, and the record is copied because SGP4 updates
 * its internal propagation cache.
 */
export function predictSatelliteDecay(
    sourceRecord: SatRec,
    satelliteId: string,
    calculationHorizonMs: number
): SatelliteDecayPrediction | null {
    if (!Number.isFinite(calculationHorizonMs) || calculationHorizonMs <= 0) {
        return null;
    }

    const record: SatRec = { ...sourceRecord };
    const periodMs = (TWO_PI / record.no) * 60_000;
    if (!Number.isFinite(periodMs) || periodMs <= 0) return null;

    const sampleIntervalMs = Math.max(MIN_SAMPLE_INTERVAL_MS, periodMs / MAX_SAMPLES_PER_ORBIT);
    const epochTime = (record.jdsatepoch - 2_440_587.5) * 86_400_000;
    if (!Number.isFinite(epochTime)) return null;

    const epochSample = sampleAt(record, epochTime);
    const previousCrossing = epochSample
        ? findPreviousCrossing(record, satelliteId, epochTime, periodMs, sampleIntervalMs)
        : findPreviousCrossingFromFailedRecord(
              record,
              satelliteId,
              epochTime,
              calculationHorizonMs,
              sampleIntervalMs
          );
    if (previousCrossing) return previousCrossing;
    if (!epochSample) return null;
    if (epochSample.altitudeKm <= SATELLITE_DECAY_ALTITUDE_KM) {
        return createPrediction(record, satelliteId, epochSample);
    }

    return findFirstCrossingAfterEpoch(
        record,
        satelliteId,
        epochTime,
        epochSample,
        calculationHorizonMs,
        periodMs,
        sampleIntervalMs
    );
}

function findPreviousCrossingFromFailedRecord(
    record: SatRec,
    satelliteId: string,
    referenceTime: number,
    lookbackHorizonMs: number,
    sampleIntervalMs: number
): SatelliteDecayPrediction | null {
    let laterTime = referenceTime;
    let laterSample: PropagatedSample | null = null;
    let laterPropagationFailed = true;
    let lookbackMs = Math.min(sampleIntervalMs, lookbackHorizonMs);

    while (true) {
        const earlierTime = referenceTime - lookbackMs;
        const earlierSample = sampleAt(record, earlierTime);
        const earlierPropagationFailed = hasPropagationFailure(earlierSample, record);

        if (
            earlierSample &&
            earlierSample.altitudeKm > SATELLITE_DECAY_ALTITUDE_KM &&
            (laterPropagationFailed ||
                (laterSample && laterSample.altitudeKm <= SATELLITE_DECAY_ALTITUDE_KM))
        ) {
            return refineAltitudeCrossing(record, satelliteId, earlierTime, laterTime);
        }

        if (!earlierSample && !earlierPropagationFailed) return null;

        laterTime = earlierTime;
        laterSample = earlierSample;
        laterPropagationFailed = earlierPropagationFailed;
        if (lookbackMs >= lookbackHorizonMs) return null;
        lookbackMs = Math.min(lookbackMs * 2, lookbackHorizonMs);
    }
}

function findPreviousCrossing(
    record: SatRec,
    satelliteId: string,
    referenceTime: number,
    horizonMs: number,
    sampleIntervalMs: number
): SatelliteDecayPrediction | null {
    let laterTime = referenceTime;
    let laterSample = sampleAt(record, laterTime);
    let laterPropagationFailed = hasPropagationFailure(laterSample, record);
    const earliestTime = referenceTime - horizonMs;

    for (
        let earlierTime = referenceTime - sampleIntervalMs;
        earlierTime >= earliestTime;
        earlierTime -= sampleIntervalMs
    ) {
        const earlierSample = sampleAt(record, earlierTime);
        const earlierPropagationFailed = hasPropagationFailure(earlierSample, record);

        if (
            earlierSample &&
            earlierSample.altitudeKm > SATELLITE_DECAY_ALTITUDE_KM &&
            (laterPropagationFailed ||
                (laterSample && laterSample.altitudeKm <= SATELLITE_DECAY_ALTITUDE_KM))
        ) {
            return refineAltitudeCrossing(record, satelliteId, earlierTime, laterTime);
        }

        if (
            earlierSample &&
            laterSample &&
            earlierSample.radialVelocityKmPerSecond < 0 &&
            laterSample.radialVelocityKmPerSecond >= 0
        ) {
            const perigee = refinePerigee(record, earlierTime, laterTime);
            if (perigee && perigee.altitudeKm <= SATELLITE_DECAY_ALTITUDE_KM) {
                const crossing = findDescendingCrossingBeforePerigee(
                    record,
                    satelliteId,
                    perigee.time,
                    earliestTime,
                    sampleIntervalMs
                );
                if (crossing) return crossing;
            }
        }

        laterTime = earlierTime;
        laterSample = earlierSample;
        laterPropagationFailed = earlierPropagationFailed;
    }

    return null;
}

function findFirstCrossingAfterEpoch(
    record: SatRec,
    satelliteId: string,
    epochTime: number,
    epochSample: PropagatedSample,
    calculationHorizonMs: number,
    periodMs: number,
    sampleIntervalMs: number
): SatelliteDecayPrediction | null {
    let earlierTime = epochTime;
    let earlierSample = epochSample;
    if (earlierSample.altitudeKm <= SATELLITE_DECAY_ALTITUDE_KM) {
        return createPrediction(record, satelliteId, earlierSample);
    }

    const finalTime = epochTime + calculationHorizonMs;
    for (
        let laterTime = epochTime + sampleIntervalMs;
        laterTime <= finalTime;
        laterTime += sampleIntervalMs
    ) {
        const laterSample = sampleAt(record, laterTime);
        const laterPropagationFailed = hasPropagationFailure(laterSample, record);
        if (
            earlierSample.altitudeKm > SATELLITE_DECAY_ALTITUDE_KM &&
            (laterPropagationFailed ||
                (laterSample && laterSample.altitudeKm <= SATELLITE_DECAY_ALTITUDE_KM))
        ) {
            return refineAltitudeCrossing(record, satelliteId, earlierTime, laterTime);
        }

        if (
            laterSample &&
            earlierSample.radialVelocityKmPerSecond < 0 &&
            laterSample.radialVelocityKmPerSecond >= 0
        ) {
            const perigee = refinePerigee(record, earlierTime, laterTime);
            if (perigee && perigee.altitudeKm <= SATELLITE_DECAY_ALTITUDE_KM) {
                const crossing = findDescendingCrossingBeforePerigee(
                    record,
                    satelliteId,
                    perigee.time,
                    Math.max(epochTime, perigee.time - periodMs),
                    sampleIntervalMs
                );
                if (crossing) return crossing;
            }
        }

        if (!laterSample) return null;
        earlierTime = laterTime;
        earlierSample = laterSample;
    }

    return null;
}

function findDescendingCrossingBeforePerigee(
    record: SatRec,
    satelliteId: string,
    perigeeTime: number,
    earliestTime: number,
    sampleIntervalMs: number
): SatelliteDecayPrediction | null {
    let belowThresholdTime = perigeeTime;
    const orbitalPeriodMs = (TWO_PI / record.no) * 60_000;
    const maxLookback = Math.min(perigeeTime - earliestTime, orbitalPeriodMs);
    const crossingSampleIntervalMs = Math.min(sampleIntervalMs, MIN_SAMPLE_INTERVAL_MS);

    for (
        let lookbackMs = crossingSampleIntervalMs;
        lookbackMs <= maxLookback;
        lookbackMs += crossingSampleIntervalMs
    ) {
        const time = perigeeTime - lookbackMs;
        const sample = sampleAt(record, time);
        if (!sample) continue;
        if (sample.altitudeKm > SATELLITE_DECAY_ALTITUDE_KM) {
            return refineAltitudeCrossing(record, satelliteId, time, belowThresholdTime);
        }
        belowThresholdTime = time;
    }

    return null;
}

function refinePerigee(
    record: SatRec,
    earlierTime: number,
    laterTime: number
): PropagatedSample | null {
    while (laterTime - earlierTime > PROPAGATION_SAMPLE_TOLERANCE_MS) {
        const middleTime = (earlierTime + laterTime) / 2;
        const middleSample = sampleAt(record, middleTime);
        if (!middleSample) return null;
        if (middleSample.radialVelocityKmPerSecond < 0) earlierTime = middleTime;
        else laterTime = middleTime;
    }

    return sampleAt(record, (earlierTime + laterTime) / 2);
}

function refineAltitudeCrossing(
    record: SatRec,
    satelliteId: string,
    aboveThresholdTime: number,
    belowThresholdTime: number
): SatelliteDecayPrediction | null {
    let lowerTime = aboveThresholdTime;
    let upperTime = belowThresholdTime;
    let crossingSample = sampleAt(record, upperTime);
    if (crossingSample && crossingSample.altitudeKm > SATELLITE_DECAY_ALTITUDE_KM) {
        crossingSample = null;
    }

    while (upperTime - lowerTime > PROPAGATION_SAMPLE_TOLERANCE_MS) {
        const middleTime = (lowerTime + upperTime) / 2;
        const middleSample = sampleAt(record, middleTime);
        if (!middleSample && record.error === SatRecError.None) return null;
        if (!middleSample || middleSample.altitudeKm <= SATELLITE_DECAY_ALTITUDE_KM) {
            upperTime = middleTime;
            if (middleSample) crossingSample = middleSample;
        } else {
            lowerTime = middleTime;
        }
    }

    // Keep the nearest usable point if SGP4 stops returning positions at the crossing.
    const crossing = crossingSample ?? sampleAt(record, lowerTime);
    return crossing ? createPrediction(record, satelliteId, crossing) : null;
}

function hasPropagationFailure(sample: PropagatedSample | null, record: SatRec): boolean {
    // SGP4 reports several terminal orbit errors, not only its explicit Decayed code.
    return sample === null && record.error !== SatRecError.None;
}

function sampleAt(record: SatRec, timestamp: number): PropagatedSample | null {
    const date = new Date(timestamp);
    const propagated = propagate(record, date, { communityDecayCheckEnabled: true });
    if (!propagated?.position || !propagated.velocity) return null;

    const { position, velocity } = propagated;
    const radius = Math.hypot(position.x, position.y, position.z);
    const geodetic = eciToGeodetic(position, gstime(date));
    const altitudeKm = geodetic.height;
    const radialVelocityKmPerSecond =
        (position.x * velocity.x + position.y * velocity.y + position.z * velocity.z) / radius;
    const latitude = (geodetic.latitude * 180) / Math.PI;
    const longitude = wrapLongitude((geodetic.longitude * 180) / Math.PI);

    if (
        !Number.isFinite(radius) ||
        radius <= 0 ||
        !Number.isFinite(altitudeKm) ||
        !Number.isFinite(radialVelocityKmPerSecond) ||
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude)
    ) {
        return null;
    }

    return {
        time: timestamp,
        altitudeKm,
        radialVelocityKmPerSecond,
        eciPositionKm: [position.x, position.y, position.z],
        latitude,
        longitude
    };
}

function createPrediction(
    record: SatRec,
    satelliteId: string,
    sample: PropagatedSample
): SatelliteDecayPrediction {
    const trackDirection = forwardGroundTrackDirection(record, sample);
    const impactCorridorEnd =
        trackDirection !== null
            ? destinationPoint(
                  [sample.latitude, sample.longitude],
                  trackDirection,
                  SATELLITE_DECAY_CORRIDOR_CENTER_OFFSET_KM
              )
            : null;
    const outerStartRadiusKm = SATELLITE_DECAY_AREA_RADIUS_KM + SATELLITE_DECAY_OUTLINE_OFFSET_KM;
    const outerEndRadiusKm =
        SATELLITE_DECAY_AREA_RADIUS_KM * SATELLITE_DECAY_AREA_END_RADIUS_MULTIPLIER +
        SATELLITE_DECAY_OUTLINE_OFFSET_KM;
    const labelCenterDistanceKm =
        (SATELLITE_DECAY_CORRIDOR_CENTER_OFFSET_KM + outerEndRadiusKm - outerStartRadiusKm) / 2;
    const impactCorridorLabelCenter =
        trackDirection !== null && impactCorridorEnd
            ? destinationPoint(
                  [sample.latitude, sample.longitude],
                  trackDirection,
                  labelCenterDistanceKm
              )
            : null;

    return {
        satelliteId,
        crossingTime: sample.time,
        impactCenter: [sample.latitude, sample.longitude],
        impactPositionEciKm: sample.eciPositionKm,
        impactCorridorEnd,
        impactCorridorLabelCenter
    };
}

function forwardGroundTrackDirection(record: SatRec, crossing: PropagatedSample): number | null {
    if (
        crossing.altitudeKm > SATELLITE_DECAY_ALTITUDE_KM ||
        crossing.radialVelocityKmPerSecond >= 0
    ) {
        return null;
    }

    const previousSample = sampleAt(record, crossing.time - 2 * TRACK_DIRECTION_SAMPLE_INTERVAL_MS);
    const recentSample = sampleAt(record, crossing.time - TRACK_DIRECTION_SAMPLE_INTERVAL_MS);
    if (!previousSample || !recentSample) return null;

    return initialBearing(
        [previousSample.latitude, previousSample.longitude],
        [recentSample.latitude, recentSample.longitude]
    );
}

function initialBearing(start: GPSCoordinates, end: GPSCoordinates): number | null {
    const startLatitude = degreesToRadians(start[0]);
    const endLatitude = degreesToRadians(end[0]);
    const longitudeDifference = degreesToRadians(wrapLongitude(end[1] - start[1]));
    const y = Math.sin(longitudeDifference) * Math.cos(endLatitude);
    const x =
        Math.cos(startLatitude) * Math.sin(endLatitude) -
        Math.sin(startLatitude) * Math.cos(endLatitude) * Math.cos(longitudeDifference);
    if (!Number.isFinite(x) || !Number.isFinite(y) || (x === 0 && y === 0)) return null;
    return Math.atan2(y, x);
}

function destinationPoint(
    start: GPSCoordinates,
    bearingRadians: number,
    distanceKm: number
): GPSCoordinates | null {
    if (!Number.isFinite(bearingRadians) || !Number.isFinite(distanceKm) || distanceKm < 0) {
        return null;
    }

    const latitude = degreesToRadians(start[0]);
    const longitude = degreesToRadians(start[1]);
    const angularDistance = distanceKm / EARTH_MEAN_RADIUS_KM;
    const destinationLatitudeSine =
        Math.sin(latitude) * Math.cos(angularDistance) +
        Math.cos(latitude) * Math.sin(angularDistance) * Math.cos(bearingRadians);
    const destinationLatitude = Math.asin(Math.min(1, Math.max(-1, destinationLatitudeSine)));
    const destinationLongitude =
        longitude +
        Math.atan2(
            Math.sin(bearingRadians) * Math.sin(angularDistance) * Math.cos(latitude),
            Math.cos(angularDistance) - Math.sin(latitude) * Math.sin(destinationLatitude)
        );
    const coordinates: GPSCoordinates = [
        (destinationLatitude * 180) / Math.PI,
        wrapLongitude((destinationLongitude * 180) / Math.PI)
    ];
    return coordinates.every(Number.isFinite) ? coordinates : null;
}

function degreesToRadians(degrees: number): number {
    return (degrees * Math.PI) / 180;
}

function wrapLongitude(longitude: number): number {
    return ((((longitude + 180) % 360) + 360) % 360) - 180;
}
