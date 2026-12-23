#!/usr/bin/env python3
"""Fetch the NADAC yearly file of Part D's data year into tools/cache/ (N5, decision 95).

Part D's figures are a calendar year's average (2024 in the file of 2026-06); NADAC's current file is
this year's. The same-year check sets Part D's year against NADAC's own file of that year: one
weekly file of it, the first on or after 1 July, stands in for the year. data.medicaid.gov keeps one
NADAC dataset per calendar year, each a CSV that stacks every weekly file of its year.

What this does:
  1. Reads Part D's data year from the manifest's "partd" entry, so run tools/fetch_partd.py
     first (tools/fetch_all.py runs this after it). A new Part D year means a new file here.
  2. Finds "NADAC (National Average Drug Acquisition Cost) <that year>" through the
     data.medicaid.gov DKAN API, as tools/fetch_nadac.py finds the current one.
  3. Downloads it only if it changed (new URL, or a different ETag / Last-Modified), and records
     sha256, size, ETag and retrieved date in tools/cache/manifest.json (key "nadac_same_year").
  4. Before a new file replaces the cached one: checks the header is the one build_drugs.py parses,
     that every weekly file in it is of that year, and that it has a weekly file on or after 1 July.
     Then prints the rows, the weekly files and the mid-year file's date.

With no network it verifies and reports on the cached copy instead, and says NOT REFRESHED.
Standard library only.

Usage:
  python tools/fetch_nadac_year.py            # fetch if changed, then report
  python tools/fetch_nadac_year.py --offline  # never touch the network
  python tools/fetch_nadac_year.py --force    # re-download even if unchanged
  python tools/fetch_nadac_year.py --require-online  # exit 5 if only the cached copy could be used
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cachelib  # noqa: E402
import fetch_nadac  # noqa: E402
from cachelib import FetchError  # noqa: E402

KEY = "nadac_same_year"


def partd_year() -> int:
    """Part D's data year, from the manifest entry tools/fetch_partd.py writes."""
    entry = cachelib.load_manifest().get("partd")
    if not entry or not isinstance(entry.get("data_year"), int):
        raise FetchError("the manifest has no Part D data year; run tools/fetch_partd.py first")
    return entry["data_year"]


def mid_year_week(weeks: list[str], year: int) -> str | None:
    """The first weekly file (As of Date) on or after 1 July of `year`, or None."""
    after = sorted(w for w in weeks if w >= f"{year}-07-01")
    return after[0] if after else None


def resolve() -> dict:
    year = partd_year()
    meta = fetch_nadac.find_dataset(year)
    return {**meta, "title": f"{meta['title']} (the year of Part D's data)"}


def check(path: Path, year: int) -> dict:
    """fetch_nadac.summarise(), and the file is of `year` with a weekly file on or after 1 July."""
    s = fetch_nadac.summarise(path)
    if not (s["first_as_of"].startswith(f"{year}-") and s["as_of_date"].startswith(f"{year}-")):
        raise FetchError(f"{path.name}: weekly files from {s['first_as_of']} to {s['as_of_date']}, expected {year} only")
    if s["as_of_date"] < f"{year}-07-01":
        raise FetchError(f"{path.name}: no weekly file on or after {year}-07-01 (the newest is {s['as_of_date']})")
    return s


def main(argv: list[str] | None = None) -> int:
    args = cachelib.arg_parser(__doc__.split("\n\n")[0]).parse_args(argv)
    s = None

    def validate(part: Path, meta: dict) -> None:
        nonlocal s
        s = check(part, meta["year"])

    entry, happened, code = cachelib.run_source(KEY, "NADAC of Part D's year", resolve, args.offline, args.force, validate)
    if code:
        return code
    path = cachelib.cached_path(entry)
    try:
        s = s or check(path, entry["year"])
    except (FetchError, ValueError, IndexError) as e:
        print(f"FAILED: {e}", file=sys.stderr)
        return 4
    mid = mid_year_week(s["week_dates"], entry["year"])
    if not args.offline and (entry.get("as_of_date") != s["as_of_date"] or entry.get("mid_year_week") != mid):
        entry = cachelib.update_entry(KEY, as_of_date=s["as_of_date"], weeks_in_file=s["weeks"], mid_year_week=mid)
    print(f"""
NADAC of Part D's year  {entry.get('title') or entry.get('dataset_title')}
  status          {happened}
  file            {entry['file']}  ({entry['bytes'] / 1e6:,.1f} MB)
  sha256          {entry['sha256']}  (verified)
  source          {entry['landing_url']}
  retrieved       {entry['retrieved_date']}
  rows in file    {s['rows_total']:,}  across {s['weeks']} weekly files ({s['first_as_of']} .. {s['as_of_date']})
  mid-year file   {mid}  (the first weekly file on or after {entry['year']}-07-01)
""".rstrip())
    return cachelib.finish(0, args)


if __name__ == "__main__":
    sys.exit(main())
