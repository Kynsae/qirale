import type { Satellite } from "../../../core/models/satellite/satellite.model";

export const CATEGORY_PROPERTIES = [
    { key: "network", label: "NETWORK" },
    { key: "type", label: "TYPE" },
    { key: "orbitalRegime", label: "ORBITAL REGIME" },
    { key: "owner", label: "OWNER" },
    { key: "launchSite", label: "LAUNCH SITE" }
] as const;

export const VALUE_PROPERTIES = [
    { key: "speed", label: "SPEED", unit: "KM/H" },
    { key: "altitude", label: "ALTITUDE", unit: "KM" },
    { key: "brightness", label: "BRIGHTNESS", unit: "%" },
    { key: "elevation", label: "ELEVATION", unit: "DEG" },
    { key: "azimuth", label: "AZIMUTH", unit: "DEG" },
    { key: "latitude", label: "LATITUDE", unit: "DEG" },
    { key: "longitude", label: "LONGITUDE", unit: "DEG" },
    { key: "launchDate", label: "LAUNCH DATE", unit: "" },
    { key: "eccentricity", label: "ECCENTRICITY", unit: "" },
    { key: "raOfAscNode", label: "RIGHT ASCENSION", unit: "DEG" },
    { key: "meanAnomaly", label: "MEAN ANOMALY", unit: "DEG" },
    { key: "revAtEpoch", label: "REVOLUTIONS", unit: "" },
    { key: "bstar", label: "BSTAR", unit: "" }
] as const;

export type CategoryProperty = (typeof CATEGORY_PROPERTIES)[number]["key"];
export type ValueProperty = (typeof VALUE_PROPERTIES)[number]["key"];
export type DynamicProperty =
    "speed" | "altitude" | "brightness" | "elevation" | "azimuth" | "latitude" | "longitude";

const DYNAMIC_PROPERTIES: ReadonlySet<ValueProperty> = new Set([
    "speed",
    "altitude",
    "brightness",
    "elevation",
    "azimuth",
    "latitude",
    "longitude"
]);

export function isDynamicProperty(property: ValueProperty): property is DynamicProperty {
    return DYNAMIC_PROPERTIES.has(property);
}

export function needsObserverLocation(property: ValueProperty): boolean {
    return property === "brightness" || property === "elevation" || property === "azimuth";
}
export type ColorizeSelection =
    { kind: "category"; property: CategoryProperty } | { kind: "value"; property: ValueProperty };

export interface CategoryLegend {
    label: string;
    color: string;
    count: number;
}

export interface NumericLegend {
    min: number;
    median: number;
    max: number;
    position: number;
}

export interface Colorization {
    /** RGB bytes indexed by catalog index. */
    colors: Uint8Array;
    categories: CategoryLegend[];
    numeric: NumericLegend | null;
}

const UNKNOWN_COLOR = [128, 128, 128] as const;
export const GRADIENT_COLORS = Object.freeze({ start: "#BDA69C", end: "#DE4300" });
const GRADIENT_START = hexToRgb(GRADIENT_COLORS.start);
const GRADIENT_END = hexToRgb(GRADIENT_COLORS.end);
const UNKNOWN = "UNKNOWN";
const NUMBER_FORMAT = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const INTEGER_FORMAT = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const SMALL_NUMBER_FORMAT = new Intl.NumberFormat("en", { maximumSignificantDigits: 2 });

function hexToRgb(color: string): readonly [number, number, number] {
    const value = Number.parseInt(color.slice(1), 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function categoryValue(satellite: Satellite, property: CategoryProperty): string {
    return satellite[property]?.trim() || UNKNOWN;
}

export function numericValue(satellite: Satellite, property: ValueProperty): number | null {
    if (isDynamicProperty(property)) return null;
    if (property === "launchDate") {
        const date = satellite.launchDate;
        if (!/^\d{8}$/.test(date)) return null;
        const year = Number(date.slice(0, 4));
        const month = Number(date.slice(4, 6));
        const day = Number(date.slice(6, 8));
        const value = Date.UTC(year, month - 1, day);
        const parsed = new Date(value);
        return parsed.getUTCFullYear() === year &&
            parsed.getUTCMonth() === month - 1 &&
            parsed.getUTCDate() === day
            ? value
            : null;
    }
    const value = satellite[property];
    if (value === null || !Number.isFinite(value)) return null;
    return value;
}

export function numericStats(values: readonly number[]): NumericLegend | null {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!sorted.length) return null;
    const min = sorted[0]!;
    const max = sorted[sorted.length - 1]!;
    const middle = Math.floor(sorted.length / 2);
    const median =
        sorted.length % 2 ? sorted[middle]! : sorted[middle - 1]! / 2 + sorted[middle]! / 2;
    return { min, median, max, position: max === min ? 0.5 : (median - min) / (max - min) };
}

function categoryColor(index: number): readonly [number, number, number] {
    // Golden-angle spacing keeps adjacent categories distinguishable.
    const hue = (index * 137.508 + 12) % 360;
    const saturation = 0.65;
    const lightness = 0.62;
    const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
    const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = lightness - chroma / 2;
    const components =
        hue < 60
            ? [chroma, x, 0]
            : hue < 120
              ? [x, chroma, 0]
              : hue < 180
                ? [0, chroma, x]
                : hue < 240
                  ? [0, x, chroma]
                  : hue < 300
                    ? [x, 0, chroma]
                    : [chroma, 0, x];
    return components.map((value) => Math.round((value + m) * 255)) as [number, number, number];
}

function cssColor(color: readonly number[]): string {
    return `rgb(${color.join(", ")})`;
}

export function buildColorization(
    satellites: readonly Satellite[],
    selection: ColorizeSelection | null,
    dynamicValues: Float64Array | null = null
): Colorization {
    const colors = new Uint8Array(satellites.length * 3);
    if (!selection) {
        colors.fill(255);
        return { colors, categories: [], numeric: null };
    }
    if (selection.kind === "category") {
        const values = satellites.map((satellite) => categoryValue(satellite, selection.property));
        const counts = new Map<string, number>();
        for (const label of values) counts.set(label, (counts.get(label) ?? 0) + 1);
        const labels = [...counts.keys()].sort((a, b) =>
            a === UNKNOWN
                ? 1
                : b === UNKNOWN
                  ? -1
                  : a.localeCompare(b, undefined, { numeric: true })
        );
        const colorByLabel = new Map(
            labels.map(
                (label, index) =>
                    [label, label === UNKNOWN ? UNKNOWN_COLOR : categoryColor(index)] as const
            )
        );
        values.forEach((label, index) => colors.set(colorByLabel.get(label)!, index * 3));
        return {
            colors,
            categories: labels.map((label) => ({
                label,
                color: cssColor(colorByLabel.get(label)!),
                count: counts.get(label)!
            })),
            numeric: null
        };
    }
    const isDynamic = isDynamicProperty(selection.property);
    const values = satellites.map((satellite, index) => {
        if (!isDynamic) return numericValue(satellite, selection.property);
        const value = dynamicValues?.[index];
        return value !== undefined && Number.isFinite(value) ? value : null;
    });
    const stats = numericStats(values.filter((value): value is number => value !== null));
    values.forEach((value, index) => {
        const position =
            value === null || !stats
                ? null
                : stats.max === stats.min
                  ? 0.5
                  : (value - stats.min) / (stats.max - stats.min);
        colors.set(
            position === null
                ? UNKNOWN_COLOR
                : GRADIENT_START.map((start, channel) =>
                      Math.round(start + (GRADIENT_END[channel]! - start) * position)
                  ),
            index * 3
        );
    });
    return {
        colors,
        categories: [],
        numeric: stats
    };
}

export function formatColorizeValue(value: number, property: ValueProperty): string {
    if (property === "launchDate") {
        const date = new Date(value);
        if (!Number.isFinite(date.getTime())) return "—";
        const iso = date.toISOString();
        return iso.includes("T00:00:00.000") && /\.0+Z$/.test(iso)
            ? iso.slice(0, 10)
            : iso.replace("T", " ").replace(/\.0+Z$/, "Z");
    }
    const magnitude = Math.abs(value);
    const formatted =
        magnitude > 10
            ? INTEGER_FORMAT.format(value)
            : magnitude !== 0 && magnitude < 0.05
              ? SMALL_NUMBER_FORMAT.format(value)
              : NUMBER_FORMAT.format(value === 0 ? 0 : value);
    const unit = VALUE_PROPERTIES.find((option) => option.key === property)?.unit;
    return unit ? `${formatted} ${unit}` : formatted;
}
