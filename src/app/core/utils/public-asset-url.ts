/**
 * Resolves a file in `public/` against the app's configured base URL.
 */
export function publicAssetUrl(path: string): string {
    return new URL(path, document.baseURI).toString();
}
