import { publicAssetUrl } from "./public-asset-url";

/**
 * Loads and validates a GLSL source file from the public shaders directory.
 */
export async function loadShaderSource(fileName: string, signal?: AbortSignal): Promise<string> {
    const url = publicAssetUrl("shaders/" + fileName);
    const response = await fetch(url, { cache: "no-cache", signal });
    if (!response.ok) {
        throw new Error(
            'Could not load the local shader source "' +
                fileName +
                '" from ' +
                (response.url || url) +
                " (HTTP " +
                response.status +
                ")."
        );
    }

    const source = (await response.text()).replace(/^\uFEFF/, "");
    if (!source.trimStart().startsWith("#version 300 es")) {
        const preview = source.trimStart().slice(0, 80).replace(/\s+/g, " ");
        throw new Error(
            'The local shader source "' +
                fileName +
                '" from ' +
                (response.url || url) +
                ' is not GLSL. The server may have returned an HTML fallback: "' +
                preview +
                '".'
        );
    }

    return source;
}
