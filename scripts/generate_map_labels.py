#!/usr/bin/env python3
"""Generate compact city and country label CSVs from Natural Earth DBFs."""

from __future__ import annotations

import argparse
import csv
import math
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
NATURAL_EARTH_DATA_DIR = PROJECT_ROOT / "data" / "source" / "natural-earth"
MAP_DATA_DIR = PROJECT_ROOT / "public" / "data" / "map-view"
DEFAULT_CITIES_INPUT = NATURAL_EARTH_DATA_DIR / "ne_50m_populated_places.dbf"
DEFAULT_COUNTRIES_INPUT = NATURAL_EARTH_DATA_DIR / "ne_50m_admin_0_countries.dbf"
DEFAULT_CITIES_OUTPUT = MAP_DATA_DIR / "cities.csv"
DEFAULT_COUNTRIES_OUTPUT = MAP_DATA_DIR / "countries.csv"
MAX_INCLUDED_CITY_SCALE_RANK = 5

CITY_OUTPUT_FIELDS = ("RANK", "NAME_EN", "LATITUDE", "LONGITUDE")
COUNTRY_OUTPUT_FIELDS = ("RANK", "NAME_EN", "LATITUDE", "LONGITUDE")
DBF_HEADER_BYTES = 32
DBF_FIELD_DESCRIPTOR_BYTES = 32
DBF_FIELD_TERMINATOR = 0x0D
DELETED_RECORD_MARKER = 0x2A


def format_coordinate(value: str | None) -> str:
    """Round a coordinate to at most five decimal places."""
    if not value:
        return ""

    formatted = f"{float(value):.5f}"
    return formatted.rstrip("0").rstrip(".")


def read_dbf_records(
    dbf_path: Path, requested_fields: set[str]
) -> tuple[set[str], list[tuple[int, dict[str, str]]]]:
    """Read selected text values and source record numbers from a DBF table."""
    data = dbf_path.read_bytes()
    if len(data) < DBF_HEADER_BYTES:
        raise ValueError(f"{dbf_path} is too short to be a DBF table")

    record_count = int.from_bytes(data[4:8], "little")
    header_length = int.from_bytes(data[8:10], "little")
    record_length = int.from_bytes(data[10:12], "little")
    if (
        header_length < DBF_HEADER_BYTES + 1
        or header_length > len(data)
        or record_length < 1
        or header_length + record_count * record_length > len(data)
    ):
        raise ValueError(f"{dbf_path} has an invalid DBF header")

    fields: dict[str, tuple[int, int]] = {}
    descriptor_offset = DBF_HEADER_BYTES
    record_offset = 1
    has_field_terminator = False
    while descriptor_offset < header_length:
        if data[descriptor_offset] == DBF_FIELD_TERMINATOR:
            has_field_terminator = True
            break
        descriptor = data[descriptor_offset : descriptor_offset + DBF_FIELD_DESCRIPTOR_BYTES]
        if len(descriptor) < DBF_FIELD_DESCRIPTOR_BYTES:
            raise ValueError(f"{dbf_path} contains a truncated DBF field descriptor")

        field_name = descriptor[:11].split(b"\0", 1)[0].decode("ascii").strip().upper()
        field_width = descriptor[16]
        if not field_name or field_width == 0 or record_offset + field_width > record_length:
            raise ValueError(f"{dbf_path} contains an invalid DBF field descriptor")

        fields[field_name] = (record_offset, field_width)
        record_offset += field_width
        descriptor_offset += DBF_FIELD_DESCRIPTOR_BYTES
    if not has_field_terminator:
        raise ValueError(f"{dbf_path} has no DBF field terminator")

    selected_fields = {
        field_name: fields[field_name]
        for field_name in requested_fields
        if field_name in fields
    }
    records: list[tuple[int, dict[str, str]]] = []
    for index in range(record_count):
        record_start = header_length + index * record_length
        if data[record_start] == DELETED_RECORD_MARKER:
            continue

        record: dict[str, str] = {}
        for field_name, (offset, width) in selected_fields.items():
            value = data[record_start + offset : record_start + offset + width]
            record[field_name] = value.decode("utf-8").replace("\0", "").strip()
        records.append((index + 1, record))

    return set(fields), records


def read_city_labels(dbf_path: Path) -> list[dict[str, str]]:
    """Read and filter English populated-place labels from the places DBF."""
    required_fields = {"SCALERANK", "NAME_EN", "LATITUDE", "LONGITUDE"}
    fields, records = read_dbf_records(dbf_path, required_fields)
    missing_fields = required_fields.difference(fields)
    if missing_fields:
        missing = ", ".join(sorted(missing_fields))
        raise ValueError(f"{dbf_path} is missing required DBF fields: {missing}")

    city_labels: list[dict[str, str]] = []
    for record_number, row in records:
        scale_rank_value = row["SCALERANK"]
        try:
            scale_rank = float(scale_rank_value)
        except ValueError as error:
            raise ValueError(
                f"Invalid SCALERANK in DBF record {record_number}: {scale_rank_value!r}"
            ) from error

        if not math.isfinite(scale_rank) or not scale_rank.is_integer() or scale_rank < 0:
            raise ValueError(
                f"Invalid SCALERANK in DBF record {record_number}: {scale_rank_value!r}"
            )
        if scale_rank > MAX_INCLUDED_CITY_SCALE_RANK:
            continue

        name = row["NAME_EN"]
        if not name:
            raise ValueError(f"Empty NAME_EN in DBF record {record_number}.")
        try:
            latitude = float(row["LATITUDE"])
            longitude = float(row["LONGITUDE"])
        except ValueError as error:
            raise ValueError(
                f"Invalid coordinates in DBF record {record_number}."
            ) from error
        if (
            not math.isfinite(latitude)
            or not -90 <= latitude <= 90
            or not math.isfinite(longitude)
            or not -180 <= longitude <= 180
        ):
            raise ValueError(f"Out-of-range coordinates in DBF record {record_number}.")

        cleaned_row = {
            "RANK": scale_rank_value,
            "NAME_EN": name,
            "LATITUDE": str(latitude),
            "LONGITUDE": str(longitude),
        }
        for coordinate in ("LATITUDE", "LONGITUDE"):
            cleaned_row[coordinate] = format_coordinate(cleaned_row[coordinate])
        city_labels.append(cleaned_row)

    if not city_labels:
        raise ValueError(f"{dbf_path} contains no usable populated-place labels")
    return city_labels


def read_country_labels(dbf_path: Path) -> list[dict[str, str]]:
    """Read English names, label ranks, and label anchors from the countries DBF."""
    fields, records = read_dbf_records(
        dbf_path, {"NAME_EN", "ADMIN", "LABEL_X", "LABEL_Y", "LABELRANK"}
    )
    name_field = "NAME_EN" if "NAME_EN" in fields else "ADMIN"
    if name_field not in fields or "LABEL_X" not in fields or "LABEL_Y" not in fields:
        raise ValueError(f"{dbf_path} is missing NAME_EN/ADMIN, LABEL_X, or LABEL_Y")

    country_labels: list[dict[str, str]] = []
    for _, row in records:
        name = row.get(name_field, "") or row.get("ADMIN", "")
        try:
            longitude = float(row["LABEL_X"])
            latitude = float(row["LABEL_Y"])
        except ValueError:
            continue
        if not name or not (-180 <= longitude <= 180) or not (-90 <= latitude <= 90):
            continue

        label_rank = row.get("LABELRANK", "")
        if label_rank:
            try:
                label_rank_number = float(label_rank)
            except ValueError:
                label_rank = ""
            else:
                if (
                    not math.isfinite(label_rank_number)
                    or not label_rank_number.is_integer()
                    or label_rank_number < 0
                ):
                    label_rank = ""
                else:
                    label_rank = str(int(label_rank_number))

        country_labels.append(
            {
                "RANK": label_rank,
                "NAME_EN": name,
                "LATITUDE": format_coordinate(str(latitude)),
                "LONGITUDE": format_coordinate(str(longitude)),
            }
        )

    if not country_labels:
        raise ValueError(f"{dbf_path} contains no usable country labels")
    return country_labels


def clean_datasets(
    cities_dbf_path: Path,
    countries_dbf_path: Path,
    cities_output_path: Path,
    countries_output_path: Path,
) -> tuple[int, int]:
    """Write filtered cities and country label points to separate CSV files."""
    if cities_output_path.resolve() == countries_output_path.resolve():
        raise ValueError("Cities and countries outputs must use separate files")

    cities_output_path.parent.mkdir(parents=True, exist_ok=True)
    countries_output_path.parent.mkdir(parents=True, exist_ok=True)
    city_labels = read_city_labels(cities_dbf_path)
    country_labels = read_country_labels(countries_dbf_path)

    with cities_output_path.open("w", encoding="utf-8", newline="") as output_file:
        writer = csv.DictWriter(
            output_file, fieldnames=CITY_OUTPUT_FIELDS, lineterminator="\n"
        )
        writer.writeheader()
        writer.writerows(city_labels)

    with countries_output_path.open("w", encoding="utf-8", newline="") as output_file:
        writer = csv.DictWriter(
            output_file, fieldnames=COUNTRY_OUTPUT_FIELDS, lineterminator="\n"
        )
        writer.writeheader()
        writer.writerows(country_labels)

    return len(city_labels), len(country_labels)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--cities-input",
        "--input",
        dest="cities_input",
        type=Path,
        default=DEFAULT_CITIES_INPUT,
        help="Natural Earth populated places DBF path",
    )
    parser.add_argument(
        "--countries-input", type=Path, default=DEFAULT_COUNTRIES_INPUT, help="countries DBF path"
    )
    parser.add_argument(
        "--cities-output",
        "--output",
        dest="cities_output",
        type=Path,
        default=DEFAULT_CITIES_OUTPUT,
        help="cleaned cities CSV path",
    )
    parser.add_argument(
        "--countries-output",
        type=Path,
        default=DEFAULT_COUNTRIES_OUTPUT,
        help="cleaned countries CSV path",
    )
    args = parser.parse_args()

    city_count, country_count = clean_datasets(
        args.cities_input,
        args.countries_input,
        args.cities_output,
        args.countries_output,
    )
    print(f"Wrote {city_count} cities to {args.cities_output}")
    print(f"Wrote {country_count} country labels to {args.countries_output}")


if __name__ == "__main__":
    main()
