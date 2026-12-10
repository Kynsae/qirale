# Map label datasets

This document describes how the country-label dataset is created, how the app uses it, and how to regenerate the map datasets from the inputs checked into this repository.

## Country labels from source to screen

### Inputs and provenance

The conversion script reads two independent DBF inputs:

- `data/source/natural-earth/ne_50m_admin_0_countries.dbf` provides country and territory features, their English names, label ranks, and label-point coordinates. It is the DBF table that accompanies the Natural Earth 1:50m Admin 0 Countries shapefile. The sibling `.shp` file is copied into the production assets and used by the map geometry loader; this CSV conversion reads the `.dbf` only.
- `data/source/natural-earth/ne_50m_populated_places.dbf` provides city names, scale ranks, and coordinates. The city conversion reads `SCALERANK`, `NAME_EN`, `LATITUDE`, and `LONGITUDE`, ignoring the other fields.

The checked-in source files under `data/source/natural-earth/` are the reproducible inputs for this repository snapshot. Natural Earth can revise its downloads, so downloading a replacement archive may produce different rows. To recreate the checked-in outputs exactly, use the checked-in inputs; when updating the data, record which Natural Earth release/archive was used and update the source files together.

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

The same command also builds `cities.csv` directly from `ne_50m_populated_places.dbf`. It checks for `SCALERANK`, `NAME_EN`, `LATITUDE`, and `LONGITUDE`, keeps records whose numeric `SCALERANK` is 5 or less, and writes `SCALERANK` to the output column `RANK` alongside the name and coordinates. Its output header is `RANK,NAME_EN,LATITUDE,LONGITUDE`. Invalid ranks, empty names, or invalid/out-of-range coordinates in included records stop generation with the DBF record number. City coordinates use the same five-decimal formatting as country coordinates. Input record order is preserved. The current checked-in `cities.csv` has 1,128 data rows. The app uses these rows for text labels only; it does not draw city point symbols.

### Browser loading and rendering

The app fetches `public/data/map-view/countries.csv` as a static asset; running the Python generator is a developer data-preparation step, not part of the Angular build or app startup. `parseCountriesCsv` checks that the four columns above exist, then validates non-empty names, numeric coordinates, and geographic ranges. An empty or non-numeric rank value is treated as the lowest rendering priority (infinite rank).

The map layer uppercases the displayed name, sorts country features by `RANK`, and draws their labels before city labels. An empty, negative, non-integer, or non-numeric rank is assigned the lowest priority. Country labels become eligible at zoom 2 (ranks 0–3), zoom 4 (through rank 4), zoom 6 (through rank 5), and zoom 8.5 (all ranks). The renderer skips labels outside the view and labels that collide with already placed labels, so not every eligible label is visible at once.

## Reproduce dataset creation

Use Python 3.10 or later. The generator needs no third-party Python packages.

From the repository root, first confirm the two input DBFs exist, then run:

```sh
python3 --version
python3 scripts/generate_map_labels.py
```

With no arguments, the script reads the checked-in populated-places and countries DBFs, then overwrites these generated outputs:

- `public/data/map-view/cities.csv`
- `public/data/map-view/countries.csv`

The script prints the number of city and country rows written. It checks required DBF fields and table structure, and reports malformed included city records or skips unusable country records while processing the inputs.

To write outputs elsewhere, for example to compare a fresh generation with the checked-in files without replacing them:

```sh
set -e
tmp_dir="$(mktemp -d)"
trap 'rm -r "$tmp_dir"' EXIT
python3 scripts/generate_map_labels.py \
  --cities-output "$tmp_dir/cities.csv" \
  --countries-output "$tmp_dir/countries.csv"
cmp "$tmp_dir/cities.csv" public/data/map-view/cities.csv
cmp "$tmp_dir/countries.csv" public/data/map-view/countries.csv
```

The script accepts `--cities-input` (also `--input`) for the populated-places DBF and `--countries-input` for the Admin 0 Countries DBF. `--output` remains an alias for `--cities-output`. To use a newer Natural Earth source, provide its populated-places and Admin 0 Countries DBFs through those options, then review both generated CSV diffs before committing the updated data. Keep the countries DBF's sibling shapefile in `data/source/natural-earth/` in sync if the map geometry is updated too; the Angular build copies that `.shp` file into the runtime asset directory.

## Refreshing the source data

The source links are listed in the repository [README](../README.md#data-sources). Download a matching Natural Earth release for populated places and Admin 0 Countries. The populated-places DBF must include `SCALERANK`, `NAME_EN`, `LATITUDE`, and `LONGITUDE`; the country DBF needs `NAME_EN` (or `ADMIN`), `LABEL_X`, `LABEL_Y`, and ideally `LABELRANK`. Keep the countries DBF's sibling `.shp`, `.shx`, and `.dbf` files together under `data/source/natural-earth/`. Replace the inputs, run the generator, inspect the diffs and counts, and commit the source and generated files together.
