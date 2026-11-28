import type { SatRec } from "satellite.js";

const UNIX_EPOCH_JULIAN_DATE = 2_440_587.5;
const SECONDS_PER_DAY = 86_400;

/**
 * Satellite.js parses OMM epochs through Date, which has millisecond precision.
 * Restore the source epoch in the Julian date used to calculate elapsed propagation time.
 */
export function restoreSatelliteEpochPrecision(satrec: SatRec, epochUnixSeconds: number): void {
    satrec.jdsatepoch = UNIX_EPOCH_JULIAN_DATE + epochUnixSeconds / SECONDS_PER_DAY;
}
