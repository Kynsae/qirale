import { environment } from "../../../environments/environment";

/** Resolves a CDN asset path against the current environment's CDN origin. */
export function cdnUrl(path: string): string {
    return new URL(path, `${environment.cdnOrigin}/`).toString();
}
