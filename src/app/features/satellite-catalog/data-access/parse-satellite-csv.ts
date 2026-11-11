import type { Satellite } from "../domain/satellite.model";
import { classifyOrbitalRegime } from "../domain/orbital-regime";
import { SATELLITE_NETWORKS, type SatelliteNetwork } from "../domain/satellite-networks.data";
import { SATELLITE_TYPES, type SatelliteType } from "../domain/satellite-types.data";

/** CONSTANTS */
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
const SATELLITE_NETWORK_NAMES = new Set<string>(Object.values(SATELLITE_NETWORKS));
const SATELLITE_TYPE_NAMES = new Set<string>(Object.values(SATELLITE_TYPES));

export function parseSatelliteCsv(csvData: string): Satellite[] {
    const [headerRow, ...dataRows] = parseCsvRows(csvData.replace(/^\uFEFF/, ""));
    if (!headerRow) {
        throw new Error("The satellite CSV is empty or has no header.");
    }

    const columnIndexes = new Map(headerRow.map((column, index) => [column.trim(), index]));
    for (const column of SATELLITE_COLUMNS) {
        if (!columnIndexes.has(column)) {
            throw new Error(`The satellite CSV is missing the "${column}" column.`);
        }
    }

    const rows = dataRows.filter((row) => row.some((value) => value.trim() !== ""));
    return rows.map((row, index) => {
        const csvRowNumber = index + 2;
        const get = (column: (typeof SATELLITE_COLUMNS)[number]): string => {
            const columnIndex = columnIndexes.get(column);
            if (columnIndex === undefined || columnIndex >= row.length) {
                throw new Error(`Satellite CSV row ${csvRowNumber} is missing "${column}".`);
            }
            return row[columnIndex].trim();
        };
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

        return {
            ...satellite,
            orbitalRegime: classifyOrbitalRegime(satellite)
        };
    });
}

function networkValue(value: string, csvRowNumber: number): SatelliteNetwork {
    if (SATELLITE_NETWORK_NAMES.has(value)) return value as SatelliteNetwork;
    throw new Error(`Invalid network in satellite CSV row ${csvRowNumber}: "${value}".`);
}

function satelliteTypeValue(value: string, csvRowNumber: number): SatelliteType {
    if (SATELLITE_TYPE_NAMES.has(value)) return value as SatelliteType;
    throw new Error(`Invalid object type in satellite CSV row ${csvRowNumber}: "${value}".`);
}

function expandCosparId(id: string, launchDate: string): string {
    if (/^\d{4}-\d{3}[A-Z]{1,3}$/.test(id) || !/^\d{3}[A-Z]{1,3}$/.test(id)) {
        return id;
    }

    const year = launchDate.slice(0, 4);
    return /^\d{4}$/.test(year) ? `${year}-${id}` : id;
}

function parseCsvRows(csv: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = "";
    let insideQuotes = false;

    for (let index = 0; index < csv.length; index += 1) {
        const character = csv[index];

        if (insideQuotes) {
            if (character === '"' && csv[index + 1] === '"') {
                field += '"';
                index += 1;
            } else if (character === '"') {
                insideQuotes = false;
            } else {
                field += character;
            }
            continue;
        }

        if (character === '"' && field.length === 0) {
            insideQuotes = true;
        } else if (character === ",") {
            row.push(field);
            field = "";
        } else if (character === "\n" || character === "\r") {
            row.push(field);
            rows.push(row);
            row = [];
            field = "";
            if (character === "\r" && csv[index + 1] === "\n") index += 1;
        } else {
            field += character;
        }
    }

    if (insideQuotes) {
        throw new Error("The satellite CSV contains an unterminated quoted field.");
    }
    if (field.length > 0 || row.length > 0) {
        row.push(field);
        rows.push(row);
    }

    return rows;
}
