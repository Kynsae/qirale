#!/usr/bin/env python3
"""Generate a compact populated-places CSV, excluding scale rank 8 and above."""

from __future__ import annotations

import argparse
import csv
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_INPUT = PROJECT_ROOT / "public" / "map-view" / "data" / "city_names_raw.csv"
DEFAULT_OUTPUT = PROJECT_ROOT / "public" / "map-view" / "data" / "cities.csv"

OUTPUT_FIELDS = (
    "SCALERANK",
    "NAME_EN",
    "LATITUDE",
    "LONGITUDE"
)


def format_coordinate(value: str | None) -> str:
    """Round a coordinate to at most five decimal places."""
    if not value:
        return ""

    formatted = f"{float(value):.5f}"
    return formatted.rstrip("0").rstrip(".")


def clean_csv(input_path: Path, output_path: Path) -> int:
    """Write selected city fields below scale rank 8; return the output row count."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with input_path.open("r", encoding="utf-8-sig", newline="") as input_file:
        reader = csv.DictReader(input_file)
        if reader.fieldnames is None:
            raise ValueError(f"{input_path} is empty or has no CSV header")

        missing_fields = set(OUTPUT_FIELDS).difference(reader.fieldnames)
        if missing_fields:
            missing = ", ".join(sorted(missing_fields))
            raise ValueError(f"{input_path} is missing required columns: {missing}")

        with output_path.open("w", encoding="utf-8", newline="") as output_file:
            writer = csv.DictWriter(output_file, fieldnames=OUTPUT_FIELDS, extrasaction="ignore")
            writer.writeheader()
            row_count = 0
            for row_number, row in enumerate(reader, start=2):
                scale_rank_value = row.get("SCALERANK", "")
                try:
                    scale_rank = float(scale_rank_value)
                except (TypeError, ValueError) as error:
                    raise ValueError(
                        f"Invalid SCALERANK in CSV row {row_number}: {scale_rank_value!r}"
                    ) from error

                if scale_rank >= 8:
                    continue

                cleaned_row = {field: row.get(field, "") for field in OUTPUT_FIELDS}
                for coordinate in ("LATITUDE", "LONGITUDE"):
                    cleaned_row[coordinate] = format_coordinate(cleaned_row[coordinate])
                writer.writerow(cleaned_row)
                row_count += 1
            return row_count


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT, help="source CSV path")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help="cleaned CSV path")
    args = parser.parse_args()

    row_count = clean_csv(args.input, args.output)
    print(f"Wrote {row_count} rows to {args.output}")


if __name__ == "__main__":
    main()
