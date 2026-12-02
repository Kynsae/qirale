import { parsePolygonShapefile } from "../data/shapefile-parser";
import type { LandMeshes } from "./map-geometry.model";
import { buildLandMeshes } from "./land-mesh-builder";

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

workerScope.onmessage = async ({ data: shapefileUrl }): Promise<void> => {
    try {
        const shapefileResponse = await fetch(shapefileUrl);
        if (!shapefileResponse.ok) {
            throw new Error(
                `Could not load the local map data (HTTP ${shapefileResponse.status}).`
            );
        }

        const polygons = parsePolygonShapefile(await shapefileResponse.arrayBuffer());
        const landMeshes = buildLandMeshes(polygons);

        workerScope.postMessage({ kind: "success", landMeshes }, [
            landMeshes.globeSurface.buffer as ArrayBuffer,
            landMeshes.mercatorSurface.buffer as ArrayBuffer,
            landMeshes.countryBorderLines.buffer as ArrayBuffer,
            landMeshes.countryBorderGeoLines.buffer as ArrayBuffer
        ]);
    } catch (error) {
        workerScope.postMessage(
            {
                kind: "error",
                message:
                    error instanceof Error ? error.message : "Could not build the map geometry."
            },
            []
        );
    }
};
