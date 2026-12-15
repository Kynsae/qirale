#!/usr/bin/env python3
"""Merge Space-Track GP and SATCAT CSV files into an Earth-orbit output."""

from __future__ import annotations

import argparse
import csv
import logging
import re
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from typing import Sequence

PROJECT_ROOT = Path(__file__).resolve().parents[1]
SPACE_TRACK_DATA_DIR = PROJECT_ROOT / "data" / "source" / "space-track"
SATELLITE_DATA_DIR = PROJECT_ROOT / "public" / "data" / "satellites"
CONSTELLATIONS_CSV_PATH = SATELLITE_DATA_DIR / "constellations.csv"
LOGGER = logging.getLogger(__name__)
COSPAR_ID_PATTERN = re.compile(r"^(?P<year>\d{4})-(?P<launch_piece>\d{3}[A-Z]{1,3})$")
# Keep these CSV codes aligned with objectTypeLabel in the live app.
OBJECT_TYPE_CODES = {
    "PAYLOAD": "0",
    "ROCKET BODY": "1",
    "DEBRIS": "2",
    "UNKNOWN": "3",
}
ISS_COMPONENT_NAME_PATTERN = re.compile(r"^ISS(?:\s*\([^)]*\))?$", re.IGNORECASE)

# Duplicate tags in the requested list are included once, preserving their
# first occurrence and order.
OUTPUT_FIELDS = (
    "COSPAR_ID",
    "NORAD_ID",
    "TYPE",
    "NAME",
    "CONSTELLATION_ID",
    "OWNER",
    "LAUNCH_DATE",
    "LAUNCH_SITE",
    "PERIOD",
    "INCLINATION",
    "EPOCH",
    "MEAN_MOTION",
    "ECCENTRICITY",
    "RA_OF_ASC_NODE",
    "ARG_OF_PERICENTER",
    "MEAN_ANOMALY",
    "REV_AT_EPOCH",
    "BSTAR",
    "SEMIMAJOR_AXIS",
    "APOAPSIS",
    "PERIAPSIS",
)


def normalize_catalog_id(value: str | None) -> str:
    """Normalize numeric catalog IDs so values like 00042 and 42 join."""
    value = (value or "").strip()
    if value.isdigit():
        return str(int(value))
    return value


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open("r", encoding="utf-8-sig", newline="") as csv_file:
        reader = csv.DictReader(csv_file)
        if reader.fieldnames is None:
            raise ValueError(f"{path} is empty or has no CSV header")
        return [dict(row) for row in reader]


def first_value(*values: str | None) -> str:
    for value in values:
        if value is not None and value.strip():
            return value.strip()
    return ""


def launch_date_value(*values: str | None) -> str:
    """Return the launch date without separators (YYYYMMDD)."""
    return first_value(*values).replace("-", "")


def compact_cospar_id(value: str, launch_date: str) -> str:
    """Omit the COSPAR year when it matches the launch date year."""
    match = COSPAR_ID_PATTERN.fullmatch(value)
    if not match or len(launch_date) < 4 or match.group("year") != launch_date[:4]:
        return value
    return match.group("launch_piece")


def bstar_value(value: str | None) -> str:
    """Round BSTAR to 12 decimal places, trim zeros, and blank numeric zero."""
    value = first_value(value)
    if not value:
        return ""

    rounded = Decimal(value).quantize(Decimal("0.000000000001"), rounding=ROUND_HALF_UP)
    if rounded.is_zero():
        return ""

    formatted = format(rounded, "f")
    return formatted.rstrip("0").rstrip(".")


def object_type_code(*values: str | None) -> str:
    object_type = first_value(*values).upper()
    return OBJECT_TYPE_CODES.get(object_type, OBJECT_TYPE_CODES["UNKNOWN"])


def load_constellation_patterns(path: Path) -> tuple[tuple[int, re.Pattern[str], str], ...]:
    """Load constellation IDs, names, and ordered name patterns from CSV."""
    with path.open("r", encoding="utf-8-sig", newline="") as csv_file:
        reader = csv.DictReader(csv_file)
        required_fields = {"ID", "CONSTELLATION_NAME", "NAME_PATTERN"}
        if reader.fieldnames is None or not required_fields.issubset(reader.fieldnames):
            raise ValueError(
                f"{path} must contain ID, CONSTELLATION_NAME, and NAME_PATTERN columns"
            )

        patterns: list[tuple[int, re.Pattern[str], str]] = []
        seen_ids: set[int] = set()
        seen_names: set[str] = set()
        for row_number, row in enumerate(reader, start=2):
            id_value = first_value(row.get("ID"))
            constellation = first_value(row.get("CONSTELLATION_NAME"))
            expression = first_value(row.get("NAME_PATTERN"))
            if not id_value or not constellation or not expression:
                raise ValueError(
                    f"Constellation patterns CSV row {row_number} needs an ID, name, and pattern"
                )
            try:
                constellation_id = int(id_value)
            except ValueError as error:
                raise ValueError(
                    f"Invalid constellation ID in CSV row {row_number}: {id_value!r}"
                ) from error
            if constellation_id < 0:
                raise ValueError(
                    f"Constellation ID in CSV row {row_number} cannot be negative"
                )
            if constellation_id in seen_ids:
                raise ValueError(
                    f"Constellation patterns CSV row {row_number} repeats ID {constellation_id}"
                )
            normalized_name = constellation.casefold()
            if normalized_name in seen_names:
                raise ValueError(
                    f"Constellation patterns CSV row {row_number} repeats {constellation!r}"
                )
            seen_names.add(normalized_name)
            try:
                pattern = re.compile(expression, re.IGNORECASE)
            except re.error as error:
                raise ValueError(
                    f"Invalid name pattern in constellation patterns CSV row {row_number}: {error}"
                ) from error
            seen_ids.add(constellation_id)
            patterns.append((constellation_id, pattern, constellation))

    if not patterns:
        raise ValueError(f"{path} contains no constellation patterns")
    return tuple(patterns)


def constellation_id_for_name(
    name: str, patterns: Sequence[tuple[int, re.Pattern[str], str]]
) -> str:
    """Return the matching constellation ID, or blank when no pattern matches."""
    name = name.strip()
    return next(
        (str(constellation_id) for constellation_id, pattern, _ in patterns if pattern.search(name)),
        "",
    )


def epoch_timestamp(value: str | None) -> str:
    """Convert an ISO-8601 GP epoch to decimal Unix seconds without losing fractions."""
    value = (value or "").strip()
    if not value:
        return ""

    epoch = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if epoch.tzinfo is None:
        epoch = epoch.replace(tzinfo=timezone.utc)
    else:
        epoch = epoch.astimezone(timezone.utc)

    unix_epoch = datetime(1970, 1, 1, tzinfo=timezone.utc)
    delta = epoch - unix_epoch
    total_microseconds = (delta.days * 86_400 + delta.seconds) * 1_000_000 + delta.microseconds
    sign = "-" if total_microseconds < 0 else ""
    whole_seconds, fractional_microseconds = divmod(abs(total_microseconds), 1_000_000)
    if fractional_microseconds == 0:
        return f"{sign}{whole_seconds}"

    fractional_seconds = f"{fractional_microseconds:06d}".rstrip("0")
    return f"{sign}{whole_seconds}.{fractional_seconds}"


def merge_row(
    gp: dict[str, str],
    satcat: dict[str, str],
    constellation_patterns: Sequence[tuple[int, re.Pattern[str], str]],
) -> dict[str, str]:
    """Map differing GP/SATCAT column names into the requested output schema."""
    launch_date = launch_date_value(gp.get("LAUNCH_DATE"), satcat.get("LAUNCH"))
    object_id = first_value(gp.get("OBJECT_ID"), satcat.get("OBJECT_ID"), satcat.get("INTLDES"))

    name = first_value(satcat.get("SATNAME"), gp.get("OBJECT_NAME"))

    return {
        "COSPAR_ID": compact_cospar_id(object_id, launch_date),
        "NORAD_ID": first_value(gp.get("NORAD_CAT_ID"), satcat.get("NORAD_CAT_ID")),
        "TYPE": object_type_code(gp.get("OBJECT_TYPE"), satcat.get("OBJECT_TYPE")),
        "NAME": name,
        "CONSTELLATION_ID": constellation_id_for_name(name, constellation_patterns),
        "OWNER": first_value(gp.get("COUNTRY_CODE"), satcat.get("COUNTRY")),
        "LAUNCH_DATE": launch_date,
        "LAUNCH_SITE": first_value(gp.get("SITE"), satcat.get("SITE")),
        "PERIOD": first_value(gp.get("PERIOD"), satcat.get("PERIOD")),
        "INCLINATION": first_value(gp.get("INCLINATION"), satcat.get("INCLINATION")),
        "EPOCH": epoch_timestamp(gp.get("EPOCH")),
        "MEAN_MOTION": first_value(gp.get("MEAN_MOTION")),
        "ECCENTRICITY": first_value(gp.get("ECCENTRICITY")),
        "RA_OF_ASC_NODE": first_value(gp.get("RA_OF_ASC_NODE")),
        "ARG_OF_PERICENTER": first_value(gp.get("ARG_OF_PERICENTER")),
        "MEAN_ANOMALY": first_value(gp.get("MEAN_ANOMALY")),
        "REV_AT_EPOCH": first_value(gp.get("REV_AT_EPOCH")),
        "BSTAR": bstar_value(gp.get("BSTAR")),
        "SEMIMAJOR_AXIS": first_value(gp.get("SEMIMAJOR_AXIS")),
        "APOAPSIS": first_value(gp.get("APOAPSIS")),
        "PERIAPSIS": first_value(gp.get("PERIAPSIS")),
    }


def is_iss_component(row: dict[str, str]) -> bool:
    """Return whether a catalog row represents the station or one of its modules."""
    return bool(ISS_COMPONENT_NAME_PATTERN.fullmatch(row["NAME"].strip()))


def consolidate_iss_components(
    rows: list[dict[str, str]],
) -> tuple[list[dict[str, str]], int]:
    """Keep one station record and discard separately cataloged ISS modules."""
    component_rows = [row for row in rows if is_iss_component(row)]
    if not component_rows:
        return rows, 0

    # Keep Zarya (COSPAR 1998-067A) as the canonical station record.
    representative = next(
        (row for row in component_rows if row["NAME"].strip().casefold() == "iss (zarya)"),
        None,
    )
    if representative is None:
        representative = next(
            (
                row
                for row in component_rows
                if row["COSPAR_ID"].strip().upper() in {"067A", "1998-067A"}
                and row["LAUNCH_DATE"].startswith("1998")
            ),
            None,
        )
    if representative is None:
        representative = next(
            (row for row in component_rows if row["NAME"].strip().casefold() == "iss"),
            component_rows[0],
        )

    station_row = dict(representative)
    station_row["NAME"] = "ISS"
    first_component_index = next(index for index, row in enumerate(rows) if is_iss_component(row))

    consolidated: list[dict[str, str]] = []
    inserted_station = False
    for index, row in enumerate(rows):
        if is_iss_component(row):
            if not inserted_station and index == first_component_index:
                consolidated.append(station_row)
                inserted_station = True
            continue
        consolidated.append(row)

    return consolidated, len(component_rows) - 1


def build_output(
    gp_path: Path,
    satcat_path: Path,
    output_path: Path,
    constellations_path: Path = CONSTELLATIONS_CSV_PATH,
) -> tuple[int, int]:
    gp_rows = read_csv(gp_path)
    satcat_rows = read_csv(satcat_path)
    constellation_patterns = load_constellation_patterns(constellations_path)
    LOGGER.info("Loaded %d GP records and %d SATCAT records.", len(gp_rows), len(satcat_rows))

    required_gp_fields = {"NORAD_CAT_ID", "CENTER_NAME"}
    required_satcat_fields = {"NORAD_CAT_ID"}
    if gp_rows and not required_gp_fields.issubset(gp_rows[0]):
        raise ValueError(f"{gp_path} must contain NORAD_CAT_ID and CENTER_NAME columns")
    if satcat_rows and not required_satcat_fields.issubset(satcat_rows[0]):
        raise ValueError(f"{satcat_path} must contain a NORAD_CAT_ID column")

    satcat_by_id: dict[str, dict[str, str]] = {}
    for row in satcat_rows:
        catalog_id = normalize_catalog_id(row.get("NORAD_CAT_ID"))
        if catalog_id:
            satcat_by_id[catalog_id] = row

    # GP is the base set: entries without orbital elements cannot be propagated.
    output_rows: list[dict[str, str]] = []
    non_earth_rows = 0
    decayed_rows = 0
    missing_launch_date_rows = 0
    for gp in gp_rows:
        if (gp.get("CENTER_NAME") or "").strip().upper() != "EARTH":
            non_earth_rows += 1
            continue

        catalog_id = normalize_catalog_id(gp.get("NORAD_CAT_ID"))
        satcat = satcat_by_id.get(catalog_id, {})
        if first_value(gp.get("DECAY_DATE"), satcat.get("DECAY")):
            decayed_rows += 1
            continue
        if not first_value(gp.get("LAUNCH_DATE"), satcat.get("LAUNCH")):
            missing_launch_date_rows += 1
            continue
        output_rows.append(merge_row(gp, satcat, constellation_patterns))

    output_rows.reverse()
    output_rows, ignored_iss_component_rows = consolidate_iss_components(output_rows)
    matched_rows = sum(
        normalize_catalog_id(row["NORAD_ID"]) in satcat_by_id for row in output_rows
    )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("w", encoding="utf-8", newline="") as csv_file:
        writer = csv.DictWriter(
            csv_file,
            fieldnames=OUTPUT_FIELDS,
            extrasaction="ignore",
            lineterminator="\n",
        )
        writer.writeheader()
        writer.writerows(output_rows)

    LOGGER.info("Filtered out %d non-Earth-centered GP records.", non_earth_rows)
    LOGGER.info("Filtered out %d records with a decay date.", decayed_rows)
    LOGGER.info("Filtered out %d records without a launch date.", missing_launch_date_rows)
    if ignored_iss_component_rows:
        LOGGER.info(
            "Consolidated ISS and its modules into one record; ignored %d component records.",
            ignored_iss_component_rows,
        )
    LOGGER.info(
        "Matched %d of %d output records to SATCAT (%d unmatched).",
        matched_rows,
        len(output_rows),
        len(output_rows) - matched_rows,
    )
    LOGGER.info("Output file size: %.2f MB.", output_path.stat().st_size / 1_000_000)
    LOGGER.info("Conversion complete: %d entries written to %s.", len(output_rows), output_path)
    return len(output_rows), matched_rows


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Merge GP orbital elements with SATCAT metadata, keeping Earth-centered rows."
    )
    parser.add_argument(
        "--gp", type=Path, default=SPACE_TRACK_DATA_DIR / "gp.csv", help="Input GP CSV"
    )
    parser.add_argument(
        "--satcat",
        type=Path,
        default=SPACE_TRACK_DATA_DIR / "satcat.csv",
        help="Input SATCAT CSV",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=SATELLITE_DATA_DIR / "catalog.csv",
        help="Output CSV",
    )
    parser.add_argument(
        "--constellations",
        type=Path,
        default=CONSTELLATIONS_CSV_PATH,
        help="CSV containing constellation names and satellite name patterns",
    )
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    args = parse_args(argv)
    try:
        build_output(args.gp, args.satcat, args.output, args.constellations)
    except (OSError, ValueError, csv.Error) as error:
        LOGGER.error("%s", error)
        return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
