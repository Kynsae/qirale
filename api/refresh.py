"""Refresh the public satellite CSVs from Space-Track and publish them to object storage."""

from __future__ import annotations

import csv
import hmac
import json
import logging
import os
import tempfile
from http.server import BaseHTTPRequestHandler
from pathlib import Path

import boto3
import requests
from botocore.config import Config

from scripts.merge_satellite_data import build_output

LOGGER = logging.getLogger(__name__)
PROJECT_ROOT = Path(__file__).resolve().parents[1]
CONSTELLATIONS_PATH = PROJECT_ROOT / "public" / "data" / "satellites" / "constellations.csv"
SPACE_TRACK_BASE_URL = "https://www.space-track.org"
SATELLITE_DATA_KEY_PREFIX = os.environ.get("S3_KEY_PREFIX", "data/satellites").strip("/")
CSV_CACHE_CONTROL = "public, max-age=300, s-maxage=300"

DATASETS = {
    "gp.csv": (
        f"{SPACE_TRACK_BASE_URL}/basicspacedata/query/class/gp/format/csv",
        {"OBJECT_ID", "NORAD_CAT_ID", "CENTER_NAME", "EPOCH"},
    ),
    "satcat.csv": (
        f"{SPACE_TRACK_BASE_URL}/basicspacedata/query/class/satcat/format/csv",
        {"NORAD_CAT_ID", "OBJECT_ID", "SATNAME", "LAUNCH"},
    ),
}


def download_csv(
    session: requests.Session,
    url: str,
    destination: Path,
    required_fields: set[str],
) -> int:
    """Download a CSV to temporary storage and reject login/error/empty responses."""
    with session.get(url, stream=True, timeout=(30, 180)) as response:
        response.raise_for_status()
        with destination.open("wb") as output:
            for chunk in response.iter_content(chunk_size=1024 * 1024):
                if chunk:
                    output.write(chunk)

    with destination.open("r", encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        fields = set(reader.fieldnames or ())
        missing = required_fields - fields
        if missing:
            raise ValueError(
                f"Space-Track returned an unexpected CSV from {url}; "
                f"missing columns: {', '.join(sorted(missing))}"
            )

        rows = sum(1 for _ in reader)
        if rows == 0:
            raise ValueError(f"Space-Track returned an empty CSV from {url}")

    LOGGER.info("Downloaded %s (%d rows).", destination.name, rows)
    return rows


def create_space_track_session() -> requests.Session:
    """Log in and return a session that carries the Space-Track cookie."""
    username = os.environ["SPACETRACK_USERNAME"]
    password = os.environ["SPACETRACK_PASSWORD"]
    session = requests.Session()
    session.headers.update({"User-Agent": "Qirale-Satellite-Catalog/1.0"})

    response = session.post(
        f"{SPACE_TRACK_BASE_URL}/ajaxauth/login",
        data={"identity": username, "password": password},
        timeout=(30, 60),
    )
    response.raise_for_status()
    return session


def create_object_storage_client():
    """Create an S3-compatible client (for example, Cloudflare R2)."""
    return boto3.client(
        "s3",
        endpoint_url=os.environ["S3_ENDPOINT_URL"],
        aws_access_key_id=os.environ["S3_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["S3_SECRET_ACCESS_KEY"],
        region_name=os.environ.get("S3_REGION", "auto"),
        config=Config(signature_version="s3v4", retries={"max_attempts": 3}),
    )


def publish_file(client, bucket: str, source_path: Path, object_key: str) -> None:
    client.upload_file(
        str(source_path),
        bucket,
        object_key,
        ExtraArgs={
            "ContentType": "text/csv; charset=utf-8",
            "CacheControl": CSV_CACHE_CONTROL,
        },
    )
    client.head_object(Bucket=bucket, Key=object_key)
    LOGGER.info("Published %s.", object_key)


def refresh_satellite_data() -> dict[str, int]:
    """Fetch, merge, validate, then publish the catalog and constellation CSVs."""
    bucket = os.environ["S3_BUCKET"]
    s3 = create_object_storage_client()

    with tempfile.TemporaryDirectory(prefix="qirale-satellite-refresh-") as temp_dir:
        temp_path = Path(temp_dir)
        gp_path = temp_path / "gp.csv"
        satcat_path = temp_path / "satcat.csv"
        catalog_path = temp_path / "catalog.csv"

        with create_space_track_session() as session:
            gp_url, gp_required_fields = DATASETS["gp.csv"]
            gp_rows = download_csv(session, gp_url, gp_path, gp_required_fields)

            satcat_url, satcat_required_fields = DATASETS["satcat.csv"]
            satcat_rows = download_csv(
                session,
                satcat_url,
                satcat_path,
                satcat_required_fields,
            )

        catalog_rows, matched_rows = build_output(
            gp_path,
            satcat_path,
            catalog_path,
            CONSTELLATIONS_PATH,
        )
        if catalog_rows == 0 or not catalog_path.is_file() or catalog_path.stat().st_size == 0:
            raise ValueError("The merge produced an empty satellite catalog")

        # Publish the mapping first and the catalog last. Both come from this
        # deployment, and the catalog is only replaced after the merge succeeds.
        publish_file(
            s3,
            bucket,
            CONSTELLATIONS_PATH,
            f"{SATELLITE_DATA_KEY_PREFIX}/constellations.csv",
        )
        publish_file(
            s3,
            bucket,
            catalog_path,
            f"{SATELLITE_DATA_KEY_PREFIX}/catalog.csv",
        )

    return {
        "gp_rows": gp_rows,
        "satcat_rows": satcat_rows,
        "catalog_rows": catalog_rows,
        "matched_rows": matched_rows,
    }


class handler(BaseHTTPRequestHandler):
    """Vercel Cron endpoint. Only requests carrying CRON_SECRET can run it."""

    def do_GET(self) -> None:
        expected_secret = os.environ.get("CRON_SECRET", "")
        provided_authorization = self.headers.get("Authorization", "")
        expected_authorization = f"Bearer {expected_secret}"

        if not expected_secret or not hmac.compare_digest(
            provided_authorization, expected_authorization
        ):
            self._send_json(401, {"ok": False, "error": "Unauthorized"})
            return

        try:
            result = refresh_satellite_data()
        except Exception:
            LOGGER.exception("Satellite catalog refresh failed.")
            self._send_json(500, {"ok": False, "error": "Refresh failed"})
            return

        self._send_json(200, {"ok": True, **result})

    def _send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    # Enables a local manual run without going through the HTTP handler.
    print(json.dumps(refresh_satellite_data()))
