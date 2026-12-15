import { parseCsvRows } from "../../../core/utils/parse-csv-rows";

/**
 * Describes a constellation row and its satellite name pattern.
 */
export interface ConstellationCatalogEntry {
    id: number;
    name: string;
    namePattern: string;
}

/**
 * Parses constellation CSV rows used to resolve satellite catalog relations.
 */
export function parseConstellationCatalogCsv(csvData: string): ConstellationCatalogEntry[] {
    const rows = parseCsvRows(csvData.replace(/^\uFEFF/, ""));
    const headerRow = rows[0];
    if (!headerRow) {
        throw new Error("The constellation CSV is empty or has no header.");
    }

    const columnIndexes = new Map(headerRow.map((column, index) => [column.trim(), index]));
    const idIndex = columnIndexes.get("ID");
    const nameIndex = columnIndexes.get("CONSTELLATION_NAME");
    const patternIndex = columnIndexes.get("NAME_PATTERN");
    if (idIndex === undefined || nameIndex === undefined || patternIndex === undefined) {
        throw new Error(
            "The constellation CSV must contain ID, CONSTELLATION_NAME, and NAME_PATTERN columns."
        );
    }

    const entries: ConstellationCatalogEntry[] = [];
    const ids = new Set<number>();
    const names = new Set<string>();
    for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
        const row = rows[rowIndex]!;
        if (!row.some((value) => value.trim() !== "")) continue;

        const rowNumber = rowIndex + 1;
        const idValue = row[idIndex]?.trim() ?? "";
        const name = row[nameIndex]?.trim() ?? "";
        const namePattern = row[patternIndex]?.trim() ?? "";
        const id = Number(idValue);
        if (!/^\d+$/.test(idValue) || !Number.isSafeInteger(id)) {
            throw new Error(`Invalid constellation ID in CSV row ${rowNumber}: "${idValue}".`);
        }
        if (!name || !namePattern) {
            throw new Error(`Constellation CSV row ${rowNumber} needs a name and name pattern.`);
        }
        if (ids.has(id)) {
            throw new Error(`Constellation CSV row ${rowNumber} repeats ID ${id}.`);
        }
        const normalizedName = name.toLocaleLowerCase();
        if (names.has(normalizedName)) {
            throw new Error(`Constellation CSV row ${rowNumber} repeats name "${name}".`);
        }

        ids.add(id);
        names.add(normalizedName);
        entries.push({ id, name, namePattern });
    }

    if (entries.length === 0) {
        throw new Error("The constellation CSV contains no constellation entries.");
    }
    return entries;
}
