import {
    degreesToRadians,
    ecfToEci,
    ecfToLookAngles,
    eciToEcf,
    eciToGeodetic,
    geodeticToEcf,
    gstime,
    radiansToDegrees,
    type EciVec3,
    type GeodeticLocation,
    type PositionAndVelocity
} from "satellite.js";
import type { GPSCoordinates } from "../models/geo/gps-coordinates.model";

export interface SatelliteMetrics {
    latitude: number;
    longitude: number;
    azimuthDegrees: number | null;
    elevationDegrees: number | null;
    speedKmh: number;
    altitudeKm: number;
    brightnessPercent: number | null;
}

interface MetricsContext {
    gmst: number;
    observer: GeodeticLocation | null;
    observerEci: EciVec3<number> | null;
    sunDirection: EciVec3<number>;
}

const EARTH_RADIUS_KM = 6378.137;
const BRIGHTNESS_REFERENCE_RANGE_KM = 500;

/** Precompute observer and solar geometry shared by satellites at one instant. */
export function createSatelliteMetricsContext(
    date: Date,
    coordinates: GPSCoordinates | null
): MetricsContext {
    const gmst = gstime(date);
    const observer = coordinates
        ? {
              latitude: degreesToRadians(coordinates[0]),
              longitude: degreesToRadians(coordinates[1]),
              height: 0
          }
        : null;
    const julianDate = date.getTime() / 86_400_000 + 2_440_587.5;
    const daysSinceJ2000 = julianDate - 2_451_545;
    const radians = (degrees: number): number => (degrees * Math.PI) / 180;
    const normalize = (degrees: number): number => ((degrees % 360) + 360) % 360;
    const meanLongitude = radians(normalize(280.46 + 0.9856474 * daysSinceJ2000));
    const meanAnomaly = radians(normalize(357.528 + 0.9856003 * daysSinceJ2000));
    const eclipticLongitude =
        meanLongitude +
        radians(1.915) * Math.sin(meanAnomaly) +
        radians(0.02) * Math.sin(2 * meanAnomaly);
    const obliquity = radians(23.439 - 0.0000004 * daysSinceJ2000);
    return {
        gmst,
        observer,
        observerEci: observer ? ecfToEci(geodeticToEcf(observer), gmst) : null,
        sunDirection: {
            x: Math.cos(eclipticLongitude),
            y: Math.cos(obliquity) * Math.sin(eclipticLongitude),
            z: Math.sin(obliquity) * Math.sin(eclipticLongitude)
        }
    };
}

/** Calculate the same live values used by the satellite panel. */
export function calculateSatelliteMetrics(
    propagated: Pick<PositionAndVelocity, "position" | "velocity">,
    context: MetricsContext,
    includeBrightness = true
): SatelliteMetrics | null {
    const { position, velocity } = propagated;
    const speedKmPerSecond = Math.hypot(velocity.x, velocity.y, velocity.z);
    const geodetic = eciToGeodetic(position, context.gmst);
    if (
        !Number.isFinite(speedKmPerSecond) ||
        !Number.isFinite(geodetic.latitude) ||
        !Number.isFinite(geodetic.longitude) ||
        !Number.isFinite(geodetic.height)
    )
        return null;

    const lookAngles = context.observer
        ? ecfToLookAngles(context.observer, eciToEcf(position, context.gmst))
        : null;
    let brightnessPercent: number | null = null;
    if (
        includeBrightness &&
        lookAngles &&
        context.observerEci &&
        Number.isFinite(lookAngles.rangeSat) &&
        lookAngles.rangeSat > 0
    ) {
        if (lookAngles.elevation < 0) {
            brightnessPercent = 0;
        } else {
            const toObserver = {
                x: context.observerEci.x - position.x,
                y: context.observerEci.y - position.y,
                z: context.observerEci.z - position.z
            };
            const observerDistance = Math.hypot(toObserver.x, toObserver.y, toObserver.z);
            if (observerDistance > 0) {
                const sun = context.sunDirection;
                const alongSunAxis = position.x * sun.x + position.y * sun.y + position.z * sun.z;
                const shadowDistance = Math.hypot(
                    position.x - alongSunAxis * sun.x,
                    position.y - alongSunAxis * sun.y,
                    position.z - alongSunAxis * sun.z
                );
                if (alongSunAxis < 0 && shadowDistance < EARTH_RADIUS_KM) {
                    brightnessPercent = 0;
                } else {
                    const cosinePhase = Math.max(
                        -1,
                        Math.min(
                            1,
                            (sun.x * toObserver.x + sun.y * toObserver.y + sun.z * toObserver.z) /
                                observerDistance
                        )
                    );
                    const phaseAngle = Math.acos(cosinePhase);
                    const phaseFraction =
                        (Math.sin(phaseAngle) + (Math.PI - phaseAngle) * Math.cos(phaseAngle)) /
                        Math.PI;
                    const rangeFactor = (BRIGHTNESS_REFERENCE_RANGE_KM / lookAngles.rangeSat) ** 2;
                    brightnessPercent = Math.round(
                        Math.max(0, Math.min(100, phaseFraction * rangeFactor * 100))
                    );
                }
            }
        }
    }
    return {
        latitude: radiansToDegrees(geodetic.latitude),
        longitude: radiansToDegrees(geodetic.longitude),
        azimuthDegrees: lookAngles ? radiansToDegrees(lookAngles.azimuth) : null,
        elevationDegrees: lookAngles ? radiansToDegrees(lookAngles.elevation) : null,
        speedKmh: speedKmPerSecond * 3600,
        altitudeKm: geodetic.height,
        brightnessPercent
    };
}
