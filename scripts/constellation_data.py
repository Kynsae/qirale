"""Constellation mappings and CSV generation for the app and refresh job.

Keep the checked-in public CSV generated from this module with:
    python -m scripts.constellation_data
"""

from __future__ import annotations

import csv
from pathlib import Path

CSV_FIELDS = ("ID", "CONSTELLATION_NAME", "NAME_PATTERN")
CONSTELLATION_ROWS = (
    ("0", "AmazonLeo", r"^KUIPER[- ]\d+\b"),
    ("1", "Beidou", r"BEIDOU\s"),
    ("2", "BlackSky", r"^GLOBAL-\d+\b"),
    ("4", "Flock", r"^FLOCK(?:\s|-)\d+[A-Z]"),
    ("5", "Galileo", r"^(?:GALILEO(?:\s|-)\d+\b|GALILEO-(?:FM|PFM)\d*\b|GIOVE-[AB]\b)"),
    ("6", "GEESAT", r"^GEESAT(?:\s|-)\d+\b"),
    ("7", "Globalstar", r"^GLOBALSTAR(?:\b|[- ])"),
    ("8", "GLONASS", r"^COSMOS\s+\d+\s+\(GLONASS\)$"),
    ("9", "Gonets", r"^GONETS(?:\b|[- ])"),
    ("10", "GPS", r"^(?:NAVSTAR(?:\b|[- ])\d+\b|OPS \d+ \(NAVSTAR \d+\))"),
    ("11", "Guowang", r"^HULIANWANG DIGUI-\d+\b"),
    ("12", "Hawkeye", r"^HAWK-\d+[A-Z]?\b"),
    ("13", "ICEYE-X", r"^ICEYE-X\d+\b"),
    ("14", "Iridium-NEXT", r"^IRIDIUM\s+(?:1\d{2}|2\d{2})\b"),
    ("15", "Kineis", r"^KINEIS-\d+[A-Z]?\b"),
    ("16", "KLEOS", r"^KLEOS(?:[- ]|$)"),
    ("17", "NuSat", r"^(?:NUSAT(?:\b|[- ])\d+\b|TSAT-1A\b|CONTINUUM-1\b)"),
    ("18", "O3b", r"^(?:O3B(?:\b|[- ]|F\d)|SES MPOWER(?:\b|[- ]))"),
    ("19", "OneWeb", r"^ONEWEB-\d+\b"),
    ("20", "Orbcomm", r"^(?:ORBCOMM(?:\b|[- ])|OXP 1\b)"),
    ("21", "Qianfan", r"^QIANFAN-\d+\b"),
    ("22", "QPS-SAR", r"^QPS-SAR-\d+\b"),
    ("23", "SkySat", r"^SKYSAT(?:\b|[- ])"),
    ("24", "SpaceBee", r"^SPACEBEE(?:[- ]\d+|\b)"),
    ("25", "Spire", r"^(?:LEMUR 2\b|HUBBLE \d+\b)"),
    ("26", "Starlink", r"^STARLINK-\d+\b"),
    ("27", "Starshield", r"^STARSHIELD(?:\b|[- ])"),
)


def write_constellations_csv(path: Path) -> None:
    """Write the constellation mapping CSV to ``path``."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as output:
        writer = csv.writer(output, lineterminator="\n")
        writer.writerow(CSV_FIELDS)
        writer.writerows(CONSTELLATION_ROWS)


if __name__ == "__main__":
    public_csv = (
        Path(__file__).resolve().parents[1]
        / "public"
        / "data"
        / "satellites"
        / "constellations.csv"
    )
    write_constellations_csv(public_csv)
