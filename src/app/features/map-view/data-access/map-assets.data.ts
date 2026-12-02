import { Service, inject } from "@angular/core";
import type { MapAssets } from "../engine/assets/map-assets.model";
import type { LandMeshes } from "../engine/geometry/map-geometry.model";
import { parseCitiesCsv } from "./parse-cities-csv";
import { parseCountriesCsv } from "./parse-countries-csv";
import { publicAssetUrl } from "../../../core/utils/public-asset-url";
import { AppLoaderManager, APP_LOAD_TASK_IDS } from "../../../core/services/app-loader-manager";

/**
 * Defines the map worker response type.
 */
type MapWorkerResponse =
    { kind: "success"; landMeshes: LandMeshes } | { kind: "error"; message: string };

// Nineteen map resources plus the renderer setup performed after they finish loading.
const MAP_ASSET_LOAD_STEPS = 20;

/**
 * Defines the map assets data class.
 */
@Service()
export class MapAssetsData {
    private readonly appLoaderManager = inject(AppLoaderManager);

    /**
     * Loads the requested resource.
     */
    async load(): Promise<MapAssets> {
        const shapefileUrl = publicAssetUrl("map-view/data/ne_50m_admin_0_countries.shp");
        let completedLoads = 0;
        /**
         * Tracks an in-flight map asset request for cleanup.
         */
        const track = <T>(promise: Promise<T>): Promise<T> =>
            promise.then((value) => {
                completedLoads += 1;
                this.appLoaderManager.reportProgress(
                    APP_LOAD_TASK_IDS.mapAssets,
                    completedLoads / MAP_ASSET_LOAD_STEPS
                );
                return value;
            });

        try {
            const [
                landMeshes,
                cities,
                countryLabels,
                landVertex,
                landFragment,
                mercatorOceanVertex,
                mercatorOceanFragment,
                mercatorSunlightVertex,
                mercatorSunlightFragment,
                borderVertex,
                borderFragment,
                globeVertex,
                globeFragment,
                atmosphereVertex,
                atmosphereFragment,
                satelliteVertex,
                satelliteFragment,
                orbitVertex,
                orbitFragment
            ] = await Promise.all([
                track(this.buildLandMeshesInWorker(shapefileUrl)),
                track(loadCities()),
                track(loadCountryLabels()),
                track(loadShaderSource("mercator-land.vert.glsl")),
                track(loadShaderSource("mercator-land.frag.glsl")),
                track(loadShaderSource("mercator-ocean.vert.glsl")),
                track(loadShaderSource("mercator-ocean.frag.glsl")),
                track(loadShaderSource("mercator-sunlight.vert.glsl")),
                track(loadShaderSource("mercator-sunlight.frag.glsl")),
                track(loadShaderSource("mercator-borders.vert.glsl")),
                track(loadShaderSource("mercator-borders.frag.glsl")),
                track(loadShaderSource("globe-geometry.vert.glsl")),
                track(loadShaderSource("globe-geometry.frag.glsl")),
                track(loadShaderSource("atmosphere.vert.glsl")),
                track(loadShaderSource("atmosphere.frag.glsl")),
                track(loadShaderSource("satellite-points.vert.glsl")),
                track(loadShaderSource("satellite-points.frag.glsl")),
                track(loadShaderSource("satellite-orbit.vert.glsl")),
                track(loadShaderSource("satellite-orbit.frag.glsl"))
            ]);

            return {
                landMeshes,
                cities,
                countryLabels,
                shaders: {
                    landVertex,
                    landFragment,
                    mercatorOceanVertex,
                    mercatorOceanFragment,
                    mercatorSunlightVertex,
                    mercatorSunlightFragment,
                    borderVertex,
                    borderFragment,
                    globeVertex,
                    globeFragment,
                    atmosphereVertex,
                    atmosphereFragment,
                    satelliteVertex,
                    satelliteFragment,
                    orbitVertex,
                    orbitFragment
                }
            };
        } catch (error) {
            this.appLoaderManager.failTask(APP_LOAD_TASK_IDS.mapAssets, error);
            throw error;
        }
    }

    /**
     * Builds land meshes in worker.
     */
    private buildLandMeshesInWorker(shapefileUrl: string): Promise<LandMeshes> {
        if (typeof Worker === "undefined") {
            return Promise.reject(new Error("Web Workers are unavailable in this browser."));
        }

        const worker = new Worker(
            new URL("../engine/geometry/map-assets.worker", import.meta.url),
            {
                type: "module"
            }
        );

        return new Promise((resolve, reject) => {
            /**
             * Cancels pending asset requests and releases generated object URLs.
             */
            const cleanup = (): void => {
                worker.terminate();
                worker.onmessage = null;
                worker.onerror = null;
                worker.onmessageerror = null;
            };

            worker.onmessage = (event: MessageEvent<MapWorkerResponse>): void => {
                cleanup();
                if (event.data.kind === "success") {
                    resolve(event.data.landMeshes);
                } else {
                    reject(new Error(event.data.message));
                }
            };
            worker.onerror = (event: ErrorEvent): void => {
                cleanup();
                reject(new Error(event.message || "The map geometry worker failed."));
            };
            worker.onmessageerror = (): void => {
                cleanup();
                reject(new Error("Could not read the map geometry worker response."));
            };

            worker.postMessage(shapefileUrl);
        });
    }
}

/**
 * Loads cities.
 */
async function loadCities(): Promise<ReturnType<typeof parseCitiesCsv>> {
    return parseCitiesCsv(await loadMapCsv("cities.csv", "cities"));
}

/**
 * Loads country labels.
 */
async function loadCountryLabels(): Promise<ReturnType<typeof parseCountriesCsv>> {
    return parseCountriesCsv(await loadMapCsv("countries.csv", "countries"));
}

/**
 * Loads map CSV.
 */
async function loadMapCsv(fileName: string, datasetName: string): Promise<string> {
    const url = publicAssetUrl(`map-view/data/${fileName}`);
    const response = await fetch(url, { cache: "no-cache" });
    if (!response.ok) {
        throw new Error(
            `Could not load the ${datasetName} dataset from ${response.url || url} (HTTP ${response.status}).`
        );
    }
    return response.text();
}

/**
 * Loads shader source.
 */
async function loadShaderSource(fileName: string): Promise<string> {
    const url = publicAssetUrl(`map-view/shaders/${fileName}`);
    const response = await fetch(url, { cache: "no-cache" });
    if (!response.ok) {
        throw new Error(
            `Could not load the local shader source "${fileName}" from ${response.url || url} (HTTP ${response.status}).`
        );
    }
    const source = (await response.text()).replace(/^\uFEFF/, "");
    if (!source.trimStart().startsWith("#version 300 es")) {
        const preview = source.trimStart().slice(0, 80).replace(/\s+/g, " ");
        throw new Error(
            `The local shader source "${fileName}" from ${response.url || url} is not GLSL. ` +
                `The server may have returned the app's HTML fallback: "${preview}".`
        );
    }
    return source;
}
