import { cdnUrl } from "./cdn-url";

/** Resolves a public satellite dataset file on the satellite data CDN. */
export function satelliteDataUrl(fileName: string): string {
    return cdnUrl(`data/satellites/${fileName}`);
}
