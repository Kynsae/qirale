import type { LandMeshes } from './map-geometry';

export interface MapShaderSources {
  oceanVertex: string;
  oceanFragment: string;
  landVertex: string;
  landFragment: string;
  borderVertex: string;
  borderFragment: string;
  globeVertex: string;
  globeFragment: string;
  atmosphereVertex: string;
  atmosphereFragment: string;
}

export interface MapAssets {
  landMeshes: LandMeshes;
  shaders: MapShaderSources;
}
