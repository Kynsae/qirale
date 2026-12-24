![QIRALE](docs/images/banner.webp)

<div align="center">
  <h1>
    QIRALE
  </h1>

  <p>
    Satellites and space debris tracking. It calculates object positions from published orbital data and displays them on a globe, a 2D map, or a local polar sky plot. Search the catalog, inspect an object, and explore its motion through time.
  </p>
</div>


<br>![QIRALE](docs/images/app_1.webp)


## About The Project

- <b>Explore three views: </b>Switch between a 3D globe, a flat world map, and a polar sky plot.

- <b>Find objects fast: </b>Search by name or COSPAR and NORAD identifiers. Filter, Sort.

- <b>Move through time: </b>Choose a simulation date and time, change speed, or reset to now.

- <b>Follow and predict orbits: </b>Follow a selected object across the map or globe, and draw its predicted path.

- <b>Detailed object data: </b>Find as much information you may want to for each object.

- <b>Check local passes: </b>See satellites above the horizon at your location with polar sky plot.

- <b>Compare the catalog: </b>Color satellites by categories or by values such as altitude and speed. Legends show categories and numeric ranges.

- <b>Customize map layers: </b>Toggle satellite coverage, the coordinate grid, sunlight, and geographic labels to add context to the globe and map.

- <b>Explore re-entry estimates: </b>For a selected object with a predicted decay. TDM


## Decay Prediction

![Impact Prediction](docs/images/app_2.webp)


## 3D Models

![Satellite 3D Models](docs/images/app_3.webp)

## Run Locally

### Requirements

- Node.js and npm
- A browser with WebGL2 support
- Python 3.11+ only if rebuilding the satellite catalog

From the repository root, install the dependencies and start the development server:

```sh
npm install
npm start
```

Open [http://localhost:4200](http://localhost:4200) in your browser.

### Making The Data

Local development uses the checked-in catalog files in `public/data/satellites/`, these files are not maintained and must not be used for production.

To build or update the checked-in satellite catalog see
[Build the satellite catalog](docs/satellite-data-refresh.md#build-the-satellite-catalog).


## Data Sources

The app uses publicly available satellite and map data. [Satellite data refresh setup](docs/satellite-data-refresh.md) describes the scheduled Vercel refresh and storage configuration.

### Satellites

- [Space-Track SATCAT data](https://www.space-track.org/basicspacedata/query/class/satcat/format/csv)
- [Space-Track GP data](https://www.space-track.org/basicspacedata/query/class/gp/format/csv)
- [GCAT spacecraft platforms](https://planet4589.org/space/gcat/web/platforms/index.html)

### Maps

- Natural Earth 1:50m [Admin 0 countries](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-admin-0-countries-2/)
  and [populated places](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-populated-places/)
  provide map geometry and labels. Natural Earth data are in the public domain
  ([terms of use](https://www.naturalearthdata.com/about/terms-of-use/)).


## Limitations

### Satellite position accuracy

Qirale calculates satellite positions from published orbital elements using SGP4; it does not
receive live position measurements from satellites. The results depend on the quality and age of
each object's orbital data.
Treat displayed positions and paths as estimates, not as inputs for collision avoidance or other
operational decisions.

### Decay estimates

Decay estimates extend the published orbital elements with SGP4 and identify a predicted
descending crossing of 100 km altitude, using a calculation horizon of up to five years from the
element epoch.

For now the model is highly inacurrate and will be reworked over time.


## Contributing

Qirale is currently in beta, so features and interfaces may change. Contributions from everyone are
welcome, including bug reports, feature ideas, code, documentation, design, and accessibility
improvements.

To contribute, fork the repository, create a branch for your change, and open a pull request with a
clear summary. For interface changes, include screenshots when helpful. For larger changes, open an
issue first to discuss the approach.

Before submitting, run `npm run build` and `npm run format:check`. Contributions to Qirale's original
code and assets are released under the GNU AGPLv3. For satellite or map data, include the source and
applicable terms; those datasets are not covered by Qirale's license.


## Privacy

Qirale does not use trackers or cookies. It does not collect personal data or track your activity.

Location access is optional. If you choose to provide your location, it is stored in your browser's local storage and used locally to calculate satellite passes. Your coordinates are never transmitted to qirale servers or any third parties.

The app does request satellite data and map assets from Qirale's hosting and CDN providers. These services receive standard information associated with web requests.


## License

Original Qirale source code, documentation, and assets are copyright (C) 2026 Kynsae and licensed
under the [GNU Affero General Public License v3.0 only](LICENSE). Satellite and map datasets are
excluded from this license and remain under their respective source terms. Third-party dependencies
and the bundled Draco decoder retain their own licenses and notices.


## Contact

Kynsae - hello@kynsae.com
