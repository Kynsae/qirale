import { json2satrec, type OMMJsonObject, type SatRec } from "satellite.js";
import { restoreSatelliteEpochPrecision } from "../../../../core/utils/satellite-epoch";
import {
    ORBIT_ARG_OF_PERICENTER,
    ORBIT_BSTAR,
    ORBIT_ECCENTRICITY,
    ORBIT_EPOCH,
    ORBIT_INCLINATION,
    ORBIT_MEAN_ANOMALY,
    ORBIT_MEAN_MOTION,
    ORBIT_NORAD_ID,
    ORBIT_RA_OF_ASC_NODE,
    ORBITAL_ELEMENT_STRIDE
} from "./satellite-position.model";

/**
 * Build SGP4 records from the orbital columns packed from the satellite catalog.
 */
export function buildSatelliteRecords(orbitalElements: Float64Array): (SatRec | null)[] {
    const recordCount = Math.floor(orbitalElements.length / ORBITAL_ELEMENT_STRIDE);
    const records: (SatRec | null)[] = new Array(recordCount).fill(null);

    for (let index = 0; index < recordCount; index += 1) {
        const offset = index * ORBITAL_ELEMENT_STRIDE;
        const epoch = orbitalElements[offset + ORBIT_EPOCH];
        const meanMotion = orbitalElements[offset + ORBIT_MEAN_MOTION];
        const eccentricity = orbitalElements[offset + ORBIT_ECCENTRICITY];
        const inclination = orbitalElements[offset + ORBIT_INCLINATION];
        const raOfAscNode = orbitalElements[offset + ORBIT_RA_OF_ASC_NODE];
        const argOfPericenter = orbitalElements[offset + ORBIT_ARG_OF_PERICENTER];
        const meanAnomaly = orbitalElements[offset + ORBIT_MEAN_ANOMALY];
        const bstar = orbitalElements[offset + ORBIT_BSTAR];
        const noradId = orbitalElements[offset + ORBIT_NORAD_ID];

        if (
            !Number.isFinite(epoch) ||
            !Number.isFinite(meanMotion) ||
            !Number.isFinite(eccentricity) ||
            !Number.isFinite(inclination) ||
            !Number.isFinite(raOfAscNode) ||
            !Number.isFinite(argOfPericenter) ||
            !Number.isFinite(meanAnomaly) ||
            !Number.isFinite(bstar) ||
            meanMotion <= 0 ||
            eccentricity < 0 ||
            eccentricity >= 1 ||
            inclination < 0 ||
            inclination > 180
        ) {
            continue;
        }

        const epochDate = new Date(epoch * 1000);
        if (!Number.isFinite(epochDate.getTime())) continue;

        const omm: OMMJsonObject = {
            OBJECT_NAME: `satellite catalog row ${index + 2}`,
            OBJECT_ID: `output-row-${index}`,
            EPOCH: epochDate.toISOString(),
            MEAN_MOTION: meanMotion,
            ECCENTRICITY: eccentricity,
            INCLINATION: inclination,
            RA_OF_ASC_NODE: raOfAscNode,
            ARG_OF_PERICENTER: argOfPericenter,
            MEAN_ANOMALY: meanAnomaly,
            EPHEMERIS_TYPE: 0,
            CLASSIFICATION_TYPE: "U",
            // Satellite.js requires a NORAD number; use a row-based fallback for missing catalog IDs.
            NORAD_CAT_ID: Number.isFinite(noradId) ? noradId : index + 1,
            ELEMENT_SET_NO: index + 1,
            BSTAR: bstar,
            // SGP4 ignores both mean-motion derivative fields; keep explicit zeros for the OMM parser.
            MEAN_MOTION_DOT: 0,
            MEAN_MOTION_DDOT: 0
        };

        try {
            const record = json2satrec(omm);
            restoreSatelliteEpochPrecision(record, epoch);
            records[index] = record;
        } catch {
            // Keep malformed orbital rows out of the marker layer.
        }
    }

    return records;
}
