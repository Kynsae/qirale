import type { Satellite } from "../../../core/models/satellite/satellite.model";
import { classifyOrbitalRegime } from "../domain/orbital-regime";
import {
    SATELLITE_NETWORK_CODE_TO_NAME,
    type SatelliteNetwork
} from "../../../core/models/satellite/satellite-networks.data";
import { SATELLITE_TYPES, type SatelliteType } from "../../../core/models/satellite/satellite-types.data";
import { objectTypeLabel } from "../../../core/utils/mapping";
import { parseCsvRows } from "../../../core/utils/parse-csv-rows";

/**
 * CONSTANTS
 */
const SATELLITE_COLUMNS = [
    "COSPAR_ID",
    "NORAD_ID",
    "TYPE",
    "NAME",
    "NETWORK",
    "COUNTRY_CODE",
    "LAUNCH_DATE",
    "LAUNCH_SITE",
    "PERIOD",
    "INCLINATION",
    "EPOCH",
    "MEAN_MOTION",
    "ECCENTRICITY",
    "RA_OF_ASC_NODE",
    "ARG_OF_PERICENTER",
    "MEAN_ANOMALY",
    "REV_AT_EPOCH",
    "BSTAR",
    "SEMIMAJOR_AXIS",
    "APOAPSIS",
    "PERIAPSIS"
] as const;
const SATELLITE_TYPE_NAMES = new Set<string>(Object.values(SATELLITE_TYPES));

/**
 * Parses satellite CSV.
 */
export function parseSatelliteCsv(csvData: string): Satellite[] {
    const rows = parseCsvRows(csvData.replace(/^\uFEFF/, ""));
    const headerRow = rows[0];
    if (!headerRow) {
        throw new Error("The satellite CSV is empty or has no header.");
    }

    const columnIndexes = new Map(headerRow.map((column, index) => [column.trim(), index]));
    const indexByColumn = {} as Record<(typeof SATELLITE_COLUMNS)[number], number>;
    for (const column of SATELLITE_COLUMNS) {
        const index = columnIndexes.get(column);
        if (index === undefined) {
            throw new Error(`The satellite CSV is missing the "${column}" column.`);
        }
        indexByColumn[column] = index;
    }

    const satellites: Satellite[] = [];
    let csvRowNumber = 1;
    for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
        const row = rows[rowIndex]!;
        if (!row.some((value) => value.trim() !== "")) continue;
        csvRowNumber += 1;
        /**
         * Returns the CSV field at the requested column index.
         */
        const get = (column: (typeof SATELLITE_COLUMNS)[number]): string => {
            const columnIndex = indexByColumn[column];
            if (columnIndex >= row.length) {
                throw new Error(`Satellite CSV row ${csvRowNumber} is missing "${column}".`);
            }
            return row[columnIndex].trim();
        };
        /**
         * Parses a finite number from the requested CSV field.
         */
        const number = (column: (typeof SATELLITE_COLUMNS)[number]): number | null => {
            const value = get(column);
            if (!value) return null;

            const parsed = Number(value);
            if (!Number.isFinite(parsed)) {
                throw new Error(
                    `Invalid number in satellite CSV row ${csvRowNumber}, column "${column}".`
                );
            }
            return parsed;
        };
        const network = networkValue(get("NETWORK"), csvRowNumber);
        const type = satelliteTypeValue(get("TYPE"), csvRowNumber);

        const launchDate = get("LAUNCH_DATE");
        const name = get("NAME");
        const satellite = {
            id: expandCosparId(get("COSPAR_ID"), launchDate),
            noradId: number("NORAD_ID"),
            type,
            name,
            network,
            countryCode: get("COUNTRY_CODE"),
            launchDate,
            launchSite: get("LAUNCH_SITE"),
            period: number("PERIOD"),
            inclination: number("INCLINATION"),
            epoch: number("EPOCH"),
            meanMotion: number("MEAN_MOTION"),
            eccentricity: number("ECCENTRICITY"),
            raOfAscNode: number("RA_OF_ASC_NODE"),
            argOfPericenter: number("ARG_OF_PERICENTER"),
            meanAnomaly: number("MEAN_ANOMALY"),
            revAtEpoch: number("REV_AT_EPOCH"),
            bstar: number("BSTAR"),
            semimajorAxis: number("SEMIMAJOR_AXIS"),
            apoapsis: number("APOAPSIS"),
            periapsis: number("PERIAPSIS")
        };

        satellites.push({
            ...satellite,
            orbitalRegime: classifyOrbitalRegime(satellite)
        });
    }

    return satellites;
}

/**
 * Returns the normalized satellite network value.
 * @param value - Value to use for this operation.
 */
function networkValue(value: string, csvRowNumber: number): SatelliteNetwork {
    if (!/^[0-7]$/.test(value)) {
        throw new Error(`Invalid network code in satellite CSV row ${csvRowNumber}: "${value}".`);
    }

    const network =
        SATELLITE_NETWORK_CODE_TO_NAME[value as keyof typeof SATELLITE_NETWORK_CODE_TO_NAME];
    if (network) return network;
    throw new Error(`Invalid network code in satellite CSV row ${csvRowNumber}: "${value}".`);
}

/**
 * Returns the normalized satellite type value.
 * @param value - Value to use for this operation.
 */
function satelliteTypeValue(value: string, csvRowNumber: number): SatelliteType {
    if (!/^[0-4]$/.test(value)) {
        throw new Error(
            `Invalid object type code in satellite CSV row ${csvRowNumber}: "${value}".`
        );
    }

    const label = objectTypeLabel(Number(value));
    if (SATELLITE_TYPE_NAMES.has(label)) return label as SatelliteType;
    throw new Error(`Invalid object type code in satellite CSV row ${csvRowNumber}: "${value}".`);
}

/**
 * Expands a shortened COSPAR identifier to its full form.
 */
function expandCosparId(id: string, launchDate: string): string {
    if (/^\d{4}-\d{3}[A-Z]{1,3}$/.test(id) || !/^\d{3}[A-Z]{1,3}$/.test(id)) {
        return id;
    }

    const year = launchDate.slice(0, 4);
    return /^\d{4}$/.test(year) ? `${year}-${id}` : id;
}
