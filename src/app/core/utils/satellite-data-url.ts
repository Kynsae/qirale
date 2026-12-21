const SATELLITE_DATA_BASE_URL = "https://dns.qirale.com/data/satellites/";

/** Resolves a public satellite dataset file on the satellite data CDN. */
export function satelliteDataUrl(fileName: string): string {
    return new URL(fileName, SATELLITE_DATA_BASE_URL).toString();
}
