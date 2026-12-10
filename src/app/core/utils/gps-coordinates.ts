import type { GPSCoordinates } from "../models/geo/gps-coordinates.model";

const DECIMAL_NUMBER_PATTERN = "[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)";
const DECIMAL_COORDINATE_PATTERN = new RegExp(
    `^\\s*(${DECIMAL_NUMBER_PATTERN})\\s*°?\\s*([NSEW])?\\s*$`,
    "i"
);
const DECIMAL_PAIR_PATTERN = new RegExp(
    `^\\s*(${DECIMAL_NUMBER_PATTERN})\\s*°?\\s*([NS])?\\s*,\\s*(${DECIMAL_NUMBER_PATTERN})\\s*°?\\s*([EW])?\\s*$`,
    "i"
);
const LABELLED_PAIR_PATTERN = /^\s*lat(?:itude)?\s*:\s*(.+?)\s*,\s*lon(?:gitude)?\s*:\s*(.+)\s*$/i;
const DMS_COORDINATE_PATTERN = String.raw`(\d+(?:\.\d+)?)\s*°\s*(\d+(?:\.\d+)?)\s*['′]\s*(\d+(?:\.\d+)?)\s*["″]\s*([NSEW])`;
const DMS_PAIR_PATTERN = new RegExp(
    `^\\s*${DMS_COORDINATE_PATTERN}(?:\\s*,\\s*|\\s+)${DMS_COORDINATE_PATTERN}\\s*$`,
    "i"
);

/**
 * Parses supported decimal-degree and degrees-minutes-seconds coordinate formats.
 * @param value Coordinates in latitude, longitude order.
 * @returns Coordinates normalized to five decimal places.
 */
export function parseGpsCoordinates(value: string): GPSCoordinates {
    const input = unwrapCoordinates(value.trim());
    const dmsMatch = DMS_PAIR_PATTERN.exec(input);
    if (dmsMatch) {
        return normalizeGpsCoordinates(
            parseDmsCoordinate(dmsMatch[1], dmsMatch[2], dmsMatch[3], dmsMatch[4], "latitude"),
            parseDmsCoordinate(dmsMatch[5], dmsMatch[6], dmsMatch[7], dmsMatch[8], "longitude")
        );
    }

    const labelledMatch = LABELLED_PAIR_PATTERN.exec(input);
    if (labelledMatch) {
        return normalizeGpsCoordinates(
            parseDecimalCoordinate(labelledMatch[1], "latitude"),
            parseDecimalCoordinate(labelledMatch[2], "longitude")
        );
    }

    const decimalMatch = DECIMAL_PAIR_PATTERN.exec(input);
    if (decimalMatch) {
        return normalizeGpsCoordinates(
            parseDecimalCoordinate(decimalMatch[1], "latitude", decimalMatch[2]),
            parseDecimalCoordinate(decimalMatch[3], "longitude", decimalMatch[4])
        );
    }

    throw new TypeError(
        "Enter GPS coordinates as decimal degrees or degrees, minutes, and seconds."
    );
}

/**
 * Parses a stored coordinate array or migrates a previously saved coordinate string.
 * @param value The value read from localStorage.
 * @returns Coordinates normalized to five decimal places.
 */
export function parseStoredGpsCoordinates(value: string): GPSCoordinates {
    try {
        const stored: unknown = JSON.parse(value);
        if (
            Array.isArray(stored) &&
            stored.length === 2 &&
            typeof stored[0] === "number" &&
            typeof stored[1] === "number"
        ) {
            return normalizeGpsCoordinates(stored[0], stored[1]);
        }
    } catch {
        // Previously saved locations used a comma-separated string.
    }

    return parseGpsCoordinates(value);
}

/**
 * Validates and rounds a latitude/longitude pair.
 * @param latitude Latitude in decimal degrees.
 * @param longitude Longitude in decimal degrees.
 * @returns A [latitude, longitude] tuple rounded to five decimal places.
 */
export function normalizeGpsCoordinates(latitude: number, longitude: number): GPSCoordinates {
    if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        latitude < -90 ||
        latitude > 90 ||
        longitude < -180 ||
        longitude > 180
    ) {
        throw new RangeError(
            "Latitude must be between -90 and 90 and longitude between -180 and 180."
        );
    }

    const roundedLatitude = Number(latitude.toFixed(5));
    const roundedLongitude = Number(longitude.toFixed(5));
    return [
        Object.is(roundedLatitude, -0) ? 0 : roundedLatitude,
        Object.is(roundedLongitude, -0) ? 0 : roundedLongitude
    ];
}

/**
 * Serializes a coordinate tuple using the app's five-decimal array format.
 * @param coordinates Coordinates in latitude, longitude order.
 * @returns A string such as [40.71273, -74.00602].
 */
export function serializeGpsCoordinates([latitude, longitude]: GPSCoordinates): string {
    return `[${latitude.toFixed(5)}, ${longitude.toFixed(5)}]`;
}

/**
 * Unwraps longitudes so adjacent coordinates remain continuous.
 * @param value - Value to use for this operation.
 */
function unwrapCoordinates(value: string): string {
    if (value.startsWith("[") && value.endsWith("]")) return value.slice(1, -1).trim();
    if (value.startsWith("(") && value.endsWith(")")) return value.slice(1, -1).trim();
    if (
        value.startsWith("[") ||
        value.endsWith("]") ||
        value.startsWith("(") ||
        value.endsWith(")")
    ) {
        throw new TypeError("Coordinate brackets or parentheses must be balanced.");
    }
    return value;
}

/**
 * Parses decimal coordinate.
 * @param value - Value to use for this operation.
 */
function parseDecimalCoordinate(
    value: string,
    axis: "latitude" | "longitude",
    hemisphere?: string
): number {
    const match = DECIMAL_COORDINATE_PATTERN.exec(value);
    if (!match) throw new TypeError("Enter a valid decimal coordinate.");

    const numericValue = Number(match[1]);
    const direction = (hemisphere ?? match[2])?.toUpperCase();
    const isLatitude = axis === "latitude";
    if (
        direction &&
        (isLatitude
            ? direction !== "N" && direction !== "S"
            : direction !== "E" && direction !== "W")
    ) {
        throw new TypeError(`Use ${isLatitude ? "N or S" : "E or W"} for ${axis}.`);
    }

    if (!direction) return numericValue;

    const directionSign = direction === "S" || direction === "W" ? -1 : 1;
    let explicitSign: -1 | 1 | null = null;
    if (match[1].startsWith("-")) explicitSign = -1;
    else if (match[1].startsWith("+")) explicitSign = 1;

    if (explicitSign !== null && explicitSign !== directionSign) {
        throw new TypeError("The coordinate sign conflicts with its hemisphere.");
    }

    return Math.abs(numericValue) * directionSign;
}

/**
 * Parses dms coordinate.
 */
function parseDmsCoordinate(
    degreesText: string,
    minutesText: string,
    secondsText: string,
    hemisphere: string,
    axis: "latitude" | "longitude"
): number {
    const direction = hemisphere.toUpperCase();
    const isLatitude = axis === "latitude";
    if (
        isLatitude ? direction !== "N" && direction !== "S" : direction !== "E" && direction !== "W"
    ) {
        throw new TypeError(`Use ${isLatitude ? "N or S" : "E or W"} for ${axis}.`);
    }

    const degrees = Number(degreesText);
    const minutes = Number(minutesText);
    const seconds = Number(secondsText);
    if (minutes >= 60 || seconds >= 60) {
        throw new RangeError(
            "Degrees, minutes, and seconds must use minutes and seconds below 60."
        );
    }

    const magnitude = degrees + minutes / 60 + seconds / 3600;
    return magnitude * (direction === "S" || direction === "W" ? -1 : 1);
}
