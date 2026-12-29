import { Service, inject } from "@angular/core";
import type { MapAssets } from "../engine/assets/map-assets.model";
import type { LandMeshes } from "../engine/geometry/map-geometry.model";
import { parseCitiesCsv } from "./parse-cities-csv";
import { parseCountriesCsv } from "./parse-countries-csv";
import { publicAssetUrl } from "../../../core/utils/public-asset-url";
import { loadShaderSource } from "../../../core/utils/load-shader-source";
import { AppLoaderManager, APP_LOAD_TASK_IDS } from "../../../core/services/app-loader-manager";

/**
 * Defines the map worker response type.
 */
type MapWorkerResponse =
    { kind: "success"; landMeshes: LandMeshes } | { kind: "error"; message: string };

/**
 * Defines the map assets data class.
 */
@Service()
export class MapAssetsData {
    private readonly appLoaderManager = inject(AppLoaderManager);

    /**
     * Loads the requested resource.
     */
    public async load(): Promise<MapAssets> {
        const shapefileUrl = publicAssetUrl("data/map/ne_50m_admin_0_countries.shp");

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
                orbitFragment,
                allOrbitsVertex,
                allOrbitsFragment,
                gridGlobeVertex,
                gridGlobeFragment,
                gridMercatorVertex,
                gridMercatorFragment,
                userLocationVertex,
                userLocationFragment,
                coverageGlobeFragment,
                coverageMercatorFragment
            ] = await Promise.all([
                this.buildLandMeshesInWorker(shapefileUrl),
                loadCities(),
                loadCountryLabels(),
                loadShaderSource("mercator-land.vert.glsl"),
                loadShaderSource("mercator-land.frag.glsl"),
                loadShaderSource("mercator-ocean.vert.glsl"),
                loadShaderSource("mercator-ocean.frag.glsl"),
                loadShaderSource("mercator-sunlight.vert.glsl"),
                loadShaderSource("mercator-sunlight.frag.glsl"),
                loadShaderSource("mercator-borders.vert.glsl"),
                loadShaderSource("mercator-borders.frag.glsl"),
                loadShaderSource("globe-geometry.vert.glsl"),
                loadShaderSource("globe-geometry.frag.glsl"),
                loadShaderSource("atmosphere.vert.glsl"),
                loadShaderSource("atmosphere.frag.glsl"),
                loadShaderSource("satellite-points.vert.glsl"),
                loadShaderSource("satellite-points.frag.glsl"),
                loadShaderSource("satellite-orbit.vert.glsl"),
                loadShaderSource("satellite-orbit.frag.glsl"),
                loadShaderSource("satellite-all-orbits.vert.glsl"),
                loadShaderSource("satellite-all-orbits.frag.glsl"),
                loadShaderSource("grid-globe.vert.glsl"),
                loadShaderSource("grid-globe.frag.glsl"),
                loadShaderSource("grid-mercator.vert.glsl"),
                loadShaderSource("grid-mercator.frag.glsl"),
                loadShaderSource("user-location.vert.glsl"),
                loadShaderSource("user-location.frag.glsl"),
                loadShaderSource("coverage-globe.frag.glsl"),
                loadShaderSource("coverage-mercator.frag.glsl")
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
                    orbitFragment,
                    allOrbitsVertex,
                    allOrbitsFragment,
                    gridGlobeVertex,
                    gridGlobeFragment,
                    gridMercatorVertex,
                    gridMercatorFragment,
                    userLocationVertex,
                    userLocationFragment,
                    coverageGlobeFragment,
                    coverageMercatorFragment
                }
            };
        } catch (error) {
            this.appLoaderManager.failTask(APP_LOAD_TASK_IDS.mapAssets);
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
    const url = publicAssetUrl(`data/map/${fileName}`);
    const response = await fetch(url, { cache: "no-cache" });
    if (!response.ok) {
        throw new Error(
            `Could not load the ${datasetName} dataset from ${response.url || url} (HTTP ${response.status}).`
        );
    }
    return response.text();
}
