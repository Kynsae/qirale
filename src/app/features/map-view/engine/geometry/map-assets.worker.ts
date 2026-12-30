import type { LandMeshes } from "./map-geometry.model";
import { parseLandMeshesBinary } from "./map-geometry-binary";

/**
 * Defines the map worker response type.
 */
type MapWorkerResponse =
    { kind: "success"; landMeshes: LandMeshes } | { kind: "error"; message: string };

/**
 * Describes the map worker scope contract.
 */
interface MapWorkerScope {
    onmessage: ((event: MessageEvent<string>) => void) | null;
    /**
     * Sends a message from the worker to its caller.
     */
    postMessage(message: MapWorkerResponse, transfer: Transferable[]): void;
}

/**
 * WORKER SCOPE
 */
const workerScope = self as unknown as MapWorkerScope;

workerScope.onmessage = async ({ data: meshUrl }): Promise<void> => {
    try {
        const landMeshes = await loadCompiledLandMeshes(meshUrl);

        const transfer = new Set<Transferable>([
            landMeshes.globeSurface.buffer as ArrayBuffer,
            landMeshes.mercatorSurface.buffer as ArrayBuffer,
            landMeshes.countryBorderLines.buffer as ArrayBuffer,
            landMeshes.countryBorderGeoLines.buffer as ArrayBuffer
        ]);
        workerScope.postMessage({ kind: "success", landMeshes }, [...transfer]);
    } catch (error) {
        workerScope.postMessage(
            {
                kind: "error",
                message:
                    error instanceof Error ? error.message : "Could not load compiled map geometry."
            },
            []
        );
    }
};

async function loadCompiledLandMeshes(url: string): Promise<LandMeshes> {
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`Could not load compiled map geometry (HTTP ${response.status}).`);
    }

    let buffer = await response.arrayBuffer();
    const signature = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 2));
    if (signature[0] === 0x1f && signature[1] === 0x8b) {
        if (typeof DecompressionStream === "undefined") {
            throw new Error("Gzip decompression is unavailable in this browser.");
        }
        const decompressed = new Blob([buffer])
            .stream()
            .pipeThrough(new DecompressionStream("gzip"));
        buffer = await new Response(decompressed).arrayBuffer();
    }

    return parseLandMeshesBinary(buffer);
}
