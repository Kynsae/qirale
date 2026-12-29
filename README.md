![QIRALE](docs/images/banner.webp)

<div align="center">
  <h1>
    QIRALE
  </h1>

  <p>
    Track satellites and space debris from published orbital data. View calculated positions on a globe, a 2D map, or a local polar sky plot. Search the catalog, inspect objects, and explore their motion through time.
  </p>
</div>


## About The Project

### Follow and predict orbits
Follow a selected object on the globe or map and display its predicted orbit.

![QIRALE](docs/images/app_1.webp)

### Compare the catalog
Color satellites by category or by values such as altitude and speed. Legends show categories and numeric ranges.

![Colorize](docs/images/app_5.webp)

### See all orbits
Show predicted orbital paths for the whole catalog at once. This view can be resource-intensive.

![All satellite orbits](docs/images/app_6.webp)

### Decay Prediction (BETA)
View the estimated decay time and location for objects with a decay prediction.

![Impact Prediction](docs/images/app_2.webp)

### 3D Models
See some satellites in 3D inside your browser.

![Satellite 3D Models](docs/images/app_3.webp)

### Skymap
See satellites above the horizon at your location on a polar sky plot.

![Skymap](docs/images/app_4.webp)


### And More

- <b>Find objects fast: </b>Search by name or COSPAR/NORAD identifier, then filter and sort results.

- <b>Move through time: </b>Choose a simulation date and time, change playback speed, or reset to now.

- <b>Detailed object data: </b>Inspect catalog information and calculated orbital details for each object.

- <b>Customize map layers: </b>Toggle satellite coverage, the coordinate grid, sunlight, and geographic labels to add context to the globe and map.

## Run Locally

### Requirements

- Node.js and npm
- A browser with WebGL2 support
- Python 3.10+ only if rebuilding the satellite catalog

From the repository root, install the dependencies and start the development server:

```sh
npm install
npm start
```

Open [http://localhost:4200](http://localhost:4200) in your browser.

### Building the satellite catalog

Local development uses the checked-in catalog files in `public/data/satellites/`. They are snapshots and are not maintained for production; the deployed app reads the refreshed catalog from the CDN.

To build or update the checked-in satellite catalog see
[Build the satellite catalog](docs/satellite-data-refresh.md#build-the-satellite-catalog).


## Data Sources

The app uses publicly available satellite and map data. [Satellite data refresh setup](docs/satellite-data-refresh.md) describes the scheduled Vercel refresh and storage configuration.

### Satellites

- [Space-Track SATCAT data](https://www.space-track.org/basicspacedata/query/class/satcat/format/csv)
- [Space-Track GP data](https://www.space-track.org/basicspacedata/query/class/gp/format/csv)
- [GCAT spacecraft platforms (crosscheck only)](https://planet4589.org/space/gcat/web/platforms/index.html)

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

Decay estimates propagate published orbital elements with SGP4 and search up to five years from
the element epoch for a descending crossing of the 100 km altitude threshold.

This estimate is highly uncertain, and the model is still under development.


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

Qirale does not use trackers or cookies, and the app does not collect personal data or track your activity.

Location access is optional. If you provide your location, it is stored in your browser's local storage and used locally to calculate satellite passes and current orbital metrics. Your coordinates are not sent to Qirale or third parties.

The app does request satellite data and map assets from Qirale's hosting and CDN providers. These services receive standard information associated with web requests.


## License

Original Qirale source code, documentation, and assets are copyright (C) 2026 Kynsae and licensed
under the [GNU Affero General Public License v3.0 only](LICENSE). Satellite and map datasets are
excluded from this license and remain under their respective source terms. Third-party dependencies
and the bundled Draco decoder retain their own licenses and notices.


## Contact

Kynsae - hello@kynsae.com
