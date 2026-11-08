#!/usr/bin/env python3
"""Fetch CMS's negotiation-program selected drug list and negotiated price file into tools/cache/.

CMS posts one zip on the "Selected Drugs and Negotiated Prices" page of the Medicare Drug Price
Negotiation Program:
  mfp   "Selected Drug List and Negotiated Prices, also known as Maximum Fair Prices in Statute
        (ZIP) (<Month> <D>, <YYYY>)", a zip named
        cms-negotiation-program-selected-drug-list-maximum-fair-price-data-file-YYYYMMDD.zip that
        holds one CSV (and an Excel copy of it). One row per NDC-11 and price row: the selected
        drug, its NDC-9 and NDC-11, the dates the row applies, the negotiated price ("maximum fair
        price") for a 30-day equivalent supply and per unit, and the kind of update.

The file name changes with every release, so the link is found on the page: exactly one link must
name a data file of that pattern (the page also links "mfp-explanation-*.zip" files, which are not
this file). The date in the link text, the date in the zip's name and the date in its CSV member's
name must agree; that date is the file's as-of date. The CSV member is read in memory (zipfile),
never extracted. A new zip is validated before it replaces the cached one: one CSV member, exactly
the columns below, at least one row, and every row's NDC-9, NDC-11, dates and prices in the shape
the file uses.

This script decides nothing about which rows apply on a date; build_drugs.py writes every row
that does not end before it starts, and src/core decides which one is in force.

Usage:
  python tools/fetch_mfp.py [--offline | --require-online] [--force]
"""

from __future__ import annotations

import csv
import datetime as dt
import html
import io
import re
import sys
import urllib.parse
import zipfile
import zlib
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cachelib  # noqa: E402
from cachelib import FetchError  # noqa: E402
from fetch_asp import _text, iter_zip_links  # noqa: E402

PAGE = ("https://www.cms.gov/initiatives/medicare-prescription-drug-affordability/overview/"
        "medicare-drug-price-negotiation-program/selected-drugs-negotiated-prices")
PUBLISHER = "Centers for Medicare & Medicaid Services (CMS)"
# A US government work. Neither the page, the CSV nor the Excel copy states a licence or terms
# for this file: see docs/DATA_SOURCES.md.
LICENSE = "https://www.usa.gov/government-copyright"
ENCODING = "utf-8-sig"  # UTF-8; the 2026-11-02 file has no byte-order mark
PAGE_LIMIT = 8 << 20  # the real page is about 0.2 MB

ZIP_NAME_RE = re.compile(r"^cms-negotiation-program-selected-drug-list-maximum-fair-price-data-file-(\d{8})\.zip$", re.I | re.A)
MEMBER_RE = re.compile(r"^CMS_Negotiation_Program_Selected_Drug_List_and_Maximum_Fair_Price_Data_File_(\d{8})\.csv$", re.I | re.A)
LINK_DATE_RE = re.compile(r"\((January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(\d{4})\)", re.I)

COLUMNS = [
    "IPAY", "Selected Drug Name", "Active Ingredient Name or Active Moiety Name", "NDC-9", "NDC-11",
    "XREF NDC-11", "HCPCS Code", "MFP Effective Date", "MFP End Date", "Single MFP per 30 DES",
    "NDC-9 MFP per Unit Price", "HCPCS Code Dosage Price", "As of Date", "Type of Update", "Remarks",
]
NDC9_RE = re.compile(r"^\d{5}-\d{4}$", re.A)
NDC11_RE = re.compile(r"^\d{5}-\d{4}-\d{2}$", re.A)
DATE_RE = re.compile(r"^\d{2}/\d{2}/\d{4}$", re.A)
PRICE_RE = re.compile(r"^\$\d{1,3}(?:,\d{3})*\.\d+$", re.A)
IPAY_RE = re.compile(r"^\d{4}$", re.A)


def stamp_date(stamp: str) -> str:
    """'20261102' -> '2026-11-02' (FetchError if it is not a date)."""
    try:
        return dt.datetime.strptime(stamp, "%Y%m%d").date().isoformat()
    except ValueError:
        raise FetchError(f"{stamp!r} in the file name is not a date") from None


def find_file() -> dict:
    """The one data-file link on the page: its URL, its text and the date printed with it.

    The page prints the date in brackets in the link or straight after it: "... (ZIP)</a>
    (November 2, 2026)".
    """
    page = cachelib.get_text(PAGE, limit=PAGE_LIMIT)
    found: dict[str, tuple[str, str | None]] = {}
    for href, inner, after in iter_zip_links(page):
        url = urllib.parse.urljoin(PAGE, html.unescape(href))
        parts = urllib.parse.urlparse(url)
        name = urllib.parse.unquote(parts.path.rsplit("/", 1)[-1])
        if not ZIP_NAME_RE.match(name):
            continue
        if parts.query or parts.fragment:
            raise FetchError(f"the data file link {url!r} carries a query or #fragment")
        text = _text(inner)
        m = LINK_DATE_RE.search(text) or LINK_DATE_RE.match(_text(after.split("<a", 1)[0]))
        posted = dt.datetime.strptime(" ".join(m.groups()), "%B %d %Y").date().isoformat() if m else None
        found.setdefault(url, (text, posted))
    if len(found) != 1:
        raise FetchError(f"{PAGE} links {len(found)} negotiated price data files ({sorted(found)}); expected exactly one")
    url, (text, posted) = next(iter(found.items()))
    return {"url": url, "link_text": text, "posted": posted}


def meta_for(link: dict) -> dict:
    name = urllib.parse.unquote(urllib.parse.urlparse(link["url"]).path.rsplit("/", 1)[-1])
    m = ZIP_NAME_RE.match(name)
    if not m:
        raise FetchError(f"{link['url']!r} does not name a negotiated price data file")
    as_of = stamp_date(m.group(1))
    if link["posted"] and link["posted"] != as_of:
        raise FetchError(f"the link text says {link['posted']}, the file name says {as_of}")
    cachelib.safe_cache_name("mfp", name)
    return {
        "title": link["link_text"],
        "publisher": PUBLISHER,
        "license": LICENSE,
        "landing_url": PAGE,
        "download_url": link["url"],
        "file": name,
        "period": None,
        "as_of_date": as_of,
        "posted_date": link["posted"],
    }


def read_member(path: Path) -> tuple[str, list[dict]]:
    """(member name, rows as dicts) of the one CSV inside the zip, with the header checked."""
    with zipfile.ZipFile(path) as z:
        csvs = [n for n in z.namelist() if n.lower().endswith(".csv")]
        if len(csvs) != 1:
            raise FetchError(f"{path.name}: expected one CSV member, found {csvs}")
        member = csvs[0]
        text = cachelib.read_zip_member(z, member).decode(ENCODING)
    reader = csv.reader(io.StringIO(text, newline=""))
    header = [c.strip() for c in next(reader, [])]
    if header != COLUMNS:
        raise FetchError(f"{member}: unexpected header {header}; expected {COLUMNS}")
    rows = [dict(zip(COLUMNS, (c.strip() for c in r))) for r in reader if any(c.strip() for c in r)]
    return member, rows


def is_date(s: str) -> bool:
    """s is a real MM/DD/YYYY date."""
    if not DATE_RE.match(s):
        return False
    try:
        dt.datetime.strptime(s, "%m/%d/%Y")
    except ValueError:
        return False
    return True


def check_rows(member: str, rows: list[dict]) -> None:
    """Every row in the shape the file uses, or FetchError naming the first that is not."""
    if not rows:
        raise FetchError(f"{member}: a header but no rows")
    for i, r in enumerate(rows, start=2):
        problems = []
        if not IPAY_RE.match(r["IPAY"]):
            problems.append(f"IPAY {r['IPAY']!r}")
        if not r["Selected Drug Name"]:
            problems.append("no selected drug name")
        if not NDC9_RE.match(r["NDC-9"]):
            problems.append(f"NDC-9 {r['NDC-9']!r}")
        if not NDC11_RE.match(r["NDC-11"]) or not r["NDC-11"].startswith(r["NDC-9"] + "-"):
            problems.append(f"NDC-11 {r['NDC-11']!r} for NDC-9 {r['NDC-9']!r}")
        if r["XREF NDC-11"] and not NDC11_RE.match(r["XREF NDC-11"]):
            problems.append(f"XREF NDC-11 {r['XREF NDC-11']!r}")
        for col in ("MFP Effective Date", "MFP End Date"):
            if (r[col] or col == "MFP Effective Date") and not is_date(r[col]):
                problems.append(f"{col} {r[col]!r}")
        for col in ("Single MFP per 30 DES", "NDC-9 MFP per Unit Price"):
            if r[col] and not PRICE_RE.match(r[col]):
                problems.append(f"{col} {r[col]!r}")
        if bool(r["Single MFP per 30 DES"]) != bool(r["NDC-9 MFP per Unit Price"]):
            problems.append("one of the two prices is blank and the other is not")
        if problems:
            raise FetchError(f"{member} line {i}: " + "; ".join(problems))


def check_file(path: Path, meta: dict) -> tuple[str, list[dict]]:
    """read_member and check_rows, and the member's date stamp is the zip's."""
    member, rows = read_member(path)
    m = MEMBER_RE.match(member)
    if not m:
        raise FetchError(f"{path.name}: CSV member {member!r} is not named as expected")
    if stamp_date(m.group(1)) != meta["as_of_date"]:
        raise FetchError(f"{path.name}: member {member!r} is dated {stamp_date(m.group(1))}, the zip {meta['as_of_date']}")
    check_rows(member, rows)
    return member, rows


def main(argv: list[str] | None = None) -> int:
    args = cachelib.arg_parser(__doc__.split("\n\n")[0]).parse_args(argv)
    label = "Negotiated prices (MFP)"
    entry, happened, code = cachelib.run_source("mfp", label, lambda: meta_for(find_file()), args.offline, args.force,
                                                lambda part, meta: check_file(part, meta))
    if code:
        return cachelib.finish(code, args)
    try:
        member, rows = check_file(cachelib.cached_path(entry), entry)
    except (FetchError, zipfile.BadZipFile, UnicodeDecodeError, zlib.error, EOFError) as e:
        print(f"{label}: FAILED: {e}", file=sys.stderr)
        return cachelib.finish(4, args)
    if not args.offline and entry.get("member") != member:
        entry = cachelib.update_entry("mfp", member=member)

    def day(s: str) -> dt.date:
        return dt.datetime.strptime(s, "%m/%d/%Y").date()
    void = sum(1 for r in rows if r["MFP End Date"] and day(r["MFP End Date"]) < day(r["MFP Effective Date"]))
    by_ipay = Counter(r["IPAY"] for r in rows)
    unpriced = sum(1 for r in rows if not r["NDC-9 MFP per Unit Price"])
    print(f"""
{label}  {entry['title']}
  status          {happened}
  file            {entry['file']}  ({entry['bytes'] / 1e3:,.1f} KB)
  member          {member}
  sha256          {entry['sha256']}  (verified)
  source          {entry['landing_url']}
  retrieved       {entry['retrieved_date']}   file date {entry['as_of_date']} (Last-Modified {entry.get('last_modified')})
  rows            {len(rows):,}  ({len({r['NDC-9'] for r in rows}):,} NDC-9s, {len({r['NDC-11'] for r in rows}):,} NDC-11s; by IPAY {dict(sorted(by_ipay.items()))})
                  {void} end before they start (void); {unpriced} carry no price
""".rstrip())
    return cachelib.finish(0, args)


if __name__ == "__main__":
    sys.exit(main())
