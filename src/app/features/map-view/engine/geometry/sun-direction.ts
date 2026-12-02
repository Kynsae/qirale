/**
 * Returns the Sun's Earth-fixed unit vector for the supplied UTC instant.
 */
export function calculateSunDirection(date: Date): Float32Array {
    const julianDate = date.getTime() / 86_400_000 + 2_440_587.5;
    const centuries = (julianDate - 2_451_545) / 36_525;
    const meanLongitude = normalizeDegrees(
        280.46646 + centuries * (36_000.76983 + centuries * 0.0003032)
    );
    const meanAnomaly = normalizeDegrees(
        357.52911 + centuries * (35_999.05029 - centuries * 0.0001537)
    );
    const anomalyRadians = (meanAnomaly * Math.PI) / 180;
    const equationOfCenter =
        Math.sin(anomalyRadians) * (1.914602 - centuries * (0.004817 + 0.000014 * centuries)) +
        Math.sin(2 * anomalyRadians) * (0.019993 - 0.000101 * centuries) +
        Math.sin(3 * anomalyRadians) * 0.000289;
    const omega = ((125.04 - 1934.136 * centuries) * Math.PI) / 180;
    const apparentLongitude =
        meanLongitude + equationOfCenter - 0.00569 - 0.00478 * Math.sin(omega);
    const meanObliquity =
        23 +
        (26 + (21.448 - centuries * (46.815 + centuries * (0.00059 - centuries * 0.001813))) / 60) /
            60;
    const obliquity = meanObliquity + 0.00256 * Math.cos(omega);
    const apparentLongitudeRadians = (apparentLongitude * Math.PI) / 180;
    const obliquityRadians = (obliquity * Math.PI) / 180;
    const rightAscension = Math.atan2(
        Math.cos(obliquityRadians) * Math.sin(apparentLongitudeRadians),
        Math.cos(apparentLongitudeRadians)
    );
    const declination = Math.asin(Math.sin(obliquityRadians) * Math.sin(apparentLongitudeRadians));
    const siderealDegrees =
        280.46061837 +
        360.98564736629 * (julianDate - 2_451_545) +
        0.000387933 * centuries ** 2 -
        centuries ** 3 / 38_710_000 -
        0.00478 * Math.sin(omega) * Math.cos(obliquityRadians);
    const subsolarLongitude = rightAscension - (normalizeDegrees(siderealDegrees) * Math.PI) / 180;
    const cosDeclination = Math.cos(declination);

    return new Float32Array([
        cosDeclination * Math.sin(subsolarLongitude),
        Math.sin(declination),
        cosDeclination * Math.cos(subsolarLongitude)
    ]);
}

/**
 * Normalizes degrees.
 */
function normalizeDegrees(angle: number): number {
    return ((angle % 360) + 360) % 360;
}
