import type { LandMeshes } from "../geometry/map-geometry.model";
import type { MapCity } from "../../models/map-city.model";

export interface MapShaderSources {
    landVertex: string;
    landFragment: string;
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
    cityVertex: string;
    cityFragment: string;
}

export interface MapAssets {
    landMeshes: LandMeshes;
    cities: readonly MapCity[];
    shaders: MapShaderSources;
}
