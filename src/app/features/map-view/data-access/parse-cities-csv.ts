import { parseCsvRows } from "../../../core/utils/parse-csv-rows";
import { MAX_CITY_SCALE_RANK, type MapCity } from "../models/map-city.model";

const REQUIRED_COLUMNS = ["RANK", "NAME_EN", "LATITUDE", "LONGITUDE"] as const;

/**
 * Parse the compact populated-places CSV into validated map coordinates.
 */
export function parseCitiesCsv(csvData: string): MapCity[] {
    const rows = parseCsvRows(csvData.replace(/^\uFEFF/, ""));
    const [headerRow, ...dataRows] = rows;
    if (!headerRow) throw new Error("The cities CSV is empty or has no header.");

    const columnIndexes = new Map(headerRow.map((column, index) => [column.trim(), index]));
    for (const column of REQUIRED_COLUMNS) {
        if (!columnIndexes.has(column)) {
            throw new Error(`The cities CSV is missing the "${column}" column.`);
        }
    }

    return dataRows.flatMap((row, index) => {
        if (row.every((value) => value.trim() === "")) return [];

        const csvRowNumber = index + 2;
        /**
         * Returns the CSV field at the requested column index.
         */
        const get = (column: (typeof REQUIRED_COLUMNS)[number]): string => {
            const columnIndex = columnIndexes.get(column);
            if (columnIndex === undefined || columnIndex >= row.length) {
                throw new Error(`Cities CSV row ${csvRowNumber} is missing "${column}".`);
            }
            return row[columnIndex]!.trim();
        };
        /**
         * Parses a finite number from the requested CSV field.
         */
        const number = (column: "RANK" | "LATITUDE" | "LONGITUDE"): number => {
            const value = get(column);
            const parsed = Number(value);
            if (!value || !Number.isFinite(parsed)) {
                throw new Error(
                    `Invalid number in cities CSV row ${csvRowNumber}, column "${column}".`
                );
            }
            return parsed;
        };

        const name = get("NAME_EN");
        const scaleRank = number("RANK");
        const latitude = number("LATITUDE");
        const longitude = number("LONGITUDE");
        if (!name) throw new Error(`Cities CSV row ${csvRowNumber} has an empty place name.`);
        if (!Number.isInteger(scaleRank) || scaleRank < 0) {
            throw new Error(`Cities CSV row ${csvRowNumber} has an invalid scale rank.`);
        }
        if (latitude < -90 || latitude > 90) {
            throw new Error(`Cities CSV row ${csvRowNumber} has an out-of-range latitude.`);
        }
        if (longitude < -180 || longitude > 180) {
            throw new Error(`Cities CSV row ${csvRowNumber} has an out-of-range longitude.`);
        }
        if (scaleRank > MAX_CITY_SCALE_RANK) return [];

        return [{ name, latitude, longitude, scaleRank }];
    });
}
