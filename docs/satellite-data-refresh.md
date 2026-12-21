# Satellite data refresh

Vercel runs the private Python schedule `satellite-data.daily-refresh` from
`jobs/refresh.py` once daily, scheduled for 18:23 UTC. Vercel may start it within
the scheduler's jitter window. It fetches the latest Space-Track GP and
SATCAT CSV files, runs `jobs/merge_satellite_data.py`, then uploads the generated
catalog and the constellation mapping to the configured S3-compatible object store.
The mapping data is defined in `jobs/constellation_data.py`; regenerate the
checked-in CSV with `python -m jobs.constellation_data` when editing it.
The production app's CDN paths must resolve at
`https://cdn.qirale.com/data/satellites/catalog.csv` and
`https://cdn.qirale.com/data/satellites/constellations.csv`.
The CDN is restricted to the deployed app origin and is not used by local development, which serves
the checked-in CSV files from `public/data/satellites/`.

## Build the satellite catalog

The local catalog builder merges the checked-in Space-Track GP and SATCAT inputs in
`data/space-track/` with the constellation mapping at
`public/data/satellites/constellations.csv`. It requires Python 3.10 or later and uses only the
standard library. From the repository root, run:

```sh
python --version
python jobs/merge_satellite_data.py
```

The command writes `public/data/satellites/catalog.csv`, replacing the existing generated file.
Review the output diff before committing it. To use different input or output paths, pass `--gp`,
`--satcat`, `--constellations`, and/or `--output` to the script. This builds the catalog from local
CSV files; the scheduled refresh job described below handles downloading and publishing data.

## Vercel environment variables

Set these for the **Production** environment:

| Variable | Purpose |
| --- | --- |
| `SPACETRACK_USERNAME` | Space-Track account username. |
| `SPACETRACK_PASSWORD` | Space-Track account password. |
| `S3_ENDPOINT_URL` | S3 API endpoint, e.g. `https://<account-id>.r2.cloudflarestorage.com` for Cloudflare R2. |
| `S3_BUCKET` | Bucket where the satellite CSV objects are stored. |
| `S3_ACCESS_KEY_ID` | S3-compatible write key ID, restricted to this bucket. |
| `S3_SECRET_ACCESS_KEY` | S3-compatible write key secret. |
| `S3_REGION` | S3 region; defaults to `auto`, which is used by R2. |

Configure the bucket and CDN to allow the production app to read the two CSV paths, with CORS
`GET` access restricted to the production app origin. Configure CDN/browser caching to respect the
uploaded five-minute `Cache-Control` header.

The schedule is a private Vercel target with no public refresh endpoint. Run it
manually from **Observability > Schedules**. The job only publishes after both
supplier files pass CSV validation and the merge produces a non-empty catalog.
