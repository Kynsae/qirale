import { Service } from '@angular/core';
import { buildLandMeshes } from '../engine/geometry/land-mesh-builder';
import { parsePolygonShapefile } from '../engine/data/shapefile-parser';
import type { MapAssets } from '../models/map-assets';

@Service()
export class MapAssetsService {
  async load(): Promise<MapAssets> {
    const dataUrl = new URL(
      'map-view/data/ne_50m_admin_0_countries.shp',
      document.baseURI,
    ).toString();
    const [
      response,
      oceanVertex,
      oceanFragment,
      landVertex,
      landFragment,
      borderVertex,
      borderFragment,
      globeVertex,
      globeFragment,
      atmosphereVertex,
      atmosphereFragment,
    ] = await Promise.all([
      fetch(dataUrl),
      loadShaderSource('ocean.vert.glsl'),
      loadShaderSource('ocean.frag.glsl'),
      loadShaderSource('mercator-land.vert.glsl'),
      loadShaderSource('mercator-land.frag.glsl'),
      loadShaderSource('mercator-borders.vert.glsl'),
      loadShaderSource('mercator-borders.frag.glsl'),
      loadShaderSource('globe-geometry.vert.glsl'),
      loadShaderSource('globe-geometry.frag.glsl'),
      loadShaderSource('atmosphere.vert.glsl'),
      loadShaderSource('atmosphere.frag.glsl'),
    ]);

    if (!response.ok) {
      throw new Error(`Could not load the local map data (HTTP ${response.status}).`);
    }

    const polygons = parsePolygonShapefile(await response.arrayBuffer());
    return {
      landMeshes: buildLandMeshes(polygons),
      shaders: {
        oceanVertex,
        oceanFragment,
        landVertex,
        landFragment,
        borderVertex,
        borderFragment,
        globeVertex,
        globeFragment,
        atmosphereVertex,
        atmosphereFragment,
      },
    };
  }
}

async function loadShaderSource(fileName: string): Promise<string> {
  const url = new URL(`map-view/shaders/${fileName}`, document.baseURI).toString();
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) {
    throw new Error(
      `Could not load the local shader source "${fileName}" from ${response.url || url} (HTTP ${response.status}).`,
    );
  }
  const source = (await response.text()).replace(/^\uFEFF/, '');
  if (!source.trimStart().startsWith('#version 300 es')) {
    const preview = source.trimStart().slice(0, 80).replace(/\s+/g, ' ');
    throw new Error(
      `The local shader source "${fileName}" from ${response.url || url} is not GLSL. ` +
        `The server may have returned the app's HTML fallback: "${preview}".`,
    );
  }
  return source;
}
