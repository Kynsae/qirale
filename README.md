# Satview

A small Angular map viewer using a native WebGL2 renderer.

## Project layout

- `src/app/core/` contains application-wide browser services.
- `src/app/features/` contains the dashboard, satellite catalog, and map features.
- `src/app/shared/ui/` contains reusable UI controls and display components.
- `packages/line-art/` is the private, framework independent WebGL2 mesh line-art workspace package.
- `packages/glb-loader/` is the private, framework independent GLB 2.0 and Draco mesh loader package.
- `public/data/satellites.csv` contains the generated satellite catalog.
- `public/map-view/data/` contains the Natural Earth source DBFs and country shapefile, populated places in `cities.csv`, and country labels in `countries.csv`.
- `public/map-view/shaders/` contains the GLSL vertex and fragment shaders.
- `scripts/merge_satellite_data.py` generates the satellite catalog from Space-Track GP and SATCAT CSV files.
- `scripts/generate_map_labels.py` generates `cities.csv` and `countries.csv` from the Natural Earth populated-places and country DBFs.
- [`docs/map-data.md`](docs/map-data.md) describes the map-label conversion pipeline and how to reproduce its datasets.

## Development

Run `npm start` to start the Angular development server, then open `http://localhost:4200/`.

Run `npm run build` to create a production build in `dist/`.

Both reusable packages build automatically before `npm start`, `npm run build`, and `npm run watch`.
Their APIs and local usage instructions are documented in each package's README.

## Data Sources

The list of all our data used.

### Space Track

Satellites characteristics and orbital information.

https://www.space-track.org/basicspacedata/query/class/satcat/format/csv

https://www.space-track.org/basicspacedata/query/class/gp/format/csv

### Natural Earth

Geographic data used to make the mercator/spherical projection. No license.

Map data, populated places:

https://www.naturalearthdata.com/http//www.naturalearthdata.com/download/50m/cultural/ne_50m_populated_places.zip

Map data, country borders and country-label source:

https://www.naturalearthdata.com/http//www.naturalearthdata.com/download/50m/cultural/ne_50m_admin_0_countries.zip
