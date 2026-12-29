import type { LandMeshes } from "../geometry/map-geometry.model";
import type { MapCity } from "../../models/map-city.model";
import type { MapCountryLabel } from "../../models/map-country-label.model";

/**
 * Describes the map shader sources contract.
 */
export interface MapShaderSources {
    landVertex: string;
    landFragment: string;
    mercatorOceanVertex: string;
    mercatorOceanFragment: string;
    mercatorSunlightVertex: string;
    mercatorSunlightFragment: string;
    borderVertex: string;
    borderFragment: string;
    globeVertex: string;
    globeFragment: string;
    atmosphereVertex: string;
    atmosphereFragment: string;
    satelliteVertex: string;
    satelliteFragment: string;
    orbitVertex: string;
    orbitFragment: string;
    allOrbitsVertex: string;
    allOrbitsFragment: string;
    gridGlobeVertex: string;
    gridGlobeFragment: string;
    gridMercatorVertex: string;
    gridMercatorFragment: string;
    userLocationVertex: string;
    userLocationFragment: string;
    coverageGlobeFragment: string;
    coverageMercatorFragment: string;
}

/**
 * Describes the map assets contract.
 */
export interface MapAssets {
    landMeshes: LandMeshes;
    cities: readonly MapCity[];
    countryLabels: readonly MapCountryLabel[];
    shaders: MapShaderSources;
}
