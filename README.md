# Satview

A small Angular map viewer using a native WebGL2 renderer.

## Project layout

- `src/app/core/` contains application-wide browser services.
- `src/app/features/` contains the dashboard, satellite catalog, and map features.
- `src/app/shared/ui/` contains reusable UI controls and display components.
- `public/data/satellites.csv` contains the generated satellite catalog.
- `public/map-view/data/` contains the Natural Earth shapefile.
- `public/map-view/shaders/` contains the GLSL vertex and fragment shaders.
- `scripts/merge_satellite_data.py` generates the satellite catalog from Space-Track GP and SATCAT CSV files.

## Development

Run `npm start` to start the Angular development server, then open `http://localhost:4200/`.

Run `npm run build` to create a production build in `dist/`.

## Data sources

https://www.space-track.org/basicspacedata/query/class/satcat/format/csv

https://www.space-track.org/basicspacedata/query/class/gp/format/csv
