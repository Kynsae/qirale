# Map datasets

This document describes the source data, generated label and geometry assets, how the app loads them, and how to regenerate them from the inputs checked into this repository.

## Country labels from source to screen

### Inputs and provenance

The label CSV conversion reads two independent DBF inputs:

- `data/natural-earth/ne_50m_admin_0_countries.dbf` provides country and territory features, their English names, label ranks, and label-point coordinates. It is the DBF table that accompanies the Natural Earth 1:50m Admin 0 Countries shapefile in `public/data/map/ne_50m_admin_0_countries.shp`. The label conversion reads the `.dbf`; the mesh generator reads the `.shp` to create the compiled geometry asset used at runtime.
- `data/natural-earth/ne_50m_populated_places.dbf` provides city names, scale ranks, and coordinates. The city conversion reads `SCALERANK`, `NAME_EN`, `LATITUDE`, and `LONGITUDE`, ignoring the other fields.

The checked-in DBFs under `data/natural-earth/` are the reproducible label inputs for this repository snapshot. Natural Earth can revise its downloads, so downloading a replacement archive may produce different rows. To recreate the checked-in outputs exactly, use the checked-in inputs; when updating the data, record which Natural Earth release/archive was used and update the country DBF and shapefile together.

### DBF extraction

`scripts/generate_map_labels.py` uses Python's standard library to read both DBFs directly; no GIS or CSV packages are needed. It reads each DBF header to get record and table lengths, then reads field descriptors to locate fields by name, without relying on a fixed column order. The field names are case-normalized, and deleted DBF records are skipped.

For each DBF record, the script:

1. Uses `NAME_EN` as the label text. If that field is unavailable, it uses `ADMIN`; if `NAME_EN` exists but is empty, it falls back to `ADMIN`.
2. Reads `LABEL_X` as longitude and `LABEL_Y` as latitude. A record is skipped if either coordinate is not numeric, the name is empty, or a coordinate is outside longitude `[-180, 180]` / latitude `[-90, 90]`.
3. Reads Natural Earth's `LABELRANK` when present and writes it to output column `RANK`. A missing, non-numeric, negative, or non-integer rank is emitted as an empty field.
4. Rounds coordinates to at most five decimal places and removes trailing zeroes.

No sovereign-state filter, deduplication, name translation, or alphabetical sorting is applied. Output rows keep the order of the source DBF records, so the CSV is not an A–Z country list. The source may include territories or other admin-0 features in addition to sovereign states. The current checked-in `countries.csv` has 242 data rows.

The output is UTF-8 CSV with this exact column order:

```csv
RANK,NAME_EN,LATITUDE,LONGITUDE
```

The generated fields have these meanings:

| Column      | Meaning                                                                               |
| ----------- | ------------------------------------------------------------------------------------- |
| `RANK`      | Natural Earth's `LABELRANK` value; lower values are considered first by the renderer. |
| `NAME_EN`   | English feature name from `NAME_EN`, falling back to `ADMIN` as described above.      |
| `LATITUDE`  | Natural Earth label-point latitude, rounded to five decimal places at most.           |
| `LONGITUDE` | Natural Earth label-point longitude, rounded to five decimal places at most.          |

### Companion city dataset

The same command builds `cities.csv` from `ne_50m_populated_places.dbf`. It requires `SCALERANK`, `NAME_EN`, `LATITUDE`, and `LONGITUDE`, then writes rows with a scale rank of 5 or less, using `SCALERANK` as output column `RANK`. Invalid scale ranks stop generation; empty names or invalid coordinates in included rows also stop it, with the DBF record number. Coordinates use the same five-decimal formatting as country coordinates, and input order is preserved. The checked-in `cities.csv` has 1,128 data rows. The app uses these rows for text labels only.

### Browser loading and rendering

The runtime fetches precompiled country meshes from `public/data/map/land-meshes.bin.gz` in a Web Worker. It decompresses and parses the typed-array payload; it does not fetch the shapefile or build geometry in the browser. The `.shp` file and `buildLandMeshes` implementation are the geometry source inputs. Map shaders are loaded individually from `public/shaders/`. The current Angular asset configuration copies the whole `public/` directory, so the source shapefile is also present in the build output even though the app does not request it.

The Angular build copies the existing mesh asset from `public/`; it does not regenerate it. Whenever the country shapefile or geometry builder changes, run `npm run generate:map-assets` and commit the refreshed `land-meshes.bin.gz` with the corresponding source changes. The generated asset is required in deployments: if it is missing or has an incompatible binary format, map geometry loading fails. If it is stale but still format-compatible, the map can load with outdated geometry.

The source file `public/data/map/countries.csv` is served at the runtime URL `data/map/countries.csv`. `parseCountriesCsv` checks the four columns, then validates nonempty names and numeric coordinates within geographic ranges. Blank, nonnumeric, negative, and noninteger ranks are assigned `Infinity`, placing those labels last.

The map layer uppercases country names, sorts them by rank, and draws country labels before city labels. Country labels become eligible at zoom 2 (ranks 0–3), zoom 4 (through rank 4), zoom 6 (through rank 5), and zoom 8.5 (all ranks). Labels are projected within a 15% overscan around the viewport so their text can enter and leave through canvas clipping; labels beyond that region or colliding with an already placed label are skipped.

## Reproduce dataset creation

Use Python 3.10 or later for the label CSV generator; it needs no third-party Python packages. The mesh generator is a separate npm command and requires the repository's Node.js project dependencies to be installed.

From the repository root, confirm these inputs exist:

- `data/natural-earth/ne_50m_populated_places.dbf`
- `data/natural-earth/ne_50m_admin_0_countries.dbf`
- `public/data/map/ne_50m_admin_0_countries.shp`

Then run:

```sh
python3 --version
python3 scripts/generate_map_labels.py
npm run generate:map-assets
```

The Python command reads the checked-in populated-places and countries DBFs. The npm command reads the checked-in country shapefile. Together, they overwrite these generated outputs:

- `public/data/map/cities.csv`
- `public/data/map/countries.csv`
- `public/data/map/land-meshes.bin.gz`

The Python script prints the number of city and country rows written. It checks required DBF fields and table structure, and reports malformed included city records or skips unusable country records while processing the inputs. The npm command prints the compressed mesh asset size.

To write outputs elsewhere, for example to compare a fresh generation with the checked-in files without replacing them:

```sh
set -e
tmp_dir="$(mktemp -d)"
trap 'rm -r "$tmp_dir"' EXIT
python3 scripts/generate_map_labels.py \
  --cities-output "$tmp_dir/cities.csv" \
  --countries-output "$tmp_dir/countries.csv"
cmp "$tmp_dir/cities.csv" public/data/map/cities.csv
cmp "$tmp_dir/countries.csv" public/data/map/countries.csv
```

The script accepts `--cities-input` (also `--input`) for the populated-places DBF and `--countries-input` for the Admin 0 Countries DBF. `--output` remains an alias for `--cities-output`. To use a newer Natural Earth source, provide its populated-places and Admin 0 Countries DBFs through those options, then review both generated CSV diffs before committing the updated data. Keep the countries DBF and the shapefile in `public/data/map/` in sync when updating the country dataset.

## Refreshing the source data

The source links are listed in the repository [README](../README.md#data-sources). Download a matching Natural Earth release for populated places and Admin 0 Countries. The populated-places DBF must include `SCALERANK`, `NAME_EN`, `LATITUDE`, and `LONGITUDE`; the country DBF needs `NAME_EN` (or `ADMIN`), `LABEL_X`, `LABEL_Y`, and ideally `LABELRANK`. Place the DBFs under `data/natural-earth/` and the country `.shp` under `public/data/map/`. Replace the inputs, run both generators, inspect the output diffs and counts, and commit the source and generated files together.
