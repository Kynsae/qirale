import { Service, inject } from "@angular/core";
import {
    degreesToRadians,
    eciToEcf,
    geodeticToEcf,
    gstime,
    json2satrec,
    propagate,
    type OMMJsonObject,
    type SatRec
} from "satellite.js";
import type { Satellite } from "../models/satellite/satellite.model";
import { restoreSatelliteEpochPrecision } from "../utils/satellite-epoch";
import {
    calculateSatelliteMetrics,
    createSatelliteMetricsContext,
    type SatelliteMetrics
} from "../utils/satellite-metrics";
export type { SatelliteMetrics } from "../utils/satellite-metrics";
import { UserLocationManager } from "./user-location-manager";

const PASS_SEARCH_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const PASS_SAMPLE_INTERVAL_MS = 60 * 1000;
const MAX_BACKWARD_SEARCH_MS = 2 * 24 * 60 * 60 * 1000;
const EMPTY_PASS_CACHE_RETRY_MS = 60 * 1000;

/**
 * Describes the satellite pass contract.
 */
export interface SatellitePass {
    aos: number;
    peak: number;
    los: number;
}

/**
 * Describes the cached next pass contract.
 */
interface CachedNextPass {
    locationKey: string;
    calculatedFrom: number;
    expiresAt: number;
    pass: SatellitePass | null;
}

/**
 * Calculates satellite pass times and current orbital metrics.
 */
@Service()
export class SatellitePassManager {
    private readonly userLocationManager = inject(UserLocationManager);
    private readonly nextPassCache = new WeakMap<Satellite, CachedNextPass>();

    /**
     * Calculates the next horizon-to-horizon pass visible from the saved location.
     * @param satellite Satellite orbital elements to propagate.
     * @param fromTime Unix timestamp in milliseconds to search from.
     * @returns AOS, peak elevation time, and LOS timestamps, or null when no pass can be found.
     */
    public calculateNextPass(
        satellite: Satellite | null,
        fromTime = Date.now()
    ): SatellitePass | null {
        const coordinates = this.userLocationManager.location();
        if (!coordinates || !satellite) return null;

        const locationKey = `${coordinates[0]},${coordinates[1]}`;
        const cached = this.nextPassCache.get(satellite);
        if (
            cached &&
            cached.locationKey === locationKey &&
            fromTime >= cached.calculatedFrom &&
            fromTime < cached.expiresAt
        ) {
            return cached.pass;
        }

        const satrec = this.createSatRec(satellite);
        if (!satrec) {
            this.cacheNextPass(satellite, locationKey, fromTime, null);
            return null;
        }

        const observer = {
            latitude: degreesToRadians(coordinates[0]),
            longitude: degreesToRadians(coordinates[1]),
            height: 0
        };
        const calculateElevation = createElevationCalculator(observer);
        /**
         * Returns the satellite elevation at the supplied time.
         */
        const elevationAt = (time: number): number | null => {
            const date = new Date(time);
            const propagated = propagate(satrec, date, { communityDecayCheckEnabled: true });
            if (!propagated?.position) return null;

            const ecf = eciToEcf(propagated.position, gstime(date));
            return calculateElevation(ecf);
        };

        const startingElevation = elevationAt(fromTime);
        if (startingElevation === null) {
            this.cacheNextPass(satellite, locationKey, fromTime, null);
            return null;
        }

        let aos: number | null = null;
        if (startingElevation >= 0) {
            let aboveTime = fromTime;
            for (
                let belowTime = fromTime - PASS_SAMPLE_INTERVAL_MS;
                belowTime >= fromTime - MAX_BACKWARD_SEARCH_MS;
                belowTime -= PASS_SAMPLE_INTERVAL_MS
            ) {
                const elevation = elevationAt(belowTime);
                if (elevation === null) {
                    this.cacheNextPass(satellite, locationKey, fromTime, null);
                    return null;
                }
                if (elevation < 0) {
                    aos = this.findHorizonCrossing(belowTime, aboveTime, elevationAt);
                    break;
                }
                aboveTime = belowTime;
            }
        } else {
            let belowTime = fromTime;
            const searchEnd = fromTime + PASS_SEARCH_WINDOW_MS;
            for (
                let aboveTime = fromTime + PASS_SAMPLE_INTERVAL_MS;
                aboveTime <= searchEnd;
                aboveTime += PASS_SAMPLE_INTERVAL_MS
            ) {
                const elevation = elevationAt(aboveTime);
                if (elevation === null) {
                    this.cacheNextPass(satellite, locationKey, fromTime, null);
                    return null;
                }
                if (elevation >= 0) {
                    aos = this.findHorizonCrossing(belowTime, aboveTime, elevationAt);
                    break;
                }
                belowTime = aboveTime;
            }
        }

        if (aos === null) {
            this.cacheNextPass(satellite, locationKey, fromTime, null);
            return null;
        }

        let aboveTime = aos;
        let los: number | null = null;
        const searchEnd = Math.max(fromTime, aos) + PASS_SEARCH_WINDOW_MS;
        for (
            let belowTime = aos + PASS_SAMPLE_INTERVAL_MS;
            belowTime <= searchEnd;
            belowTime += PASS_SAMPLE_INTERVAL_MS
        ) {
            const elevation = elevationAt(belowTime);
            if (elevation === null) return null;
            if (elevation < 0) {
                los = this.findHorizonCrossing(aboveTime, belowTime, elevationAt);
                break;
            }
            aboveTime = belowTime;
        }

        if (los === null) {
            this.cacheNextPass(satellite, locationKey, fromTime, null);
            return null;
        }

        let peakTime = aos;
        let peakElevation = elevationAt(aos) ?? Number.NEGATIVE_INFINITY;
        for (
            let time = aos + PASS_SAMPLE_INTERVAL_MS;
            time < los;
            time += PASS_SAMPLE_INTERVAL_MS
        ) {
            const elevation = elevationAt(time);
            if (elevation !== null && elevation > peakElevation) {
                peakTime = time;
                peakElevation = elevation;
            }
        }

        const peakStart = Math.max(aos, peakTime - PASS_SAMPLE_INTERVAL_MS);
        const peakEnd = Math.min(los, peakTime + PASS_SAMPLE_INTERVAL_MS);
        peakTime = this.findPeak(peakStart, peakEnd, elevationAt);

        const pass = { aos, peak: peakTime, los };
        this.cacheNextPass(satellite, locationKey, fromTime, pass);
        return pass;
    }

    /**
     * Calculates a satellite's current look angles, position, speed, altitude, and brightness.
     * @param satellite Satellite orbital elements to propagate.
     * @param atTime Unix timestamp in milliseconds to calculate at.
     * @returns Current orbital metrics, or null if propagation fails.
     */
    public calculateCurrentMetrics(
        satellite: Satellite | null,
        atTime = Date.now()
    ): SatelliteMetrics | null {
        if (!satellite) return null;
        const satrec = this.createSatRec(satellite);
        if (!satrec) return null;
        const date = new Date(atTime);
        const propagated = propagate(satrec, date, { communityDecayCheckEnabled: true });
        if (!propagated?.position || !propagated.velocity) return null;
        return calculateSatelliteMetrics(
            propagated,
            createSatelliteMetricsContext(date, this.userLocationManager.location())
        );
    }

    /**
     * Creates sat rec.
     */
    private createSatRec(satellite: Satellite): SatRec | null {
        const {
            epoch: epochSeconds,
            meanMotion,
            eccentricity,
            inclination,
            raOfAscNode,
            argOfPericenter,
            meanAnomaly,
            bstar: catalogBstar
        } = satellite;
        const bstar = catalogBstar ?? 0;
        const requiredElements = [
            epochSeconds,
            meanMotion,
            eccentricity,
            inclination,
            raOfAscNode,
            argOfPericenter,
            meanAnomaly,
            bstar
        ];
        if (
            requiredElements.some((value) => value === null || !Number.isFinite(value)) ||
            epochSeconds === null ||
            meanMotion === null ||
            eccentricity === null ||
            inclination === null ||
            raOfAscNode === null ||
            argOfPericenter === null ||
            meanAnomaly === null
        ) {
            return null;
        }

        const epoch = new Date(epochSeconds * 1000);
        if (
            !Number.isFinite(epoch.getTime()) ||
            meanMotion <= 0 ||
            eccentricity < 0 ||
            eccentricity >= 1 ||
            inclination < 0 ||
            inclination > 180
        ) {
            return null;
        }

        const omm: OMMJsonObject = {
            OBJECT_NAME: satellite.name,
            OBJECT_ID: satellite.id,
            EPOCH: epoch.toISOString(),
            MEAN_MOTION: meanMotion,
            ECCENTRICITY: eccentricity,
            INCLINATION: inclination,
            RA_OF_ASC_NODE: raOfAscNode,
            ARG_OF_PERICENTER: argOfPericenter,
            MEAN_ANOMALY: meanAnomaly,
            EPHEMERIS_TYPE: 0,
            CLASSIFICATION_TYPE: "U",
            NORAD_CAT_ID: satellite.noradId ?? 1,
            ELEMENT_SET_NO: 1,
            BSTAR: bstar,
            MEAN_MOTION_DOT: 0,
            MEAN_MOTION_DDOT: 0
        };

        try {
            const satrec = json2satrec(omm);
            restoreSatelliteEpochPrecision(satrec, epochSeconds);
            return satrec;
        } catch {
            return null;
        }
    }

    /**
     * Caches the next predicted satellite pass.
     */
    private cacheNextPass(
        satellite: Satellite,
        locationKey: string,
        fromTime: number,
        pass: SatellitePass | null
    ): void {
        this.nextPassCache.set(satellite, {
            locationKey,
            calculatedFrom: fromTime,
            expiresAt: pass ? pass.los : fromTime + EMPTY_PASS_CACHE_RETRY_MS,
            pass
        });
    }

    /**
     * Finds horizon crossing.
     */
    private findHorizonCrossing(
        belowTime: number,
        aboveTime: number,
        elevationAt: (time: number) => number | null
    ): number | null {
        while (aboveTime - belowTime > 1000) {
            const middleTime = Math.floor((belowTime + aboveTime) / 2);
            const elevation = elevationAt(middleTime);
            if (elevation === null) return null;
            if (elevation >= 0) {
                aboveTime = middleTime;
            } else {
                belowTime = middleTime;
            }
        }
        return aboveTime;
    }

    /**
     * Finds peak.
     */
    private findPeak(
        startTime: number,
        endTime: number,
        elevationAt: (time: number) => number | null
    ): number {
        let left = startTime;
        let right = endTime;
        while (right - left > 1000) {
            const first = left + (right - left) / 3;
            const second = right - (right - left) / 3;
            const firstElevation = elevationAt(first) ?? Number.NEGATIVE_INFINITY;
            const secondElevation = elevationAt(second) ?? Number.NEGATIVE_INFINITY;
            if (firstElevation < secondElevation) {
                left = first;
            } else {
                right = second;
            }
        }
        return Math.round((left + right) / 2);
    }
}

/**
 * Precomputes fixed observer geometry for the many samples in a pass search.
 */
function createElevationCalculator(observer: {
    latitude: number;
    longitude: number;
    height: number;
}): (satelliteEcf: { x: number; y: number; z: number }) => number | null {
    const observerEcf = geodeticToEcf(observer);
    const sinLatitude = Math.sin(observer.latitude);
    const cosLatitude = Math.cos(observer.latitude);
    const sinLongitude = Math.sin(observer.longitude);
    const cosLongitude = Math.cos(observer.longitude);

    return (satelliteEcf) => {
        const rx = satelliteEcf.x - observerEcf.x;
        const ry = satelliteEcf.y - observerEcf.y;
        const rz = satelliteEcf.z - observerEcf.z;
        const topS =
            sinLatitude * cosLongitude * rx + sinLatitude * sinLongitude * ry - cosLatitude * rz;
        const topE = -sinLongitude * rx + cosLongitude * ry;
        const topZ =
            cosLatitude * cosLongitude * rx + cosLatitude * sinLongitude * ry + sinLatitude * rz;
        const range = Math.sqrt(topS * topS + topE * topE + topZ * topZ);
        const elevation = Math.asin(topZ / range);
        return Number.isFinite(elevation) ? elevation : null;
    };
}
