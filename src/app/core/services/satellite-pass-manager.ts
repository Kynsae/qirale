import { Service, inject } from "@angular/core";
import {
    degreesToRadians,
    ecfToEci,
    ecfToLookAngles,
    eciToGeodetic,
    eciToEcf,
    geodeticToEcf,
    gstime,
    json2satrec,
    propagate,
    radiansToDegrees,
    type OMMJsonObject,
    type SatRec
} from "satellite.js";
import type { Satellite } from "../models/satellite/satellite.model";
import { restoreSatelliteEpochPrecision } from "../utils/satellite-epoch";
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
 * Describes the satellite metrics contract.
 */
export interface SatelliteMetrics {
    latitude: number;
    longitude: number;
    azimuthDegrees: number | null;
    elevationDegrees: number | null;
    speedKmh: number;
    altitudeKm: number;
    brightnessPercent: number | null;
}

const EARTH_RADIUS_KM = 6378.137;
const BRIGHTNESS_REFERENCE_RANGE_KM = 500;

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
        const gmst = gstime(date);

        const speedKmPerSecond = Math.hypot(
            propagated.velocity.x,
            propagated.velocity.y,
            propagated.velocity.z
        );
        const geodeticPosition = eciToGeodetic(propagated.position, gmst);
        const altitudeKm = geodeticPosition.height;
        const observerCoordinates = this.userLocationManager.location();
        const lookAngles = observerCoordinates
            ? ecfToLookAngles(
                  {
                      latitude: degreesToRadians(observerCoordinates[0]),
                      longitude: degreesToRadians(observerCoordinates[1]),
                      height: 0
                  },
                  eciToEcf(propagated.position, gmst)
              )
            : null;
        if (
            !Number.isFinite(speedKmPerSecond) ||
            !Number.isFinite(geodeticPosition.latitude) ||
            !Number.isFinite(geodeticPosition.longitude) ||
            !Number.isFinite(altitudeKm)
        ) {
            return null;
        }

        return {
            latitude: radiansToDegrees(geodeticPosition.latitude),
            longitude: radiansToDegrees(geodeticPosition.longitude),
            azimuthDegrees: lookAngles ? radiansToDegrees(lookAngles.azimuth) : null,
            elevationDegrees: lookAngles ? radiansToDegrees(lookAngles.elevation) : null,
            speedKmh: speedKmPerSecond * 3600,
            altitudeKm,
            brightnessPercent: this.calculateBrightnessPercent(propagated.position, date, gmst)
        };
    }

    /**
     * Estimates relative brightness from phase and inverse-square range falloff.
     */
    private calculateBrightnessPercent(
        satellitePosition: { x: number; y: number; z: number },
        date: Date,
        gmst: number
    ): number | null {
        const coordinates = this.userLocationManager.location();
        if (!coordinates) return null;

        const observer = {
            latitude: degreesToRadians(coordinates[0]),
            longitude: degreesToRadians(coordinates[1]),
            height: 0
        };
        const observerEcf = geodeticToEcf(observer);
        const observerEci = ecfToEci(observerEcf, gmst);
        const satelliteEcf = eciToEcf(satellitePosition, gmst);
        const lookAngles = ecfToLookAngles(observer, satelliteEcf);
        const rangeKm = lookAngles.rangeSat;
        if (!Number.isFinite(rangeKm) || rangeKm <= 0) return null;

        if (lookAngles.elevation < 0) return 0;

        const sunDirection = this.getSunDirection(date);
        const satelliteToObserver = {
            x: observerEci.x - satellitePosition.x,
            y: observerEci.y - satellitePosition.y,
            z: observerEci.z - satellitePosition.z
        };
        const observerDistance = Math.hypot(
            satelliteToObserver.x,
            satelliteToObserver.y,
            satelliteToObserver.z
        );
        if (observerDistance === 0) return null;

        const satelliteObserverUnit = {
            x: satelliteToObserver.x / observerDistance,
            y: satelliteToObserver.y / observerDistance,
            z: satelliteToObserver.z / observerDistance
        };

        const alongSunAxis =
            satellitePosition.x * sunDirection.x +
            satellitePosition.y * sunDirection.y +
            satellitePosition.z * sunDirection.z;
        const behindEarth = alongSunAxis < 0;
        const distanceFromShadowAxis = Math.hypot(
            satellitePosition.x - alongSunAxis * sunDirection.x,
            satellitePosition.y - alongSunAxis * sunDirection.y,
            satellitePosition.z - alongSunAxis * sunDirection.z
        );
        if (behindEarth && distanceFromShadowAxis < EARTH_RADIUS_KM) return 0;

        const cosinePhase = Math.max(
            -1,
            Math.min(
                1,
                sunDirection.x * satelliteObserverUnit.x +
                    sunDirection.y * satelliteObserverUnit.y +
                    sunDirection.z * satelliteObserverUnit.z
            )
        );
        const phaseAngle = Math.acos(cosinePhase);
        const phaseFraction =
            (Math.sin(phaseAngle) + (Math.PI - phaseAngle) * Math.cos(phaseAngle)) / Math.PI;
        const rangeFactor = Math.pow(BRIGHTNESS_REFERENCE_RANGE_KM / rangeKm, 2);

        return Math.round(Math.max(0, Math.min(100, phaseFraction * rangeFactor * 100)));
    }

    /**
     * Returns sun direction.
     */
    private getSunDirection(date: Date): { x: number; y: number; z: number } {
        const julianDate = date.getTime() / 86_400_000 + 2_440_587.5;
        const daysSinceJ2000 = julianDate - 2_451_545;
        const meanLongitude = this.toRadians(
            this.normalizeDegrees(280.46 + 0.9856474 * daysSinceJ2000)
        );
        const meanAnomaly = this.toRadians(
            this.normalizeDegrees(357.528 + 0.9856003 * daysSinceJ2000)
        );
        const eclipticLongitude =
            meanLongitude +
            this.toRadians(1.915) * Math.sin(meanAnomaly) +
            this.toRadians(0.02) * Math.sin(2 * meanAnomaly);
        const obliquity = this.toRadians(23.439 - 0.0000004 * daysSinceJ2000);

        return {
            x: Math.cos(eclipticLongitude),
            y: Math.cos(obliquity) * Math.sin(eclipticLongitude),
            z: Math.sin(obliquity) * Math.sin(eclipticLongitude)
        };
    }

    /**
     * Normalizes degrees.
     */
    private normalizeDegrees(degrees: number): number {
        return ((degrees % 360) + 360) % 360;
    }

    /**
     * Converts degrees to radians.
     */
    private toRadians(degrees: number): number {
        return (degrees * Math.PI) / 180;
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
