import type { LandMeshes } from './map-geometry';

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
}

export interface MapAssets {
  landMeshes: LandMeshes;
  shaders: MapShaderSources;
}
