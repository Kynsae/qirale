# Qirale

An Angular satellite viewer with native WebGL2 map and globe rendering.

## Project layout

- `src/app/core/` contains application-wide browser services.
- `src/app/features/` contains the dashboard, satellite catalog, and map features.
- `src/app/shared/components/` contains reusable controls and display components.
- [`packages/line-art/`](packages/line-art/README.md) is a private, framework-independent WebGL2 line-art package.
- [`packages/glb-loader/`](packages/glb-loader/README.md) is a private, framework-independent GLB 2.0 and Draco mesh loader.
- `public/assets/` contains the branding, fonts, and preview images served by the app.
- `public/data/satellites/` contains the generated catalog and the satellite GLB models loaded by the app.
- `public/data/map/` contains the country shapefile and generated map-label CSVs used by the app.
- `public/shaders/` contains the GLSL vertex and fragment shaders.
- `data/space-track/` contains the GP and SATCAT inputs used to generate the app's compact satellite catalog; these source files are not copied into production builds.
- `data/natural-earth/` contains the Natural Earth source DBFs used to generate map labels; they are not copied into production builds.
- `scripts/merge_satellite_data.py` generates the satellite catalog from the Space-Track GP and SATCAT CSV files.
- `scripts/generate_map_labels.py` generates the map-label CSVs from the Natural Earth populated-places and country DBFs.
- [`docs/map-data.md`](docs/map-data.md) describes the map-label conversion pipeline and how to reproduce its datasets.

## Development

Install dependencies with `npm install`. Run `npm start` to start the development server at
`http://localhost:4200/`.

Run `npm run build` to create a production build in `dist/qirale/`.

Satellite selections use `/sat/<COSPAR_ID>` links. Production hosting must serve
`index.html` for these paths so that opening or refreshing a link loads the app.

The workspace packages build automatically before `npm start`, `npm run build`, and `npm run watch`.

## Data sources

The app uses satellite data from Space-Track and map data from Natural Earth.

- [Space-Track SATCAT data](https://www.space-track.org/basicspacedata/query/class/satcat/format/csv)
- [Space-Track GP data](https://www.space-track.org/basicspacedata/query/class/gp/format/csv)
- Natural Earth 1:50m [Admin 0 countries](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-admin-0-countries-2/)
  and [populated places](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-populated-places/)
  provide map geometry and labels. Natural Earth data are in the public domain
  ([terms of use](https://www.naturalearthdata.com/about/terms-of-use/)).

https://planet4589.org/space/gcat/web/platforms/index.html

## Shader profiling

Set `SHADER_FILE` at the top of `public/shader-profiler.js` to a filename in
`public/shaders/`. Run `npm start` and open the app. The shader profiler panel
updates every second with GPU time per draw, draw rate, and sample counts over a
rolling five-second window. Expand or collapse the panel using its heading.

Click **Set baseline** while the scene is drawing, edit the shader, and reload to
compare the current median with the saved baseline. Use the same scene, browser,
GPU, viewport, and device pixel ratio; repeat measurements to account for noise. A
changed browser, GPU, or viewport prevents the percentage comparison. Baselines
are stored locally in the browser and can be cleared from the panel.

Timing covers the complete draw using the matching vertex/fragment pair, not an
individual stage or GPU memory. Sampled GPU milliseconds per second excludes
unmeasured draws. Shaders that are not currently drawing have no recent timings.
GPU timing requires `EXT_disjoint_timer_query_webgl2`; the panel reports when it
is unavailable. Profiling itself adds overhead.
