# Satview

A small Angular map viewer using a native WebGL2 renderer.

## Project layout

- `src/app/` contains the app shell, routes, and providers.
- `src/app/features/map-view/` contains the map screen and its styles.
- `src/app/features/map-view/engine/` contains shapefile geometry processing and the WebGL2 renderer.
- `public/data/` contains the local Natural Earth country data.
- `public/shaders/` contains the GLSL vertex and fragment shaders.

## Development

Run `npm start` to start the Angular development server, then open `http://localhost:4200/`.

Run `npm run build` to create a production build in `dist/`.

## Data 

https://www.space-track.org/basicspacedata/query/class/satcat/format/csv

https://www.space-track.org/basicspacedata/query/class/gp/format/csv