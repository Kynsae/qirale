![QIRALE](public/seo/banner.webp)

<div align="center">
  <h1>
    QIRALE
  </h1>

  <p>
    Qirale is a webapp for satellites and space debris. It calculates object positions from published orbital data and displays them on a WebGL2 globe, a 2D map, or a local polar sky plot. Search the catalog, inspect an object, and explore its motion through time.
  </p>
</div>

<br>

![QIRALE](public/seo/app.png)

## About The Project

<table>
  <tr>
    <td width="33%" valign="top" align="left">
      <h3>Explore three views</h3>
      <p>Switch between a 3D globe, a flat world map, and a polar sky plot.</p>
    </td>
    <td width="33%" valign="top" align="left">
      <h3>Find objects fast</h3>
      <p>Search by name or COSPAR and NORAD identifiers. Filter, Sort.</p>
    </td>
    <td width="33%" valign="top" align="left">
      <h3>Move through time</h3>
      <p>Choose a simulation date and time, change speed, or reset to now.</p>
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top" align="left">
      <h3>Follow and predict orbits</h3>
      <p>Follow a selected object across the map or globe, and draw its predicted path.</p>
    </td>
    <td width="33%" valign="top" align="left">
      <h3>Detailed object data</h3>
      <p>Find as much information you may want to for each object.</p>
    </td>
    <td width="33%" valign="top" align="left">
      <h3>Check local passes</h3>
      <p>See satellites above the horizon at your location with polar sky plot.</p>
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top" align="left">
      <h3>Compare the catalog</h3>
      <p>Color satellites by categories or by values such as altitude and speed. Legends show categories and numeric ranges.</p>
    </td>
    <td width="33%" valign="top" align="left">
      <h3>Customize map layers</h3>
      <p>Toggle satellite coverage, the coordinate grid, sunlight, and geographic labels to add context to the globe and map.</p>
    </td>
    <td width="33%" valign="top" align="left">
      <h3>Explore re-entry estimates</h3>
      <p>For a selected object with a predicted decay. TDM</p>
    </td>
  </tr>
</table>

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

The app uses publicly available satellite and map data.

### Satellites

- [Space-Track SATCAT data](https://www.space-track.org/basicspacedata/query/class/satcat/format/csv)
- [Space-Track GP data](https://www.space-track.org/basicspacedata/query/class/gp/format/csv)
- [Satellite data refresh setup](docs/satellite-data-refresh.md) describes the scheduled Vercel refresh and storage configuration.
- [GCAT spacecraft platforms](https://planet4589.org/space/gcat/web/platforms/index.html)

### Maps

- Natural Earth 1:50m [Admin 0 countries](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-admin-0-countries-2/)
  and [populated places](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-populated-places/)
  provide map geometry and labels. Natural Earth data are in the public domain
  ([terms of use](https://www.naturalearthdata.com/about/terms-of-use/)).

## Privacy

Qirale does not use trackers or cookies. It does not collect personal data or track your activity.

Location access is optional. If you choose to provide your location, it is stored in your browser's local storage and used locally to calculate satellite passes. Your coordinates are never transmitted to qirale servers or any third parties.

The app does request satellite data and map assets from Qirale's hosting and CDN providers. These services receive standard information associated with web requests.

## License

Original Qirale source code, documentation, and assets are copyright (C) 2026 Kynsae and licensed
under the [GNU Affero General Public License v3.0 only](LICENSE). Satellite and map datasets are
excluded from this license and remain under their respective source terms. Third-party dependencies
and the bundled Draco decoder retain their own licenses and notices.
