# Satellite data refresh

Vercel runs `api/refresh.py` once daily at 18:23 UTC. The function fetches the
latest Space-Track GP and SATCAT CSV files, runs `scripts/merge_satellite_data.py`,
then uploads the generated catalog and the constellation mapping to the configured
S3-compatible object store. The public object paths must resolve at
`https://dns.qirale.com/data/satellites/catalog.csv` and
`https://dns.qirale.com/data/satellites/constellations.csv`.

## Vercel environment variables

Set these for the **Production** environment:

| Variable | Purpose |
| --- | --- |
| `CRON_SECRET` | Random secret Vercel sends as a bearer token to the scheduled endpoint. |
| `SPACETRACK_USERNAME` | Space-Track account username. |
| `SPACETRACK_PASSWORD` | Space-Track account password. |
| `S3_ENDPOINT_URL` | S3 API endpoint, e.g. `https://<account-id>.r2.cloudflarestorage.com` for Cloudflare R2. |
| `S3_BUCKET` | Bucket where the satellite CSV objects are stored. |
| `S3_ACCESS_KEY_ID` | S3-compatible write key ID, restricted to this bucket. |
| `S3_SECRET_ACCESS_KEY` | S3-compatible write key secret. |
| `S3_REGION` | S3 region; defaults to `auto`, which is used by R2. |
| `S3_KEY_PREFIX` | Optional key prefix; defaults to `data/satellites`. |

The bucket or CDN must allow public reads for the two CSV paths and allow CORS
`GET` requests from the production app origin. Configure CDN/browser caching to
respect the uploaded five-minute `Cache-Control` header.

The refresh endpoint is public at `/api/refresh`, but rejects requests unless
`Authorization: Bearer <CRON_SECRET>` matches the configured secret. To run it
manually, send a GET request with that header. The job only publishes after both
supplier files pass CSV validation and the merge produces a non-empty catalog.
