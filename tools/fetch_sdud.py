#!/usr/bin/env python3
"""Fetch CMS State Drug Utilization Data (national rows) and the rebate program's unit types.

State Drug Utilization Data (SDUD) is what state Medicaid programs report to CMS for the drugs
they paid for: per NDC, per quarter, the units reimbursed and the number of prescriptions, fee
for service (FFSU) and managed care (MCOU) on separate rows. data.medicaid.gov publishes one
dataset per year; the rows whose State is "XX" are CMS's national totals. A cell with fewer than
11 prescriptions is suppressed: its row is there, with "Suppression Used" true and no numbers.

SDUD counts units "based on Unit Type", the unit each NDC has in the Medicaid Drug Rebate
Program (MDRP). "Drug Products in the Medicaid Drug Rebate Program" files that unit type per NDC
per quarter. OpenBill uses it to check that an NDC's units are NADAC's pricing unit before it
divides one by the other (docs/DECISIONS.md, decision 94).

What this does:
  1. Finds the "State Drug Utilization Data <year>" datasets through the data.medicaid.gov
     metastore (never a pinned dataset id) and asks the datastore how many national rows each
     quarter has, newest first, until it has the newest four quarters with rows. They must be
     four quarters in a row.
  2. Downloads each quarter's national rows from the datastore and writes them, one header,
     oldest quarter first, as one CSV in tools/cache (key "sdud").
  3. Finds "Drug Products in the Medicaid Drug Rebate Program" the same way and downloads its
     NDC, Year, Quarter and Unit Type columns from the oldest SDUD year on (key "mdrp").
  4. Records both in tools/cache/manifest.json and verifies the cached files on every run. The
     datastore sends no ETag, so a file is downloaded again only when a dataset's modified date
     or the quarters change (cachelib.ensure_assembled), or with --force.
  5. Checks every part before it is kept: the header, the state, the year and quarter, the NDC,
     the numbers, and the row count the datastore gave for the query.

With no network it verifies and reports on the cached copies instead, and says NOT REFRESHED.
Standard library only.

Usage:
  python tools/fetch_sdud.py            # fetch if changed, then report
  python tools/fetch_sdud.py --offline  # never touch the network
  python tools/fetch_sdud.py --force    # re-download even if unchanged
  python tools/fetch_sdud.py --require-online  # exit 5 if only the cached copies could be used
"""

from __future__ import annotations

import csv
import io
import re
import sys
import urllib.parse
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cachelib  # noqa: E402
from cachelib import FetchError  # noqa: E402

KEY = "sdud"
MDRP_KEY = "mdrp"

API = "https://data.medicaid.gov/api/1"
LANDING = "https://data.medicaid.gov/dataset/{id}"
SDUD_TITLE_RE = re.compile(r"^State Drug Utilization Data (20\d{2})$")
MDRP_TITLE = "Drug Products in the Medicaid Drug Rebate Program"
NATIONAL = "XX"
QUARTERS = 4
# A year's dataset is looked at only this far back from the newest one: four quarters never
# reach further than the year before, and a year with no rows at all is a gap, not old data.
YEARS_BACK = 2
MDRP_FILE_RE = re.compile(r"drugproducts-q([1-4])-(20\d{2})\.csv$", re.I)

# The columns build_drugs.py parses. If CMS changes the file, stop rather than guess.
SDUD_COLUMNS = [
    "Utilization Type",
    "State",
    "NDC",
    "Labeler Code",
    "Product Code",
    "Package Size",
    "Year",
    "Quarter",
    "Suppression Used",
    "Product Name",
    "Units Reimbursed",
    "Number of Prescriptions",
    "Total Amount Reimbursed",
    "Medicaid Amount Reimbursed",
    "Non Medicaid Amount Reimbursed",
]
MDRP_PROPERTIES = ["ndc", "year", "quarter", "unit_type"]
MDRP_COLUMNS = ["NDC", "Year", "Quarter", "Unit Type"]
UTILIZATION_TYPES = ("FFSU", "MCOU")
NDC_RE = re.compile(r"^\d{11}$")
UNITS_RE = re.compile(r"^\d{1,12}(?:\.\d{1,3})?$")
COUNT_RE = re.compile(r"^\d{1,12}$")
AMOUNT_RE = re.compile(r"^\d{1,12}(?:\.\d{1,2})?$")
UNIT_TYPE_RE = re.compile(r"^[A-Z]{2,3}$")


def _search(fulltext: str) -> list[dict]:
    found = cachelib.get_json(f"{API}/search?fulltext={urllib.parse.quote(fulltext)}&page-size=100")
    results = found["results"]
    return list(results.values() if isinstance(results, dict) else results)


def _dataset(ident: str) -> dict:
    return cachelib.get_json(f"{API}/metastore/schemas/dataset/items/{ident}?show-reference-ids=false")


def _unwrap(o):
    # DKAN wraps referenced objects as {"identifier": ..., "data": {...}}.
    return o.get("data", o) if isinstance(o, dict) else {}


def _query(ident: str, conditions: list[tuple[str, str, str]], extra: list[tuple[str, str]]) -> str:
    params = list(extra)
    for i, (prop, op, value) in enumerate(conditions):
        params += [(f"conditions[{i}][property]", prop), (f"conditions[{i}][value]", value), (f"conditions[{i}][operator]", op)]
    return urllib.parse.urlencode(params)


def _count(ident: str, conditions: list[tuple[str, str, str]]) -> int:
    q = _query(ident, conditions, [("limit", "1"), ("count", "true"), ("results", "false")])
    n = cachelib.get_json(f"{API}/datastore/query/{ident}/0?{q}")["count"]
    if not isinstance(n, int) or n < 0:
        raise FetchError(f"the datastore gave no row count for dataset {ident}")
    return n


def _download_url(ident: str, conditions: list[tuple[str, str, str]], properties: list[str] | None = None) -> str:
    extra = [("format", "csv")] + [(f"properties[{i}]", p) for i, p in enumerate(properties or [])]
    return f"{API}/datastore/query/{ident}/0/download?{_query(ident, conditions, extra)}"


def sdud_datasets() -> list[dict]:
    """The yearly SDUD datasets, newest first: [{year, id, title, modified, license, publisher}]."""
    by_year: dict[int, list[dict]] = {}
    for item in _search("State Drug Utilization Data"):
        m = SDUD_TITLE_RE.match(str(item.get("title", "")).strip())
        if m:
            by_year.setdefault(int(m.group(1)), []).append(item)
    if not by_year:
        raise FetchError("no 'State Drug Utilization Data <year>' dataset found")
    for year, items in by_year.items():
        if len(items) > 1:
            raise FetchError(f"more than one State Drug Utilization Data dataset for {year}: {[i['identifier'] for i in items]}")
    out = []
    for year in sorted(by_year, reverse=True)[: YEARS_BACK + 1]:
        ds = _dataset(by_year[year][0]["identifier"])
        out.append({
            "year": year,
            "id": ds["identifier"],
            "title": ds["title"],
            "modified": ds.get("modified"),
            "license": ds.get("license"),
            "publisher": _unwrap(ds.get("publisher")).get("name") or "data.medicaid.gov",
        })
    return out


def newest_quarters(datasets: list[dict]) -> list[dict]:
    """The newest QUARTERS quarters with national rows, oldest first, each with its dataset and row count."""
    found = []
    for ds in datasets:
        for q in (4, 3, 2, 1):
            if len(found) == QUARTERS:
                break
            cond = [("state", "=", NATIONAL), ("year", "=", str(ds["year"])), ("quarter", "=", str(q))]
            n = _count(ds["id"], cond)
            if n == 0 and not found:
                continue  # not published yet
            if n == 0:
                raise FetchError(f"State Drug Utilization Data {ds['year']} Q{q} has no national rows, but a later quarter has: a gap, so no four quarters in a row")
            found.append({"year": ds["year"], "quarter": q, "rows": n, "dataset": ds, "conditions": cond})
    if len(found) < QUARTERS:
        raise FetchError(f"found only {len(found)} quarters of national State Drug Utilization Data")
    found.reverse()
    for a, b in zip(found, found[1:]):
        if (b["year"] * 4 + b["quarter"]) - (a["year"] * 4 + a["quarter"]) != 1:
            raise FetchError(f"the quarters found are not in a row: {[(x['year'], x['quarter']) for x in found]}")
    return found


def quarter_period(year: int, quarter: int, end: bool) -> str:
    month = (quarter - 1) * 3 + (3 if end else 1)
    if not end:
        return f"{year}-{month:02d}-01"
    return f"{year}-{month:02d}-{31 if month in (3, 12) else 30}"


def resolve_sdud() -> dict:
    datasets = sdud_datasets()
    quarters = newest_quarters(datasets)
    first, last = quarters[0], quarters[-1]
    used = []
    for q in quarters:
        if q["dataset"] not in used:
            used.append(q["dataset"])
    newest = last["dataset"]
    parts = [{
        "url": _download_url(q["dataset"]["id"], q["conditions"]),
        "label": f"{q['dataset']['title']}, Q{q['quarter']}, State {NATIONAL}",
        "year": q["year"],
        "quarter": q["quarter"],
        "rows": q["rows"],
        "dataset_id": q["dataset"]["id"],
    } for q in quarters]
    return {
        "title": f"State Drug Utilization Data, national rows (State {NATIONAL}), {first['year']} Q{first['quarter']} to {last['year']} Q{last['quarter']}",
        "dataset_title": newest["title"],
        "dataset_id": newest["id"],
        "datasets": [{"id": d["id"], "title": d["title"], "modified": d["modified"]} for d in used],
        "dataset_modified": newest["modified"],
        "license": newest["license"],
        "publisher": newest["publisher"],
        "landing_url": LANDING.format(id=newest["id"]),
        "download_url": parts[-1]["url"],
        "parts": parts,
        "quarters": [f"{q['year']}Q{q['quarter']}" for q in quarters],
        "fingerprint": "|".join([f"{d['id']}@{d['modified']}" for d in used] + [f"{p['year']}Q{p['quarter']}:{p['rows']}" for p in parts]),
        "file": f"sdud-national-{first['year']}q{first['quarter']}-{last['year']}q{last['quarter']}.csv",
        # The newest modified date among the datasets used: when CMS last changed what the file holds.
        "as_of_date": max(str(d["modified"] or "")[:10] for d in used) or None,
        "period": f"{quarter_period(first['year'], first['quarter'], False)}/{quarter_period(last['year'], last['quarter'], True)}",
    }


def _rows_of(data: bytes, columns: list[str], what: str) -> list[list[str]]:
    text = data.decode("utf-8-sig")
    rows = list(csv.reader(io.StringIO(text, newline="")))
    if not rows or rows[0] != columns:
        raise FetchError(f"unexpected header in {what}:\n  got      {rows[0] if rows else None}\n  expected {columns}")
    return [r for r in rows[1:] if r]


def check_sdud_row(r: list[str], year: int, quarter: int, where: str) -> None:
    c = dict(zip(SDUD_COLUMNS, r))
    if len(r) != len(SDUD_COLUMNS):
        raise FetchError(f"{where}: a row has {len(r)} fields, not {len(SDUD_COLUMNS)}")
    if c["State"] != NATIONAL or c["Year"] != str(year) or c["Quarter"] != str(quarter):
        raise FetchError(f"{where}: a row for State {c['State']!r}, {c['Year']} Q{c['Quarter']}")
    if c["Utilization Type"] not in UTILIZATION_TYPES:
        raise FetchError(f"{where}: Utilization Type {c['Utilization Type']!r}")
    if not NDC_RE.match(c["NDC"]):
        raise FetchError(f"{where}: NDC {c['NDC']!r} is not 11 digits")
    if c["Suppression Used"] == "true":
        if c["Units Reimbursed"] or c["Number of Prescriptions"] or c["Total Amount Reimbursed"]:
            raise FetchError(f"{where}: NDC {c['NDC']} is suppressed but has numbers")
    elif c["Suppression Used"] == "false":
        if not UNITS_RE.match(c["Units Reimbursed"]) or not COUNT_RE.match(c["Number of Prescriptions"]):
            raise FetchError(f"{where}: NDC {c['NDC']}: units {c['Units Reimbursed']!r}, prescriptions {c['Number of Prescriptions']!r}")
        if not AMOUNT_RE.match(c["Total Amount Reimbursed"]):
            raise FetchError(f"{where}: NDC {c['NDC']}: Total Amount Reimbursed {c['Total Amount Reimbursed']!r}")
    else:
        raise FetchError(f"{where}: Suppression Used {c['Suppression Used']!r}")


def assemble_sdud(got: list[tuple[dict, bytes]]) -> bytes:
    out = io.StringIO(newline="")
    w = csv.writer(out, lineterminator="\n")
    w.writerow(SDUD_COLUMNS)
    for part, data in got:
        body = _rows_of(data, SDUD_COLUMNS, part["label"])
        if len(body) != part["rows"]:
            raise FetchError(f"{part['label']}: {len(body):,} rows downloaded, the datastore counted {part['rows']:,}")
        for r in body:
            check_sdud_row(r, part["year"], part["quarter"], part["label"])
        w.writerows(body)
    return out.getvalue().encode("utf-8")


def resolve_mdrp(from_year: int) -> dict:
    items = [i for i in _search(MDRP_TITLE) if str(i.get("title", "")).strip() == MDRP_TITLE]
    if len(items) != 1:
        raise FetchError(f"expected one '{MDRP_TITLE}' dataset, found {len(items)}")
    ds = _dataset(items[0]["identifier"])
    dists = [_unwrap(d) for d in ds.get("distribution", [])]
    named = [m for m in (MDRP_FILE_RE.search(str(d.get("downloadURL", ""))) for d in dists) if m]
    if len(named) != 1:
        raise FetchError(f"expected one drugproducts-qN-YYYY.csv distribution on {ds['identifier']}, found {len(named)}")
    q, y = int(named[0].group(1)), int(named[0].group(2))
    cond = [("year", ">=", str(from_year))]
    rows = _count(ds["identifier"], cond)
    url = _download_url(ds["identifier"], cond, MDRP_PROPERTIES)
    return {
        "title": f"{ds['title']}: NDC, Year, Quarter and Unit Type, {from_year} Q1 to {y} Q{q}",
        "dataset_title": ds["title"],
        "dataset_id": ds["identifier"],
        "dataset_modified": ds.get("modified"),
        "license": ds.get("license"),
        "publisher": _unwrap(ds.get("publisher")).get("name") or "data.medicaid.gov",
        "landing_url": LANDING.format(id=ds["identifier"]),
        "download_url": url,
        "parts": [{"url": url, "label": f"{ds['title']}, {', '.join(MDRP_COLUMNS)}, Year >= {from_year}", "rows": rows, "from_year": from_year}],
        "fingerprint": f"{ds['identifier']}@{ds.get('modified')}|{from_year}..{y}Q{q}:{rows}",
        "file": f"mdrp-unit-types-{from_year}q1-{y}q{q}.csv",
        "period": None,  # the unit each NDC is counted in: a reference, not period data
        "newest_quarter": f"{y}Q{q}",
        "as_of_date": str(ds.get("modified") or "")[:10] or None,
    }


def assemble_mdrp(got: list[tuple[dict, bytes]]) -> bytes:
    out = io.StringIO(newline="")
    w = csv.writer(out, lineterminator="\n")
    w.writerow(MDRP_COLUMNS)
    for part, data in got:
        body = _rows_of(data, MDRP_COLUMNS, part["label"])
        if len(body) != part["rows"]:
            raise FetchError(f"{part['label']}: {len(body):,} rows downloaded, the datastore counted {part['rows']:,}")
        for r in body:
            if len(r) != 4 or not NDC_RE.match(r[0]) or not r[1].isdigit() or int(r[1]) < part["from_year"] or r[2] not in ("1", "2", "3", "4") or not UNIT_TYPE_RE.match(r[3]):
                raise FetchError(f"{part['label']}: an unexpected row {r[:4]!r}")
        w.writerows(body)
    return out.getvalue().encode("utf-8")


def summarise_sdud(path: Path) -> dict:
    quarters: Counter[str] = Counter()
    suppressed = 0
    ndcs = set()
    with path.open("r", encoding="utf-8", newline="") as f:
        reader = csv.reader(f)
        if next(reader, None) != SDUD_COLUMNS:
            raise FetchError(f"{path.name}: unexpected header")
        for r in reader:
            if not r:
                continue
            check_sdud_row(r, int(r[6]), int(r[7]), path.name)
            quarters[f"{r[6]}Q{r[7]}"] += 1
            suppressed += r[8] == "true"
            ndcs.add(r[2])
    if not quarters:
        raise FetchError(f"{path.name} has a header but no rows")
    return {"rows": sum(quarters.values()), "quarters": dict(sorted(quarters.items())), "suppressed": suppressed, "ndcs": len(ndcs)}


def summarise_mdrp(path: Path) -> dict:
    types: Counter[str] = Counter()
    quarters = set()
    with path.open("r", encoding="utf-8", newline="") as f:
        reader = csv.reader(f)
        if next(reader, None) != MDRP_COLUMNS:
            raise FetchError(f"{path.name}: unexpected header")
        for r in reader:
            if not r:
                continue
            if len(r) != 4 or not NDC_RE.match(r[0]) or not UNIT_TYPE_RE.match(r[3]):
                raise FetchError(f"{path.name}: an unexpected row {r[:4]!r}")
            types[r[3]] += 1
            quarters.add(f"{r[1]}Q{r[2]}")
    if not types:
        raise FetchError(f"{path.name} has a header but no rows")
    return {"rows": sum(types.values()), "unit_types": dict(types.most_common()), "quarters": sorted(quarters)}


def main(argv: list[str] | None = None) -> int:
    args = cachelib.arg_parser(__doc__.split("\n\n")[0]).parse_args(argv)
    summary = {}

    def validate_sdud(part: Path, meta: dict) -> None:
        summary["sdud"] = summarise_sdud(part)

    entry, happened, code = cachelib.run_source(KEY, "SDUD", resolve_sdud, args.offline, args.force, validate_sdud, assemble_sdud)
    if code:
        return code
    try:
        s = summary.get("sdud") or summarise_sdud(cachelib.cached_path(entry))
    except (FetchError, ValueError, IndexError) as e:
        print(f"FAILED: {e}", file=sys.stderr)
        return 4
    print(f"""
SDUD  {entry.get('title')}
  status          {happened}
  file            {entry['file']}  ({entry['bytes'] / 1e6:,.1f} MB)
  sha256          {entry['sha256']}  (verified)
  source          {entry['landing_url']}
  retrieved       {entry['retrieved_date']}
  period          {entry.get('period')}
  rows            {s['rows']:,}  ({', '.join(f'{q}: {n:,}' for q, n in s['quarters'].items())}); {s['suppressed']:,} suppressed; {s['ndcs']:,} NDCs
""".rstrip())

    from_year = int(entry["quarters"][0][:4])

    def validate_mdrp(part: Path, meta: dict) -> None:
        summary["mdrp"] = summarise_mdrp(part)

    m_entry, m_happened, code = cachelib.run_source(MDRP_KEY, "MDRP", lambda: resolve_mdrp(from_year), args.offline, args.force, validate_mdrp, assemble_mdrp)
    if code:
        return code
    try:
        m = summary.get("mdrp") or summarise_mdrp(cachelib.cached_path(m_entry))
    except (FetchError, ValueError, IndexError) as e:
        print(f"FAILED: {e}", file=sys.stderr)
        return 4
    missing = [q for q in entry["quarters"] if q not in m["quarters"]]
    print(f"""
MDRP  {m_entry.get('title')}
  status          {m_happened}
  file            {m_entry['file']}  ({m_entry['bytes'] / 1e6:,.1f} MB)
  sha256          {m_entry['sha256']}  (verified)
  source          {m_entry['landing_url']}
  retrieved       {m_entry['retrieved_date']}
  rows            {m['rows']:,} in {m['quarters'][0]} .. {m['quarters'][-1]}; unit types {', '.join(f'{k} {v:,}' for k, v in m['unit_types'].items())}
""".rstrip())
    if missing:
        print(f"FAILED: the rebate program file has no unit types for {', '.join(missing)}, quarters the utilization file uses.", file=sys.stderr)
        return 4
    return cachelib.finish(0, args)


if __name__ == "__main__":
    sys.exit(main())
