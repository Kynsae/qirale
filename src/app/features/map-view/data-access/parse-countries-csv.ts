import { parseCsvRows } from "../../../core/utils/parse-csv-rows";
import type { MapCountryLabel } from "../models/map-country-label.model";

const REQUIRED_COLUMNS = ["RANK", "NAME_EN", "LATITUDE", "LONGITUDE"] as const;

/**
 * Parse the compact country CSV into validated Natural Earth label points.
 */
export function parseCountriesCsv(csvData: string): MapCountryLabel[] {
    const rows = parseCsvRows(csvData.replace(/^\uFEFF/, ""));
    const [headerRow, ...dataRows] = rows;
    if (!headerRow) throw new Error("The countries CSV is empty or has no header.");

    const columnIndexes = new Map(headerRow.map((column, index) => [column.trim(), index]));
    for (const column of REQUIRED_COLUMNS) {
        if (!columnIndexes.has(column)) {
            throw new Error(`The countries CSV is missing the "${column}" column.`);
        }
    }

    const labels: MapCountryLabel[] = [];
    for (const [index, row] of dataRows.entries()) {
        if (row.every((value) => value.trim() === "")) continue;

        const csvRowNumber = index + 2;
        /**
         * Returns the CSV field at the requested column index.
         */
        const get = (column: (typeof REQUIRED_COLUMNS)[number]): string => {
            const columnIndex = columnIndexes.get(column);
            if (columnIndex === undefined || columnIndex >= row.length) {
                throw new Error(`Countries CSV row ${csvRowNumber} is missing "${column}".`);
            }
            return row[columnIndex]!.trim();
        };
        /**
         * Parses a finite number from the requested CSV field.
         */
        const number = (column: "LATITUDE" | "LONGITUDE"): number => {
            const value = get(column);
            const parsed = Number(value);
            if (!value || !Number.isFinite(parsed)) {
                throw new Error(
                    `Invalid number in countries CSV row ${csvRowNumber}, column "${column}".`
                );
            }
            return parsed;
        };

        const name = get("NAME_EN");
        const rankValue = get("RANK");
        const latitude = number("LATITUDE");
        const longitude = number("LONGITUDE");
        if (!name) throw new Error(`Countries CSV row ${csvRowNumber} has an empty country name.`);
        if (latitude < -90 || latitude > 90) {
            throw new Error(`Countries CSV row ${csvRowNumber} has an out-of-range latitude.`);
        }
        if (longitude < -180 || longitude > 180) {
            throw new Error(`Countries CSV row ${csvRowNumber} has an out-of-range longitude.`);
        }

        const labelRank = rankValue ? Number(rankValue) : Number.POSITIVE_INFINITY;
        labels.push({
            name,
            latitude,
            longitude,
            labelRank:
                Number.isInteger(labelRank) && labelRank >= 0 ? labelRank : Number.POSITIVE_INFINITY
        });
    }

    if (labels.length === 0) throw new Error("The countries CSV contains no country labels.");
    return labels;
}
