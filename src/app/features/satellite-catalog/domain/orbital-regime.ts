import type { Satellite } from "../../../core/models/satellite/satellite.model";
import {
    ORBITAL_REGIMES,
    type OrbitalRegime
} from "../../../core/models/satellite/orbital-regimes.data";

/**
 * Defines the orbital regime input type.
 */
type OrbitalRegimeInput = Pick<
    Satellite,
    "inclination" | "eccentricity" | "semimajorAxis" | "apoapsis" | "periapsis"
>;

/**
 * Classify an Earth orbit using ESA Space Environment Report Table 1.2.
 * Heights are in km, semi-major axis in km from Earth's centre, and angles
 * in degrees. If inclusive ESA ranges overlap at a boundary, table order wins.
 *
 * ESA lists no numeric definition for UFO or ESO in that table. Here, an
 * eccentricity of at least 1 or a non-positive semi-major axis is treated as
 * an escape orbit (ESO); unmatched or insufficient data is UFO.
 */
export function classifyOrbitalRegime(satellite: OrbitalRegimeInput): OrbitalRegime {
    const inclination = satellite.inclination;
    const periapsis = satellite.periapsis;
    const apoapsis = satellite.apoapsis;
    const eccentricity = satellite.eccentricity;
    const semimajorAxis = satellite.semimajorAxis;

    if (
        (isFiniteNumber(eccentricity) && eccentricity >= 1) ||
        (isFiniteNumber(semimajorAxis) && semimajorAxis <= 0)
    ) {
        return ORBITAL_REGIMES.ESO;
    }

    // Keep the ESA table's row order to resolve overlapping inclusive limits.
    if (
        isInRange(inclination, 0, 25) &&
        isInRange(periapsis, 35586, 35986) &&
        isInRange(apoapsis, 35586, 35986)
    ) {
        return ORBITAL_REGIMES.GEO;
    }
    if (
        isInRange(semimajorAxis, 37948, 46380) &&
        isInRange(eccentricity, 0, 0.25) &&
        isInRange(inclination, 25, 180)
    ) {
        return ORBITAL_REGIMES.IGO;
    }
    if (
        isInRange(semimajorAxis, 37948, 46380) &&
        isInRange(eccentricity, 0, 0.25) &&
        isInRange(inclination, 0, 25)
    ) {
        return ORBITAL_REGIMES.EGO;
    }
    if (
        isInRange(inclination, 50, 70) &&
        isInRange(periapsis, 18100, 24300) &&
        isInRange(apoapsis, 18100, 24300)
    ) {
        return ORBITAL_REGIMES.NSO;
    }
    if (
        isInRange(inclination, 0, 90) &&
        isInRange(periapsis, 0, 2000) &&
        isInRange(apoapsis, 31570, 40002)
    ) {
        return ORBITAL_REGIMES.GTO;
    }
    if (isInRange(periapsis, 2000, 31570) && isInRange(apoapsis, 2000, 31570)) {
        return ORBITAL_REGIMES.MEO;
    }
    if (isInRange(periapsis, 31570, 40002) && isGreaterThan(apoapsis, 40002)) {
        return ORBITAL_REGIMES.GHO;
    }
    if (isInRange(periapsis, 0, 2000) && isInRange(apoapsis, 0, 2000)) {
        return ORBITAL_REGIMES.LEO;
    }
    if (isGreaterThan(periapsis, 40002) && isGreaterThan(apoapsis, 40002)) {
        return ORBITAL_REGIMES.HAO;
    }
    if (isInRange(periapsis, 2000, 31570) && isInRange(apoapsis, 31570, 40002)) {
        return ORBITAL_REGIMES.MGO;
    }
    if (isInRange(periapsis, 0, 31570) && isGreaterThan(apoapsis, 40002)) {
        return ORBITAL_REGIMES.HEO;
    }
    if (isInRange(periapsis, 0, 2000) && isInRange(apoapsis, 2000, 31570)) {
        return ORBITAL_REGIMES.LMO;
    }

    return ORBITAL_REGIMES.UFO;
}

/**
 * Checks whether the value is a finite number.
 * @param value - Value to use for this operation.
 * @returns `true` when the condition holds; otherwise, `false`.
 */
function isFiniteNumber(value: number | null): value is number {
    return value !== null && Number.isFinite(value);
}

/**
 * Checks whether the value falls within the requested range.
 * @param value - Value to use for this operation.
 * @returns `true` when the condition holds; otherwise, `false`.
 */
function isInRange(value: number | null, minimum: number, maximum: number): value is number {
    return isFiniteNumber(value) && value >= minimum && value <= maximum;
}

/**
 * Checks whether the value is greater than the supplied threshold.
 * @param value - Value to use for this operation.
 * @returns `true` when the condition holds; otherwise, `false`.
 */
function isGreaterThan(value: number | null, minimum: number): value is number {
    return isFiniteNumber(value) && value > minimum;
}
