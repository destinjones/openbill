#!/usr/bin/env python3
"""Build data/drugs.json (schema openbill.drugs/5) from tools/cache/. Never touches the network.

Inputs (each verified against its sha256 in tools/cache/manifest.json before anything is read):
  nadac          NADAC weekly file: one row per NDC in the newest weekly file.
  fda_ndc        FDA NDC Directory: row.identity, by exact NDC-11 join, with identity.pharm_classes
                 from the product's PHARM_CLASSES (left out when FDA gives none).
  partd          Medicare Part D Spending by Drug: part_d_names (one entry per Part D "Overall"
                 row some NDC joined), and row.part_d = {key, basis} pointing into it, by brand /
                 generic NAME join (precision over recall: ambiguous or release-form-mismatched
                 names stay null; a name CMS marks * keeps only NDCs with a known FDA route, in
                 the route the NDCs joined to it share: the route of the row's FDA identity, or,
                 for an NDC the Directory does not list as a package of its own, the route of
                 the FDA product record of its product code that the join already accepted,
                 which follows the identity rows' route and never votes; recorded on the row as
                 part_d.route_from = "fda_product" with route, product_ndc and inner_of).
  asp_crosswalk  Part B NDC-HCPCS crosswalk: NDC-11 -> HCPCS, package size and billable units
                 (row.part_b), and the labelers billing under each code.
  asp_limits     Part B payment limit file: part_b_codes (HCPCS -> payment limit, coinsurance),
                 one entry per code some row points to.
  mfp            Medicare negotiated price file (the "maximum fair price"): row.mfp, by NDC-9 (the
                 first 9 digits of the row's NDC-11), with every price row of that NDC-9 that does
                 not end before it starts (in force, from a later January 1, or a row CMS lists
                 with a start date and no price yet); which one applies on a date is for src/core.
                 A row with neither a start date nor a price ("MFP not established") is counted
                 and left out. mfp_without_nadac lists the NDC-9s no NADAC row has, with the reason.
  medicaid_fees  CMS's state Medicaid reimbursement table (PDF), cached only to check that
                 tools/sources/medicaid_dispensing_fees.csv, a hand transcription, is of that file:
                 medicaid_dispensing_fees, one entry per state, DC and territory, as transcribed.
                 No median or other figure is computed from it here.
  sdud           CMS State Drug Utilization Data, national rows (State XX) of the newest four
                 quarters, as tools/fetch_sdud.py assembles them: row.medicaid_use, per NDC, the
                 units reimbursed and the prescriptions summed over its rows (fee for service and
                 managed care, four quarters), and how many of its rows CMS suppressed.
  mdrp           The Medicaid Drug Rebate Program's product data: row.medicaid_use.unit_types, the
                 unit types it gives the NDC in those quarters, the unit SDUD counts it in. Whether
                 that unit is NADAC's, and the average fill, are for src/core (decision 94).

Part D publishes one figure per drug name and Part B one limit per HCPCS code, so those figures
are written once, in tables keyed the way CMS keys them; facts that are per NDC stay on the row.

Every number written is a full provenance record (value, kind, state, reason, source_name,
source_url, source_file, effective_date, retrieved_date, and where they apply as_of_date, per,
period; optional fields are left out, never null). For period data (the Part D data year, the
Part B quarter) effective_date is the START of the period and period is always set. Only numbers
printed in a source file are written, all as state "filed"; calculations belong to
src/core/rules.js. A blank or unparseable cell is never written as 0: the record (or the
whole join) is left out and counted in "counts".

Output is sorted, one row per line, LF line ends, and depends only on the cached files, so an
unchanged cache rebuilds byte-identical JSON.

Usage:
  python tools/build_drugs.py
Writes review samples to the directory in $OPENBILL_SAMPLES if set.
"""

from __future__ import annotations

import csv
import datetime as dt
import hashlib
import io
import json
import os
import re
import sys
import zipfile
from collections import Counter, defaultdict
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "tools" / "cache"
MANIFEST = CACHE / "manifest.json"
OUT = ROOT / "data" / "drugs.json"
SCHEMA = "openbill.drugs/5"

# Mirrors PRICE_STATES in src/core/provenance.js, which is canonical.
FILED = "filed"

SOURCE_IDS = ("nadac", "fda_ndc", "partd", "asp_limits", "asp_crosswalk", "mfp", "medicaid_fees", "sdud", "mdrp", "nadac_same_year")
SOURCE_NAMES = {
    "nadac": "CMS NADAC",
    "fda_ndc": "FDA NDC Directory",
    "partd": "Medicare Part D",
    "asp_limits": "Medicare Part B",
    "asp_crosswalk": "Medicare Part B crosswalk",
    "mfp": "CMS Medicare negotiated price file",
    "medicaid_fees": "CMS state Medicaid reimbursement table",
    "sdud": "CMS State Drug Utilization Data",
    "mdrp": "CMS Medicaid Drug Rebate Program product data",
    # N5 (decision 95): NADAC's own yearly file of the year Part D's figures cover.
    "nadac_same_year": "CMS NADAC",
}
STALE_AFTER_DAYS = 14  # NADAC is weekly; two missed weeks means something is wrong upstream.
# A share of NADAC rows rejected above this stops the build, before data/drugs.json is touched: a
# unit or column change upstream looks like this, and every real file so far has rejected none.
MAX_REJECT_SHARE = 0.005

# From the NADAC data dictionary, "Explanation Code" (data.medicaid.gov data dictionary
# de58d5ec-4515-494e-ae3f-620200f72989, read 2026-10-17), with codes 1 and 2 as CMS's current
# methodology gives them: the stage 2 wording spec's panel.code1 and panel.code2 (src/core/words.js;
# tests/data.test.js checks the two texts agree). Code 1: the most recent monthly survey (fact
# nadac-32). Code 2: the methodology says it is not currently used (nadac-17); the old "within 2%,
# carried forward" meaning is from an out-of-date PDF (nadac-18), and that rule was removed from
# 2024-04-17 (nadac-19), so a code-2 row is not counted as carried forward.
EXPLANATION = {
    "1": "calculated from the most recent monthly survey",
    "2": "CMS's methodology says this code is not currently used, but the file still carries it, so we show it as filed",
    "3": "the survey-based NADAC was adjusted for changes in published pricing, or after a help-desk inquiry",
    "4": "carried forward from the previous file",
    "5": "calculated based on package size",
    "6": "the CMS Covered Outpatient Drug Product File S/I/N drug category was not applied when grouping drugs for the calculation",
}
# Code 4 only: "The NADAC was carried forward from the previous file" (nadac-16).
CARRIED_FORWARD = {"4"}

NDC_RE = re.compile(r"^\d{11}$")
PRICE_RE = re.compile(r"^\d+(\.\d+)?$")
UNITS = {"EA", "ML", "GM"}


# ============================================================ small helpers

def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def iso(us_date: str) -> str:
    return dt.datetime.strptime(us_date.strip(), "%m/%d/%Y").date().isoformat()


def positive(s: str | None) -> Decimal | None:
    """A positive decimal printed in the file, or None. Never a zero standing in for a blank."""
    s = (s or "").strip().replace(",", "")
    if not PRICE_RE.match(s):
        return None
    try:
        d = Decimal(s)
    except InvalidOperation:
        return None
    return d if d > 0 else None


def non_negative(s: str | None) -> Decimal | None:
    """A printed decimal >= 0 (a coinsurance of 0.000 is a real, printed value)."""
    s = (s or "").strip()
    if not PRICE_RE.match(s):
        return None
    try:
        return Decimal(s)
    except InvalidOperation:
        return None


def num(d: Decimal) -> int | float:
    """JSON number for a printed decimal: an int when it is whole, else the nearest float."""
    return int(d) if d == d.to_integral_value() and abs(d) < 10**15 else float(d)


def period_start(period: str) -> str:
    """Period data is effective from the start of its period (docs/ARCHITECTURE.md, Price records)."""
    return period.split("/")[0]


def period_end(period: str) -> str:
    """The last day of a period written start/end ("2024-01-01/2024-12-31" -> "2024-12-31")."""
    return period.split("/")[-1]


def ndc11_from_fda(code: str) -> str | None:
    """FDA package NDC (4-4-2, 5-3-2 or 5-4-1, hyphenated) -> 5-4-2 without hyphens."""
    parts = code.strip().split("-")
    if len(parts) != 3 or not all(p.isdigit() for p in parts):
        return None
    a, b, c = parts
    shape = (len(a), len(b), len(c))
    if shape == (4, 4, 2):
        a = "0" + a
    elif shape == (5, 3, 2):
        b = "0" + b
    elif shape == (5, 4, 1):
        c = "0" + c
    elif shape != (5, 4, 2):
        return None
    return a + b + c


def blank_to_none(s: str) -> str | None:
    s = " ".join((s or "").split())
    return s or None


# ============================================================ sources

def load_sources() -> dict[str, dict]:
    if not MANIFEST.exists():
        sys.exit("No tools/cache/manifest.json. Run tools/fetch_all.py first.")
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    out = {}
    for key in SOURCE_IDS:
        src = manifest.get(key)
        if not src:
            sys.exit(f"Manifest has no '{key}' entry. Run tools/fetch_all.py first.")
        path = CACHE / src["file"]
        if not path.exists():
            sys.exit(f"Cached file missing: {path.name}. Run tools/fetch_all.py.")
        got = sha256_file(path)
        if got != src["sha256"] or path.stat().st_size != src["bytes"]:
            sys.exit(f"Hash mismatch for {path.name}: manifest {src['sha256']}, file {got}. Refusing to build.")
        if not src.get("landing_url"):
            sys.exit(f"Manifest entry '{key}' has no landing_url; every source needs one.")
        out[key] = {**src, "path": path}
    return out


def record(value, kind, reason, src, effective_date, per=None, period=None, source_key=None):
    rec = {
        "value": value,
        "kind": kind,
        "state": FILED,
        "reason": reason,
        "source_name": SOURCE_NAMES[source_key],
        "source_url": src["landing_url"],
        "source_file": src["file"],
        "effective_date": effective_date,
        "retrieved_date": src["retrieved_date"],
    }
    # Optional fields are left out rather than written as null.
    if src.get("as_of_date"):
        rec["as_of_date"] = src["as_of_date"]
    if per is not None:
        rec["per"] = per
    if period is not None:
        rec["period"] = period
    return rec


# ============================================================ NADAC

def nadac_reason(codes: list[str], unit: str) -> str:
    parts = [f"{c}: {EXPLANATION.get(c, 'code not in the NADAC data dictionary')}" for c in codes]
    return f"Read from the NADAC file, dollars per {unit}. Explanation code " + "; ".join(parts) + "."


def read_nadac(path: Path) -> tuple[list[dict], str, int]:
    """Rows of the newest weekly file only (the CSV stacks every week of the year)."""
    latest, keep, weeks = None, [], set()
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):  # streamed: the full year is over a million rows
            week = iso(r["As of Date"])
            weeks.add(week)
            if latest is None or week > latest:
                latest, keep = week, []
            if week == latest:
                keep.append(r)
    if not keep:
        sys.exit(f"{path.name} has no rows. Not building an empty drugs.json.")
    return keep, latest, len(weeks)


def build_nadac_rows(raw: list[dict], src: dict) -> tuple[dict[str, dict], list, int]:
    rows: dict[str, dict] = {}
    rejected: list[tuple[str, str]] = []
    duplicates = 0
    for r in raw:
        ndc = r["NDC"].strip()
        name = " ".join(r["NDC Description"].split())
        unit = r["Pricing Unit"].strip()
        value = positive(r["NADAC Per Unit"])
        if not NDC_RE.match(ndc):
            rejected.append((ndc, f"NDC is not 11 digits: {ndc!r}"))
            continue
        if not name:
            rejected.append((ndc, "empty NDC description"))
            continue
        if unit not in UNITS:
            rejected.append((ndc, f"unknown pricing unit {unit!r}"))
            continue
        if value is None:
            rejected.append((ndc, f"NADAC per unit is not a positive number: {r['NADAC Per Unit']!r}"))
            continue
        codes = [c for c in re.split(r"[,\s]+", r["Explanation Code"].strip()) if c]
        row = {
            "ndc": ndc,
            "name": name,
            "unit": unit,
            "otc": r["OTC"].strip() == "Y",
            "rate_class": r["Classification for Rate Setting"].strip(),
            "explanation_codes": codes,
            "carried_forward": bool(CARRIED_FORWARD & set(codes)),
            "identity": None,
            "nadac": record(num(value), "usd", nadac_reason(codes, unit), src, iso(r["Effective Date"]), unit, source_key="nadac"),
        }
        generic = positive(r["Corresponding Generic Drug NADAC Per Unit"])
        if generic is not None:
            row["generic_nadac"] = record(
                num(generic), "usd",
                f"Read from the NADAC file: the NADAC of the corresponding generic drug, listed on this brand NDC's row. Dollars per {unit}.",
                src, iso(r["Corresponding Generic Drug Effective Date"]), unit, source_key="nadac",
            )
        row["part_d"] = None
        row["part_b"] = None
        if ndc in rows:
            duplicates += 1
            if row["nadac"]["effective_date"] <= rows[ndc]["nadac"]["effective_date"]:
                continue
        rows[ndc] = row
    return rows, rejected, duplicates


# ------------------------------------------------------------ NADAC history (FX-04)

# The time-gap test (owner call 4, method.rule.time_gap) asks whether an NDC, or its product's weekly
# lower median, moved this many times or more across the weekly files of the yearly NADAC file. The
# core applies it; the build stores each NDC's lowest and highest filed weekly value, and the weekly
# values themselves only for products whose lower median could move that much.
HISTORY_SERIES_FROM = Decimal(3)
# A weekly file carries the week's price changes (nadac-31), so a week's As of Date and a rate's
# Effective Date can differ; each history record keeps both.
HISTORY_LOW_REASON = ("The lowest NADAC per unit filed for this NDC, in its current pricing unit, across the weekly files "
                      "the yearly NADAC file stacks; as_of_date is that weekly file and effective_date the rate's own date.")
HISTORY_HIGH_REASON = ("The highest NADAC per unit filed for this NDC, in its current pricing unit, across the weekly files "
                       "the yearly NADAC file stacks; as_of_date is that weekly file and effective_date the rate's own date.")


def read_nadac_history(path: Path, ndcs: set) -> dict[str, dict[str, tuple]]:
    """NDC -> {weekly As of Date: (Effective Date, NADAC Per Unit as written, Pricing Unit)} for the
    NDCs in ndcs, from the yearly file that stacks every weekly file of the year (nadac-28: the
    2026 file holds 44 As of Dates; od-06: the history needs a build-time reduction). Within one
    week the row with the latest Effective Date counts, the first in the file on a tie, as in
    build_nadac_rows()."""
    out: dict[str, dict[str, tuple]] = defaultdict(dict)
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            ndc = r["NDC"].strip()
            if ndc not in ndcs:
                continue
            week, eff = iso(r["As of Date"]), iso(r["Effective Date"])
            known = out[ndc].get(week)
            if known is None or eff > known[0]:
                out[ndc][week] = (eff, r["NADAC Per Unit"].strip(), r["Pricing Unit"].strip())
    return out


def history_points(row: dict, weeks_of: dict) -> list[tuple]:
    """(week, effective date, NADAC per unit) for each week the NDC is priced in its current unit."""
    pts = []
    for week in sorted(weeks_of):
        eff, value, unit = weeks_of[week]
        v = positive(value)
        if unit == row["unit"] and v is not None:
            pts.append((week, eff, v))
    return pts


def history_block(row: dict, pts: list, src: dict, week_index: dict | None, all_week_index: dict) -> dict:
    """row.nadac_history: the first week, the lowest and highest filed weekly values (the earliest
    week of each on a tie), and, when week_index is given, the weekly values as runs
    [first week index, last week index, value] over sources.nadac.history.weeks."""
    lo = min(pts, key=lambda p: (p[2], p[0]))
    hi = min(pts, key=lambda p: (-p[2], p[0]))
    out = {
        "from": pts[0][0],
        "low": record(num(lo[2]), "usd", HISTORY_LOW_REASON, {**src, "as_of_date": lo[0]}, lo[1], row["unit"], source_key="nadac"),
        "high": record(num(hi[2]), "usd", HISTORY_HIGH_REASON, {**src, "as_of_date": hi[0]}, hi[1], row["unit"], source_key="nadac"),
    }
    if week_index is not None:
        runs = []
        for week, _, v in pts:
            i = week_index[week]
            if runs and runs[-1][1] == i - 1 and runs[-1][2] == v:
                runs[-1][1] = i
            else:
                runs.append([i, i, v])
        out["series"] = [[a, b, num(v)] for a, b, v in runs]
    out["weekly"] = weekly_runs(pts, all_week_index)
    return out


def weekly_runs(pts: list, week_index: dict) -> list[list]:
    """row.nadac_history.weekly (N5, decision 95): every weekly file in which the NDC is priced in its
    current unit, as runs [first week index, last week index, NADAC per unit, effective date] over
    sources.nadac.history.weeks; a run is weeks in a row with the same filed value and the same
    effective date. Each week of a run is the filed record of that weekly file, as filed. The first
    run's first week is the NDC's first value of the year (the since-January line); the static drug
    pages draw and list every week from it. The page itself does not carry it (build.js pageDoc)."""
    runs: list[list] = []
    for week, eff, v in pts:
        i = week_index[week]
        if runs and runs[-1][1] == i - 1 and runs[-1][2] == v and runs[-1][3] == eff:
            runs[-1][1] = i
        else:
            runs.append([i, i, v, eff])
    return [[a, b, num(v), eff] for a, b, v, eff in runs]


def needs_series(points_by_ndc: list) -> bool:
    """Could the lower median of a product's NDCs move HISTORY_SERIES_FROM times or more? Only when
    it has two or more priced NDCs and its highest weekly value is that many times its lowest (a
    single NDC's median is its own series, which low and high already settle)."""
    vals = [v for pts in points_by_ndc for _, _, v in pts]
    return sum(1 for pts in points_by_ndc if pts) >= 2 and max(vals) >= HISTORY_SERIES_FROM * min(vals)


# ------------------------------------------------------------ NADAC of Part D's year (N5)

# The same-year check (rule same-year, decision 95) sets Part D's average for its data year against
# NADAC in one weekly file of NADAC's own file of that year: the first weekly file on or after 1 July,
# standing in for the whole year. The build reads each NDC's filed value in that file; the core picks
# the product's lower-middle one and divides. The build also measures how well one file stands in:
# for every NDC priced in its current unit in each weekly file of the year, how far the mid-year value
# is from the mean of all of them (sources.nadac_same_year.stand_in).
SAME_YEAR_REASON = "Read from NADAC's {year} file: this NDC's NADAC in its weekly file of {week}, dollars per {unit}."


def read_same_year(path: Path, ndcs: set, year: int) -> tuple[dict, list[str], str, int]:
    """NDC -> {week: (Effective Date, NADAC Per Unit as written, Pricing Unit)} for the NDCs in ndcs,
    as read_nadac_history() reads them, from NADAC's file of `year`; the file's weekly dates; the
    mid-year week; and how many NDCs that week's file lists. Stops when the file is not of `year` or
    has no weekly file on or after 1 July."""
    hist: dict[str, dict[str, tuple]] = defaultdict(dict)
    per_week: dict[str, set] = defaultdict(set)
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            ndc = r["NDC"].strip()
            week, eff = iso(r["As of Date"]), iso(r["Effective Date"])
            per_week[week].add(ndc)
            if ndc not in ndcs:
                continue
            known = hist[ndc].get(week)
            if known is None or eff > known[0]:
                hist[ndc][week] = (eff, r["NADAC Per Unit"].strip(), r["Pricing Unit"].strip())
    weeks = sorted(per_week)
    if not weeks:
        sys.exit(f"{path.name}: no weekly file in it. Re-run tools/fetch_nadac_year.py.")
    if any(not w.startswith(f"{year}-") for w in weeks):
        sys.exit(f"{path.name}: weekly files from {weeks[0]} to {weeks[-1]}, not all of {year}, Part D's data year. Re-run tools/fetch_nadac_year.py.")
    after = [w for w in weeks if w >= f"{year}-07-01"]
    if not after:
        sys.exit(f"{path.name}: no weekly file on or after {year}-07-01.")
    return hist, weeks, after[0], len(per_week[after[0]])


def pct1(d: Decimal) -> int | float:
    """A share as a percentage to one decimal place, half up."""
    return num((d * 100).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def same_year_rows(rows: dict, src: dict, year: int) -> dict:
    """Write row.nadac_same_year on each row priced in its current unit in the mid-year weekly file of
    NADAC's file of `year`, and return what sources.nadac_same_year adds: the weeks, the mid-year
    week, and the stand-in measure (the median and the 90th percentile, nearest rank, of
    |mid-year value - mean of every weekly value| / that mean, over the NDCs priced in their current
    unit in every weekly file of the year)."""
    hist, weeks, mid, listed = read_same_year(src["path"], set(rows), year)
    if src.get("mid_year_week") not in (None, mid):
        sys.exit(f"Manifest says the mid-year NADAC file of {year} is {src.get('mid_year_week')}; the file's is {mid}. Re-run tools/fetch_nadac_year.py.")
    at = {**src, "as_of_date": mid}
    diffs: list[Decimal] = []
    other_unit = 0
    for ndc, row in rows.items():
        h = hist.get(ndc, {})
        p = h.get(mid)
        if p is None:
            continue
        v = positive(p[1])
        if p[2] != row["unit"] or v is None:
            other_unit += 1
            continue
        row["nadac_same_year"] = record(num(v), "usd", SAME_YEAR_REASON.format(year=year, week=mid, unit=row["unit"]), at, p[0], row["unit"],
                                        source_key="nadac_same_year")
        vals = [positive(h[w][1]) for w in weeks if w in h and h[w][2] == row["unit"]]
        if len(vals) == len(weeks) and all(x is not None for x in vals):
            mean = sum(vals) / len(vals)
            diffs.append(abs(v - mean) / mean)
    diffs.sort()
    n = len(diffs)
    if n == 0:
        sys.exit(f"No NDC is priced in every weekly file of NADAC's {year} file; the stand-in cannot be measured.")
    median = diffs[n // 2] if n % 2 else (diffs[n // 2 - 1] + diffs[n // 2]) / 2
    p90 = diffs[-(-9 * n // 10) - 1]
    return {
        "data_year": year,
        "weeks_in_file": len(weeks),
        "first_week": weeks[0],
        "last_week": weeks[-1],
        "mid_year_week": mid,
        "ndcs_in_mid_year_week": listed,
        "rows": sum(1 for r in rows.values() if "nadac_same_year" in r),
        "rows_other_unit": other_unit,
        "stand_in": {"ndcs": n, "median_pct": pct1(median), "p90_pct": pct1(p90)},
    }


# ============================================================ FDA NDC Directory

FDA_ENCODING = "cp1252"  # product.txt is not valid UTF-8; Windows-1252 decodes every byte


def read_fda_table(z: zipfile.ZipFile, member: str) -> list[dict]:
    lines = z.read(member).decode(FDA_ENCODING).split("\r\n")
    header = lines[0].split("\t")
    out = []
    for line in lines[1:]:
        if line:
            cells = line.split("\t")
            if len(cells) != len(header):
                sys.exit(f"{member}: a line has {len(cells)} fields, header has {len(header)}")
            out.append(dict(zip(header, cells)))
    return out


def strength(p: dict) -> str | None:
    nums = [x.strip() for x in p["ACTIVE_NUMERATOR_STRENGTH"].split(";")]
    units = [x.strip() for x in p["ACTIVE_INGRED_UNIT"].split(";")]
    if not any(nums):
        return None
    if len(nums) != len(units):
        return blank_to_none(f"{p['ACTIVE_NUMERATOR_STRENGTH']} {p['ACTIVE_INGRED_UNIT']}")
    return "; ".join(f"{n} {u}".strip() for n, u in zip(nums, units))


def load_identities(path: Path) -> tuple[dict[str, dict], dict[str, dict], dict]:
    """NDC-11 -> identity, NDC-11 -> raw product (for matching), and summary counts."""
    with zipfile.ZipFile(path) as z:
        products = {p["PRODUCTID"]: p for p in read_fda_table(z, "product.txt")}
        packages = read_fda_table(z, "package.txt")
    found: dict[str, list[tuple[dict, dict]]] = defaultdict(list)
    bad = 0
    for pk in packages:
        n = ndc11_from_fda(pk["NDCPACKAGECODE"])
        if n is None:
            bad += 1
            continue
        found[n].append((pk, products.get(pk["PRODUCTID"])))
    ident, raw, ambiguous, pharm_ambiguous = {}, {}, set(), set()
    for n, hits in found.items():
        cands = {}
        for pk, pr in hits:
            if pr is None:
                continue
            name = " ".join(x for x in (pr["PROPRIETARYNAME"].strip(), pr["PROPRIETARYNAMESUFFIX"].strip()) if x)
            idn = {
                "source": "fda_ndc",
                "package_ndc": pk["NDCPACKAGECODE"].strip(),
                "proprietary_name": blank_to_none(name),
                "nonproprietary_name": blank_to_none(pr["NONPROPRIETARYNAME"]),
                "dosage_form": blank_to_none(pr["DOSAGEFORMNAME"]),
                "route": blank_to_none(pr["ROUTENAME"]),
                "strength": strength(pr),
                "labeler": blank_to_none(pr["LABELERNAME"]),
                "package_description": blank_to_none(pk["PACKAGEDESCRIPTION"]),
            }
            key = json.dumps(idn, sort_keys=True)
            # The classes of every product record behind this identity (one, except where FDA
            # lists the same package under two product records that describe it identically).
            classes = cands[key][2] if key in cands else set()
            classes.add(pharm_classes(pr))
            cands[key] = (idn, pr, classes)
        if len(cands) == 1:
            idn, pr, classes = next(iter(cands.values()))
            if len(classes) == 1:
                pc = next(iter(classes))
                if pc:
                    idn["pharm_classes"] = list(pc)  # left out, never [] or null, when FDA gives none
            else:
                pharm_ambiguous.add(n)
            ident[n], raw[n] = idn, pr
        elif len(cands) > 1:
            ambiguous.add(n)
    rx_forms: dict[tuple, set] = defaultdict(set)
    # The same table with the two corrections of the 2026-11 join review (JOIN_CHANGES
    # "rx_forms_by_substance"): a record whose nonproprietary name leaves out one of its own
    # active substances is not counted under that name, and a record in RELEASE_FORM_EXCEPTIONS
    # counts in the release family its own label states.
    rx_forms_checked: dict[tuple, set] = defaultdict(set)
    # Release families FDA lists under each prescription proprietary name (name tokens before the
    # strength), so a trade name whose every product is extended release can be told apart from
    # one FDA also lists as immediate release (Exelon capsules and the Exelon patch).
    rx_name_forms: dict[tuple, set] = defaultdict(set)
    for pr in products.values():
        if "PRESCRIPTION" in pr["PRODUCTTYPENAME"]:
            key = (ingredients(pr["NONPROPRIETARYNAME"]), pr["ROUTENAME"].strip())
            rx_forms[key].add(mr_class(pr["DOSAGEFORMNAME"]))
            if not names_fewer_substances(pr):
                rx_forms_checked[key].add(release_family(pr))
            pname = " ".join(x for x in (pr["PROPRIETARYNAME"].strip(), pr["PROPRIETARYNAMESUFFIX"].strip()) if x)
            if pname:
                rx_name_forms[trade_base(pname)].add(mr_class(pr["DOSAGEFORMNAME"]))
    # NDC-11 -> the earliest STARTMARKETINGDATE FDA's package file gives it (ISO), for the unit
    # count of the Part D join: a package FDA lists as first marketed after the Part D data year
    # cannot be in that year's average (pd-15: the spending is the year's aggregate; JOIN_CHANGES
    # "unit_count_in_data_year").
    starts: dict[str, str] = {}
    for pk in packages:
        n = ndc11_from_fda(pk["NDCPACKAGECODE"])
        s = pk["STARTMARKETINGDATE"].strip()
        if n is None or not re.match(r"^\d{8}$", s):
            continue
        s = f"{s[:4]}-{s[4:6]}-{s[6:]}"
        if n not in starts or s < starts[n]:
            starts[n] = s
    # FDA product records by product code (the first 9 digits of a 5-4-2 NDC-11). A NADAC NDC
    # that is not in package.txt (often an inner package, such as one pouch of a carton) can still
    # be a package of a listed product; its product record is used for matching only, never as
    # row.identity. Codes with more than one distinct product record are left out.
    by_code: dict[str, dict] = {}
    code_conflict: set = set()
    for pr in products.values():
        code = ndc9_from_fda(pr["PRODUCTNDC"])
        if code is None or code in code_conflict:
            continue
        known = by_code.get(code)
        if known is None:
            by_code[code] = pr
        elif product_facts(known) != product_facts(pr):
            del by_code[code]
            code_conflict.add(code)
    # NDC-11 -> FDA package codes, of the same product code, whose PACKAGEDESCRIPTION prints that
    # NDC in parentheses as an inner unit ('50 BLISTER PACK in 1 BOX (50268-662-15) / 1 TABLET in
    # 1 BLISTER PACK (50268-662-11)'). Shown in the provenance panel for a row whose * route came
    # from the product record; never used to match or to give a route.
    inner_of: dict[str, set] = defaultdict(set)
    for pk in packages:
        own, code = pk["NDCPACKAGECODE"].strip(), ndc9_from_fda(pk["PRODUCTNDC"])
        if code is None:
            continue
        for m in INNER_NDC_RE.findall(pk["PACKAGEDESCRIPTION"]):
            n = ndc11_from_fda(m)
            if n is not None and m != own and n[:9] == code:
                inner_of[n].add(own)
    return ident, raw, {"products": len(products), "packages": len(packages), "bad_ndc": bad,
                        "ambiguous": ambiguous, "pharm_ambiguous": pharm_ambiguous, "rx_forms": rx_forms,
                        "rx_forms_checked": rx_forms_checked, "rx_name_forms": rx_name_forms,
                        "by_product_code": by_code, "inner_of": inner_of, "starts": starts,
                        "product_records": list(products.values())}


# FDA product records whose DOSAGEFORMNAME leaves out the release form their own label states, read
# 2026-11-08 from FDA's label API (https://api.fda.gov/drug/label.json?search=openfda.product_ndc:"<code>").
# PRODUCTNDC -> (release family, what the label says). Used, with JOIN_CHANGES "rx_forms_by_substance",
# in the rx_forms table, which asks "does FDA list an immediate-release product of this generic by
# this route?", and as the product's own release family in that same check (PartD._unmarked_ok).
RELEASE_FORM_EXCEPTIONS = {
    "27241-256": ("DR", "Ajanta, ANDA217416: label 'Pantoprazole Sodium For Delayed-Release Oral Suspension'; FDA dosage form 'FOR SUSPENSION'"),
    "60687-767": ("DR", "American Health Packaging, ANDA217416: label 'Pantoprazole Sodium For Delayed-Release Oral Suspension'; FDA dosage form 'FOR SUSPENSION'"),
    "70756-018": ("DR", "Lifestar, ANDA215880: label 'Pantoprazole Sodium Delayed-release Tablets, USP'; FDA dosage form 'TABLET'"),
    "70756-019": ("DR", "Lifestar, ANDA215880: label 'Pantoprazole Sodium Delayed-release Tablets, USP'; FDA dosage form 'TABLET'"),
    "69097-531": ("DR", "Cipla, ANDA217458: label 'pantoprazole sodium for delayed-release oral suspension'; FDA dosage form 'SUSPENSION'"),
}


def release_family(pr: dict) -> str:
    """The release family of an FDA product record: its dosage form's, or the one its label states
    when it is in RELEASE_FORM_EXCEPTIONS."""
    return RELEASE_FORM_EXCEPTIONS.get(pr["PRODUCTNDC"].strip(), (mr_class(pr["DOSAGEFORMNAME"]),))[0]


def names_fewer_substances(pr: dict) -> bool:
    """Does FDA's nonproprietary name list fewer ingredients than the record's own SUBSTANCENAME?
    (64380-182 'Omeprazole/Sodium Bicarbonate' is listed with the nonproprietary name 'omeprazole'
    and the substances OMEPRAZOLE; SODIUM BICARBONATE: it is not an omeprazole-only product.)"""
    subs = [s for s in pr["SUBSTANCENAME"].split(";") if s.strip()]
    return len(subs) > len(ingredients(pr["NONPROPRIETARYNAME"]))


# PHARM_CLASSES lists a product's FDA Established Pharmacologic Classes and the other class
# types, each entry a name and its type in brackets, joined by ", ": "Factor Xa Inhibitor [EPC],
# Factor Xa Inhibitors [MoA]". A few names hold ", " themselves ("Anti-Inflammatory Agents,
# Non-Steroidal [CS]", "Vaccines, Live, Unattenuated [CS]"), so the list is split only at a ", "
# that follows an entry's closing bracket. FDA repeats an entry once per active ingredient that
# carries it (four "Central Nervous System Stimulant [EPC]" for mixed amphetamine salts); each
# entry is kept once, at its first place.
PHARM_CLASS_SPLIT_RE = re.compile(r"(?<=\]), ")
PHARM_CLASS_RE = re.compile(r"^\S(?:.*\S)? \[[^\[\]]+\]$")


def pharm_classes(pr: dict) -> tuple:
    """FDA's PHARM_CLASSES for a product record as a tuple of entries, in FDA's order; () when blank."""
    s = " ".join(pr["PHARM_CLASSES"].split())
    if not s:
        return ()
    out = []
    for c in PHARM_CLASS_SPLIT_RE.split(s):
        if not PHARM_CLASS_RE.match(c):
            sys.exit(f"product.txt {pr['PRODUCTID']}: PHARM_CLASSES entry {c!r} is not 'name [TYPE]'; refusing to guess the split.")
        if c not in out:
            out.append(c)
    return tuple(out)


# An NDC FDA prints in parentheses inside a package description (4-4-2, 5-3-2 or 5-4-1).
INNER_NDC_RE = re.compile(r"\(\s*(\d{4,5}-\d{3,4}-\d{1,2})\s*\)")


PRODUCT_FACT_FIELDS = ("PROPRIETARYNAME", "PROPRIETARYNAMESUFFIX", "NONPROPRIETARYNAME", "DOSAGEFORMNAME", "ROUTENAME",
                       "ACTIVE_NUMERATOR_STRENGTH", "ACTIVE_INGRED_UNIT", "PRODUCTTYPENAME", "MARKETINGCATEGORYNAME")


def trade_base(name: str) -> tuple:
    """Name tokens of an FDA proprietary name before the strength, without parenthesised text
    ('CombiPatch (estradiol/norethindrone acetate transdermal system)' -> (COMBIPATCH,))."""
    return name_split(re.sub(r"\([^)]*\)", " ", name))[0]


def product_facts(pr: dict) -> tuple:
    """The fields of an FDA product record the Part D join reads."""
    return tuple(" ".join(pr[f].split()).upper() for f in PRODUCT_FACT_FIELDS)


def ndc9_from_fda(code: str) -> str | None:
    """FDA product NDC (4-4, 5-3 or 5-4, hyphenated) -> the 9-digit labeler + product code of a 5-4-2 NDC-11."""
    parts = code.strip().split("-")
    if len(parts) != 2 or not all(p.isdigit() for p in parts):
        return None
    a, b = parts
    if (len(a), len(b)) not in ((4, 4), (5, 3), (5, 4)):
        return None
    return a.rjust(5, "0") + b.rjust(4, "0")


NUMBER_RE = re.compile(r"(?<![\d.])(\d+(?:,\d{3})*(?:\.\d+)?|\.\d+)")


def _numbers(s: str) -> set:
    out = set()
    for m in NUMBER_RE.findall(s or ""):
        try:
            out.add(Decimal(m.replace(",", "")).normalize())
        except InvalidOperation:
            pass
    return out


def product_code_fda(row: dict, by_code: dict, sibling_listed: bool = False) -> dict | None:
    """The FDA product record of a row's 9-digit product code, if it plainly describes the same drug.

    Used only for a row with no exact package match in the FDA NDC Directory, and only for the
    Part D join, so that every package of one FDA product faces the same checks (route, release
    form, salt, OTC monograph). As a guard against a product code that now belongs to a different
    product, the record is used only when either
      - NADAC lists another NDC of the same product code under the same description, and that NDC
        is in FDA's package file (sibling_listed), or
      - FDA's proprietary name is a trade name (not the substance) that begins the NADAC
        description word by word (KLOR-CON M for KLOR-CON M10 TABLET, Pregnyl), or
      - FDA's proprietary name or a substance of its nonproprietary name is a word of the
        description, and one of FDA's strength figures is a number printed in the description
        (read in mg, g or mcg, and a percentage as mg per mL).
    """
    pr = by_code.get(row["ndc"][:9])
    if pr is None or sibling_listed:
        return pr
    desc = [ABBREV.get(t, t) for t in _toks(row["name"])]
    pname = " ".join(x for x in (pr["PROPRIETARYNAME"].strip(), pr["PROPRIETARYNAMESUFFIX"].strip()) if x)
    pbase = trade_base(pname) if pname else ()
    base = name_split(row["name"])[0]
    subst = substance_words(ingredients(pr["NONPROPRIETARYNAME"]))
    trade = (bool(pbase) and len(pbase) <= len(base) and all(b.startswith(t) for t, b in zip(pbase, base))
             and not any(_close(pbase[0], w) for w in subst))
    if trade:
        return pr
    named = bool(pbase) and bool(base) and pbase[0] == base[0]
    named = named or any(_close(w, d) for w in subst for d in desc if len(w) >= 4)
    strengths = _numbers(pr["ACTIVE_NUMERATOR_STRENGTH"].replace(";", " "))
    printed = _numbers(row["name"])
    printed |= {(n * k).normalize() for n in printed for k in (Decimal(1000), Decimal("0.001"))}  # mg / g / mcg
    printed |= {(Decimal(m.replace(",", "")) * 10).normalize() for m in re.findall(r"(\d*\.?\d+)\s*%", row["name"])}  # % as mg/mL
    if not named or not (strengths & printed):
        return None
    return pr


# ============================================================ name normalisation (Part D join)

# Release / formulation markers. An NDC and a Part D name must carry the same set.
RELEASE = {"ER", "XR", "XL", "SR", "DR", "CR", "LA", "EC", "XT", "CD", "CC", "LAR", "24HR", "12HR", "24H", "12H", "ODT"}
ER_FAMILY = {"ER", "XR", "XL", "SR", "CR", "LA", "XT", "CD", "CC", "LAR", "24HR", "12HR", "24H", "12H"}
DR_FAMILY = {"DR", "EC"}
SAME_MARKER = {"24H": "24HR", "12H": "12HR"}
# Dosage-form words that may trail a product name before the strength.
TRAILING_FORMS = {"TABLET", "TABLETS", "TAB", "TABS", "TB", "CAPSULE", "CAPSULES", "CAP", "CAPS", "CP", "VIAL", "VL",
                  "SYRINGE", "SYR", "SUSP", "SUSPENSION", "SOLN", "SOLUTION", "SOL", "CREAM", "CRM", "OINTMENT", "OINT",
                  "GEL", "LOTION", "DROPS", "SPRAY", "INHALER", "PATCH", "PEN", "KIT", "POWDER", "PACKET", "CAPLET",
                  "OINTM", "OINTMNT"}
# Salt and ester abbreviations used in NADAC descriptions and Part D names.
ABBREV = {"HCL": "HYDROCHLORIDE", "HBR": "HYDROBROMIDE", "NA": "SODIUM", "SOD": "SODIUM", "K": "POTASSIUM",
          "POT": "POTASSIUM", "CALC": "CALCIUM", "CA": "CALCIUM", "MAG": "MAGNESIUM", "BROM": "BROMIDE",
          "FUM": "FUMARATE", "BENZ": "BENZOATE", "BESYL": "BESYLATE", "SULF": "SULFATE", "PHOS": "PHOSPHATE",
          "ACET": "ACETATE", "DIPROP": "DIPROPIONATE", "PROP": "PROPIONATE", "SUCC": "SUCCINATE", "TART": "TARTRATE",
          "BITART": "BITARTRATE", "MALEAT": "MALEATE", "MESYL": "MESYLATE", "CIT": "CITRATE", "HYCL": "HYCLATE",
          "DISOD": "DISODIUM", "MONOHYD": "MONOHYDRATE", "GLUC": "GLUCONATE", "DIHCL": "DIHYDROCHLORIDE",
          "SUCCNT": "SUCCINATE"}
# Counter-ions, hydrates and prodrug esters that only qualify the active substance. Two names
# are compared on them only where both state one for the same ingredient.
HYDRATES = {"ANHYDROUS", "HEMIHYDRATE", "MONOHYDRATE", "DIHYDRATE", "TRIHYDRATE"}
COUNTER_IONS = HYDRATES | {"BISULFATE", "MEDOXOMIL", "CILEXETIL", "PROPANEDIOL", "HYDROCHLORIDE", "DIHYDROCHLORIDE",
                           "HYDROBROMIDE", "BROMIDE", "SODIUM", "DISODIUM", "POTASSIUM", "CALCIUM", "MAGNESIUM",
                           "SULFATE", "PHOSPHATE", "BESYLATE", "MALEATE", "MESYLATE", "DIMESYLATE", "TARTRATE",
                           "BITARTRATE", "SUCCINATE", "FUMARATE", "CITRATE", "HYCLATE", "TROMETHAMINE", "BENZOATE",
                           "OXALATE"}
# Words in FDA nonproprietary names that describe the form or schedule, not the substance.
FORM_WORDS = {"EXTENDED", "RELEASE", "DELAYED", "ENTERIC", "COATED", "ORAL", "TOPICAL", "TRANSDERMAL", "SYSTEM",
              "INHALATION", "INJECTION", "INJECTABLE", "OPHTHALMIC", "SOLUTION", "SUSPENSION", "TABLETS", "TABLET",
              "CAPSULES", "CAPSULE", "USP", "FOR", "FILM", "ORALLY", "DISINTEGRATING", "CHEWABLE", "MG", "MCG", "ML",
              "GM", "UNIT", "UNITS", "CII", "CIII", "CIV", "CV", "MICRONIZED"}


def is_ion(w: str) -> bool:
    """A counter-ion word, or a 3+ letter abbreviation of one ('BES' for besylate, 'MED' for medoxomil)."""
    return w in COUNTER_IONS or (len(w) >= 3 and any(i.startswith(w) for i in COUNTER_IONS))


def _toks(s: str) -> list[str]:
    s = s.upper().replace("*", " ").replace("&", " AND ").replace("DI-HCL", "DIHCL")
    # NADAC also writes orally disintegrating tablets as "DIS TAB" / "DIS TABLET" (CLONAZEPAM 1 MG DIS TABLET).
    s = re.sub(r"\bDIS\s+TAB(?:LET)?S?\b", " ODT ", s)
    return re.sub(r"[(),.;:'\"\[\]]", " ", s).split()


def name_split(s: str) -> tuple[tuple, frozenset]:
    """(name tokens before the strength, release markers anywhere in the name)."""
    base, rel, stopped = [], set(), False
    for t in _toks(s):
        if t in RELEASE:
            rel.add(SAME_MARKER.get(t, t))
            continue
        if stopped:
            continue
        if re.match(r"^\d", t) or t.startswith("-"):
            stopped = True
            continue
        base.append(ABBREV.get(t, t))
    while base and base[-1] in TRAILING_FORMS:
        base.pop()
    return tuple(base), frozenset(rel)


def ingredients(s: str, drop_qualifiers: bool = False) -> frozenset:
    """Set of ingredient word-tuples: 'Amlodipine Bes/Olmesartan Med' -> {(AMLODIPINE, BES), (OLMESARTAN, MED)}.

    drop_qualifiers removes parenthesised text ('Phytonadione (Vit K1)'); used only to check
    that an already-matched name agrees, never to find a match.
    """
    s = (s or "").upper().replace("*", " ").replace("DI-HCL", "DIHCL")
    if drop_qualifiers:
        s = re.sub(r"\([^)]*\)", " ", s)
    out = set()
    for part in re.split(r"\s+AND\s+|/|,|;|&|-", s):
        tt = [ABBREV.get(t, t) for t in _toks(part)]
        tt = [t for t in tt if t not in RELEASE and t not in FORM_WORDS and not re.match(r"^\d", t)]
        if tt:
            out.add(tuple(tt))
    return frozenset(out)


def core(i: tuple) -> tuple:
    """The substance words of one ingredient ('POTASSIUM CITRATE' is all ions: kept whole)."""
    c = tuple(w for w in i if not is_ion(w))
    return c or i


def strip_ions(ing: frozenset) -> frozenset:
    return frozenset(core(i) for i in ing)


def _is_hydrate(w: str) -> bool:
    return w in HYDRATES or (len(w) >= 4 and any(h.startswith(w) for h in HYDRATES))


def ions_of(i: tuple) -> set:
    """The salt words of one ingredient. A hydrate only qualifies another salt (paroxetine HCl
    hemihydrate is paroxetine HCl), but when it is the only qualifier it names the form
    (doxycycline monohydrate is not doxycycline hyclate; timolol hemihydrate is not timolol maleate)."""
    if core(i) == i:
        return set()
    ions = {w for w in i if is_ion(w)}
    return {w for w in ions if not _is_hydrate(w)} or ions


def salt_words(ing: frozenset) -> set:
    return {w for i in ing for w in ions_of(i)}


def same_salts(a: set, b: set) -> bool:
    return (not a and not b) or (bool(a) and bool(b) and _words_close(a, b))


def _name_words(s: str) -> set:
    return {ABBREV.get(w, w) for w in re.split(r"[\s\-/]+", re.sub(r"[(),.;:'\"\[\]*]", " ", s.upper())) if w}


def ions_agree(a: frozenset, b: frozenset) -> bool:
    da = {core(i): ions_of(i) for i in a}
    db = {core(i): ions_of(i) for i in b}
    return all(not da[k] or not db.get(k) or da[k] == db[k] for k in da)


def substance_words(ing: frozenset) -> set:
    return {w for i in ing for w in core(i)}


def _close(a: str, b: str) -> bool:
    # Part D truncates names to 30 characters ("Tetracyc"): allow a prefix of 3+ letters.
    return a == b or (min(len(a), len(b)) >= 3 and (a.startswith(b) or b.startswith(a)))


def _abbrev_of(w: str, x: str) -> bool:
    """Is NADAC word w the word x, a 3+ letter prefix of it, or an abbreviation of it that keeps
    its first three letters and drops letters in between ('GASTRC' for GASTRIC)?"""
    if _close(w, x):
        return True
    if len(w) < 4 or len(w) >= len(x) or not w.isalpha() or w[:3] != x[:3]:
        return False
    it = iter(x)
    return all(c in it for c in w)


def _words_close(wa: set, wb: set) -> bool:
    return bool(wa) and bool(wb) and all(any(_close(x, y) for y in wb) for x in wa) and all(any(_close(y, x) for x in wa) for y in wb)


def _ions_close(x: set, y: set) -> bool:
    return not x or not y or _words_close(x, y)


def same_substance(a: frozenset, b: frozenset) -> bool:
    """Same active substances (prefix-tolerant); where an ingredient states a salt on both sides, the same salt."""
    if not _words_close(substance_words(a), substance_words(b)):
        return False
    for i in a:
        for j in b:
            if _words_close(set(core(i)), set(core(j))) and not _ions_close(ions_of(i), ions_of(j)):
                return False
    return True


def mr_class(form: str | None) -> str:
    f = (form or "").upper()
    if "EXTENDED RELEASE" in f:
        return "ER"
    if "DELAYED RELEASE" in f:
        return "DR"
    return ""


def family(rel: frozenset) -> str:
    if rel & ER_FAMILY:
        return "ER"
    if rel & DR_FAMILY:
        return "DR"
    return ""


# ============================================================ Part D

def read_part_d_csv(src: dict) -> list[dict]:
    """Every row of the Part D by-drug CSV (the 'Overall' rows and the per-maker rows), in file order."""
    text = src["path"].read_bytes().decode("utf-8-sig")
    rows = list(csv.DictReader(io.StringIO(text, newline="")))
    y = int(src["data_year"])
    need = ["Brnd_Name", "Gnrc_Name", "Mftr_Name", f"Avg_Spnd_Per_Dsg_Unt_Wghtd_{y}", f"Tot_Clms_{y}", f"Outlier_Flag_{y}",
            f"Tot_Spndng_{y}"]
    if not rows or any(c not in rows[0] for c in need):
        sys.exit(f"{src['file']}: missing Part D columns {need}")
    return rows


# Changes to the Part D join from the 2026-11 review (docs/DATA_SOURCES.md, "Part D join changes").
# Every build applies all of them, and also runs the join with each one alone on the earlier rules,
# printing the rows each one gains and loses (counts.part_d_join_changes).
JOIN_CHANGES = {
    # Ozempic and Wegovy: 2026 tablets made their 2024 names look mixed-unit (od-05: the file's
    # latest year is 2024).
    "unit_count_in_data_year": "the unit count of a Part D name leaves out a unit that only NDCs FDA lists from after the data year are priced in",
    # Omeprazole DR: one omeprazole + bicarbonate record listed as 'omeprazole'; pantoprazole: five records
    # whose dosage form leaves out the delayed release their label states.
    "rx_forms_by_substance": "FDA's immediate-release check ignores a record whose nonproprietary name leaves out one of its substances, and reads the release form of the records in RELEASE_FORM_EXCEPTIONS from their label",
    # Meloxicam, Timolol, Desvenlafaxine ER: a same-named '/PF', premix or micronized row made the name ambiguous.
    "exact_generic_name": "when several Part D rows carry the product's name, the one whose generic name is exactly FDA's nonproprietary name is used",
    # OxyContin, Rinvoq, Concerta, Nexium, Zenpep: CMS names one trade-name row without NADAC's release
    # marker (Creon too, whose generic name then disagrees: FDA 'Pancrelipase', CMS 'Lipase/Protease/Amylase').
    "trade_name_release_marker": "a brand NDC whose NADAC name carries a release marker joins CMS's one unmarked trade-name row of that name when FDA's dosage form confirms the release family and FDA's proprietary name is that name, unless FDA lists the NDC only from after the data year",
    # Biktarvy, Genvoya, Odefsey, Stribild: CMS truncates the generic name ('Bictegrav'; as written
    # in the CSV, which facts-plus has no fact for).
    "trade_name_substance_prefix": "a trade-name row's generic name may abbreviate FDA's substance words (a 3+ letter prefix)",
    # Humira, Dupixent, Skyrizi, Novolog Mix: presentations collapse to one base name.
    "presentation_words": "when several trade-name rows share the product's base name, the one whose every word is in the NADAC description (most words wins) is used, unless the NADAC prices joined to it differ by PRESENTATION_PRICE_GAP or more",
    # Betadine spray: an OTC NDC with no FDA record skipped the OTC monograph check.
    "otc_needs_fda_record": "an OTC NDC with no FDA record (package or product code) never joins",
    # AMOX-CLAV, triamterene-HCTZ, telmisartan-HCTZ (decision 91): CMS cuts Brnd_Name and Gnrc_Name
    # at CUT_NAME_LEN characters, one more with its *, so 'Amoxicillin-Clavulanate Potass' is no name
    # FDA or NADAC writes, and decision 75's line said no row was found under the name.
    "cut_name": "a product no Part D row carries by name joins the one row whose Brnd_Name or Gnrc_Name CMS cut at 30 characters (31 with its *) when that name, word for word, is FDA's or NADAC's name for the product with only its last word shortened, with the same release markers and the same checks as a join by name",
}
ALL_JOIN_CHANGES = frozenset(JOIN_CHANGES)
# FDA (nonproprietary name, dosage form) pairs the "exact_generic_name" pick never applies to, because
# FDA's nonproprietary name leaves out what tells CMS's rows apart. Reviewed 2026-11-08.
EXACT_GENERIC_EXCEPTIONS = {
    # FDA lists meloxicam capsules (5 and 10 mg) only from Lupin (ANDA209487) and ANI (ANDA211398),
    # nonproprietary name "Meloxicam". CMS's 2024 maker rows put those two makers under 'Meloxicam,
    # Submicronized' (Lupin Pharmaceu 16,614 claims, Novitium/Ani Ph 5,100) and neither among the 15
    # makers of plain 'Meloxicam' (tablets, $0.0843 per unit). The pick would read 0.01x.
    ("MELOXICAM", "CAPSULE"): "submicronized meloxicam capsules: CMS's 'Meloxicam, Submicronized' row, not 'Meloxicam'",
    # Fentanyl citrate vials (Hospira "INJECTION, SOLUTION"; Hikma, Civica, Phlow "INJECTION"). CMS's
    # 'Fentanyl Citrate|Fentanyl Citrate' has one maker, Teva USA (510 claims, 121.75 units a claim,
    # $13.755870612 per unit); the vials' makers are under 'Fentanyl Citrate*|Fentanyl Citrate/PF'
    # (Hospira/Pfizer* 11,288 claims, West-Ward/Hikma 4,222; 2.13 units a claim, $1.6108356862).
    # FDA's name does not say preservative-free. The pick would read 7.82x NADAC's $1.75935 per mL.
    ("FENTANYL CITRATE", "INJECTION, SOLUTION"): "fentanyl citrate vials: CMS's 'Fentanyl Citrate/PF' makers, not Teva's 'Fentanyl Citrate'",
    ("FENTANYL CITRATE", "INJECTION"): "fentanyl citrate vials: CMS's 'Fentanyl Citrate/PF' makers, not Teva's 'Fentanyl Citrate'",
    # Zoledronic acid 5 mg/100 mL bottles (Dr. Reddy's, Fresenius, Mylan, Meitheal). CMS's plain
    # 'Zoledronic Acid' is the 4 mg/5 mL concentrate (5.07 units a claim, $21.578787773 per unit); all
    # four makers are under 'Zoledronic Acid/Mannitol-Water' (99.83 units a claim, $1.5434558978).
    # FDA names both "Zoledronic Acid". The pick would read 46.3x NADAC's $0.46565 per mL.
    ("ZOLEDRONIC ACID", "INJECTION, SOLUTION"): "zoledronic acid 100 mL bottles: CMS's 'Zoledronic Acid/Mannitol-Water' row, not the concentrate's",
    # Solu-Cortef vials (Pharmacia & Upjohn). CMS has 'Hydrocortisone Sod Succinate' (1,790 claims) and
    # 'Hydrocortisone Sodium Succ/PF' (13,384), and FDA's name does not say preservative-free. Both rows
    # count mL (10,275.5 and 100,019.85 units), while NADAC prices the vial: the pick, $12.01811396,
    # would read 0.23x-0.49x of NADAC's $24.68317-$51.43208 per vial.
    ("HYDROCORTISONE SODIUM SUCCINATE", "INJECTION, POWDER, FOR SOLUTION"): "Solu-Cortef: FDA's name does not say which of CMS's plain and '/PF' rows, and CMS counts mL where NADAC prices the vial",
}
# The length CMS cuts Brnd_Name and Gnrc_Name to (decision 75; a Brnd_Name with CMS's * is one longer).
# As written in the CSV: 84 Overall rows' Brnd_Name and 510 Gnrc_Name are exactly this long, the
# longest; no fact id, the data dictionary does not say it.
CUT_NAME_LEN = 30


def cut_names(r: dict) -> list[tuple[str, str]]:
    """The names of a Part D row that are as long as CMS writes a name, so may be cut short: its
    Brnd_Name at CUT_NAME_LEN characters (CUT_NAME_LEN + 1 ending in CMS's *), its Gnrc_Name at
    CUT_NAME_LEN."""
    b, g = r["Brnd_Name"], r["Gnrc_Name"]
    out = [("brand", b)] if len(b) == CUT_NAME_LEN or (len(b) == CUT_NAME_LEN + 1 and b.endswith("*")) else []
    return out + ([("generic", g)] if len(g) == CUT_NAME_LEN else [])


def _cut_words(s: str) -> list[str]:
    """A name's words for the cut-name test: letters and digits, upper case, every other character
    a break, and FDA's 'and' between substances left out (CMS writes '-' or '/')."""
    return [w for w in re.split(r"[^A-Z0-9]+", (s or "").upper()) if w and w != "AND"]


def cut_prefix(cut: str, full: str) -> bool:
    """Is `cut` (a name CMS may have cut) `full` with only its last word shortened? Word for word:
    the same number of words, each the same but the last, which `full`'s last word starts with
    ('Amoxicillin-Clavulanate Potass', 'Amoxicillin and Clavulanate Potassium'). A cut that leaves
    out a whole word, a substance, is not ('Drospirenone-Ethinyl Estradiol' is not FDA's
    'Drospirenone/Ethinyl Estradiol/Levomefolate Calcium')."""
    c, f = _cut_words(cut), _cut_words(full)
    return bool(c) and len(c) == len(f) and c[:-1] == f[:-1] and f[-1].startswith(c[-1])


def nadac_words(name: str) -> str:
    """NADAC's own words for the product before the strength, without release markers and trailing
    dosage-form words, and with no abbreviation expanded: the name the cut-name test reads."""
    out = []
    for t in _toks(name):
        if t in RELEASE:
            continue
        if re.match(r"^\d", t) or t.startswith("-"):
            break
        out.append(t)
    while out and out[-1] in TRAILING_FORMS:
        out.pop()
    return " ".join(out)


# A Part D name reached through "presentation_words" keeps those rows only while the NADAC per-unit
# prices of every NDC joined to it are within this factor (HUMULIN R 500 UNIT/ML KWIKPEN would join
# Humulin R at 0.04x; a Humira 80 mg starter pen would join Humira Pen at 0.5x).
PRESENTATION_PRICE_GAP = Decimal("1.5")


class PartD:
    """Index of the 'Overall' rows (all manufacturers) of the Part D file for one data year."""

    def __init__(self, src: dict, rx_forms: dict, rx_name_forms: dict | None = None, rows: list[dict] | None = None,
                 changes: frozenset = ALL_JOIN_CHANGES, late: dict | None = None):
        self.src = src
        # NDC-11 -> FDA start-marketing date, for the NDCs FDA lists only from after the data year.
        self.late = late or {}
        self.year = int(src["data_year"])
        self.rx_forms = rx_forms
        self.rx_name_forms = rx_name_forms or {}
        self.changes = frozenset(changes)
        rows = rows if rows is not None else read_part_d_csv(src)
        self.entries = []
        # (Brnd_Name, Gnrc_Name) -> the name's per-maker rows, in file order.
        self.makers: dict[tuple, list] = defaultdict(list)
        for r in rows:
            if r["Mftr_Name"] != "Overall":
                self.makers[(r["Brnd_Name"], r["Gnrc_Name"])].append(r)
                continue
            base, rel = name_split(r["Brnd_Name"])
            g = ingredients(r["Gnrc_Name"])
            words = [x for x in re.split(r"[\s\-/]+", r["Brnd_Name"].upper().replace("*", "")) if re.match(r"^[A-Z]{3,}", x)]
            # "Generic-labeled": CMS's brand name is the generic name itself (Atorvastatin Calcium),
            # as opposed to a trade name (Lipitor).
            generic_labeled = bool(words) and words[0] in {w for i in g for w in i}
            # "Plain": the brand name says nothing beyond the generic name and its salt
            # (Buprenorphine, Buprenorphine HCl*), unlike Glucagon Emergency Kit or Doxycycline Ir-Dr.
            gw = _name_words(r["Gnrc_Name"])
            plain = generic_labeled and all(any(_close(w, x) for x in gw) for w in _name_words(" ".join(base)))
            self.entries.append({"row": r, "base": base, "rel": rel, "g": g, "gs": strip_ions(g), "generic": generic_labeled,
                                 "plain": plain, "salts": salt_words(g), "cut": cut_names(r)})
        # The Overall rows with a name CMS may have cut (JOIN_CHANGES "cut_name").
        self.cut_rows = [e for e in self.entries if e["cut"]]
        self.by_base = defaultdict(list)
        self.by_g = defaultdict(list)
        self.by_gs = defaultdict(list)
        for e in self.entries:
            self.by_base[e["base"]].append(e)
            if e["generic"]:
                self.by_g[e["g"]].append(e)
                self.by_gs[e["gs"]].append(e)

    def _unmarked_ok(self, e: dict, R: frozenset, fda: dict | None, ing: frozenset) -> bool:
        """May a modified-release generic NDC take a Part D generic row that has no release marker?

        Only when that row cannot be an immediate-release figure: no Part D row of the same
        generic carries a release marker, FDA's dosage form for this NDC confirms the release
        family, and FDA lists no immediate-release prescription product of this generic by the
        same route. (Omeprazole: every product is delayed release, and CMS names it plainly.)
        """
        if e["rel"] or family(R) not in ("ER", "DR") or (R - ER_FAMILY - DR_FAMILY):
            return False
        if any(q["rel"] for q in self.by_gs.get(e["gs"], [])):
            return False
        if not fda:
            return False
        own = release_family(fda) if "rx_forms_by_substance" in self.changes else mr_class(fda["DOSAGEFORMNAME"])
        if own != family(R):
            return False
        forms = self.rx_forms.get((ingredients(fda["NONPROPRIETARYNAME"]), fda["ROUTENAME"].strip()))
        return bool(forms) and "" not in forms

    def _salt_routes(self, q: dict) -> set:
        """Routes FDA lists for products whose nonproprietary name is q's generic name with q's salt."""
        if not q["salts"]:
            return set()
        if "routes" not in q:
            out = set()
            for (ing, route) in self.rx_forms:
                if strip_ions(ing) == q["gs"] and same_salts(salt_words(ing), q["salts"]):
                    out |= {x.strip() for x in route.split(";") if x.strip()}
            q["routes"] = out
        return q["routes"]

    def _salt_resolve(self, e: dict, product_salts: set, routes: set) -> dict | None:
        """e, or the one row of its salt family the product's stated salt points to, or None.

        Part D can carry one substance under several generic names that differ only by salt
        (Buprenorphine = the patches, Buprenorphine HCl* = the sublingual tablets; Methylphenidate
        = the patch, Methylphenidate HCl = the tablets). A product joins one of them only when the
        NADAC description or FDA's nonproprietary name states the salt and exactly one row has it,
        or when every other salt form is one FDA lists only for other routes (Phenobarbital Sodium
        is injected; a phenobarbital tablet cannot be it).
        """
        if not e["generic"]:
            return e
        fam = [q for q in self.by_gs.get(e["gs"], []) if q is not e and q["rel"] == e["rel"]
               and not same_salts(q["salts"], e["salts"]) and (q["base"] == e["base"] or (q["plain"] and e["plain"]))]
        if routes:
            fam = [q for q in fam if not (self._salt_routes(q) and not (self._salt_routes(q) & routes))]
        if not fam:
            return e
        fits = [q for q in [e] + fam if same_salts(q["salts"], product_salts)]
        return fits[0] if len(fits) == 1 and product_salts else None

    def _presentation(self, e: dict, words: set) -> dict | None:
        """e, or the Part D row that names this product's presentation, or None if unclear.

        Part D lists some presentations under their own names (Novolog vs Novolog Flexpen;
        Tresiba vs Tresiba Flextouch U-200; Taltz Syringe vs Taltz Autoinjector). NADAC often
        writes the presentation after the strength (NOVOLOG 100 UNIT/ML FLEXPEN), so the name
        before the strength alone would pick the vial's row. Among e and the Part D names that
        extend e's name, the one with the most words, all of them in the NADAC description,
        wins. If a longer name shares a presentation word with the description but none fits
        whole, the match is dropped.
        """
        n = len(e["base"])
        ext = [q for q in self.entries if q is not e and q["rel"] == e["rel"] and len(q["base"]) > n and q["base"][:n] == e["base"]]
        if not ext:
            return e

        def toks(q):
            return [ABBREV.get(t, t) for t in _toks(q["row"]["Brnd_Name"])]

        def inside(q):
            return all(any(_close(t, w) for w in words) for t in toks(q))

        fits = [q for q in [e] + ext if inside(q)]
        if not fits:
            return e
        most = max(len(toks(q)) for q in fits)
        best = [q for q in fits if len(toks(q)) == most]
        if len(best) != 1:
            return None
        pick = best[0]
        # A longer name sharing a presentation word (not a concentration) with the description
        # but not fitting whole means the description is a presentation we cannot place.
        for q in ext:
            if q is pick or inside(q) or len(toks(q)) <= len(toks(pick)):
                continue
            extra = {t for t in q["base"][n:] if not t.startswith("U-")} - set(toks(pick))
            if extra & words:
                return None
        return pick

    def _family(self, e: dict) -> list:
        """The Part D rows named by the generic name that share e's Gnrc_Name and release markers
        (Metformin HCl ER, Metformin ER Gastric, Metformin ER Osmotic)."""
        if not e["generic"]:
            return [e]
        return [q for q in self.by_gs.get(e["gs"], []) if q["generic"] and q["rel"] == e["rel"]
                and q["row"]["Gnrc_Name"] == e["row"]["Gnrc_Name"]]

    @staticmethod
    def _extra_words(q: dict) -> set:
        """Words of a generic-named Part D row's brand name beyond its generic name and release
        markers: the presentation it names ('Metformin ER Gastric' -> {GASTRIC})."""
        gw = _name_words(q["row"]["Gnrc_Name"])
        out = set()
        for t in _toks(q["row"]["Brnd_Name"]):
            for p in ([t] if re.match(r"^U-\d+$", t) else t.split("-")):
                p = ABBREV.get(p, p)
                if p and p not in RELEASE and not re.match(r"^\d", p) and not any(_close(p, g) for g in gw):
                    out.add(p)
        return out

    def _family_presentation(self, e: dict, row_name: str) -> dict | None:
        """e, or the row of its generic-name family that names this product's presentation, or None.

        e is a plain generic-name row (Metformin HCl ER: no words beyond the generic name).
        Part D can list presentations of one generic name as separate generic-named rows (Metformin
        HCl ER, Metformin ER Gastric and Metformin ER Osmotic all have the generic name Metformin
        HCl). The row whose extra words all appear in the NADAC description wins, the one with the
        most such words if several do; NADAC abbreviates (GASTR-TB, GASTRC-TB, OSM-TAB), so a
        description word matches a Part D word it is a 3+ letter prefix of, or an abbreviation of
        (same first three letters, its letters in order). If no row fits whole but one shares such
        a word with the description, the presentation is unclear and there is no match.
        """
        fam = self._family(e)
        if len(fam) < 2 or self._extra_words(e):
            # Only a plain generic-name row (no presentation words of its own) is upgraded; a row
            # matched by a name that already names a presentation stays as matched.
            return e
        words = set()
        for t in _toks(row_name):
            for p in [t] + t.split("-"):
                if p:
                    words.add(ABBREV.get(p, p))
        words |= {f"U-{m}" for m in re.findall(r"\b(\d+) UNITS?/ML\b", row_name.upper())}

        def seen(x):
            return any(_abbrev_of(w, x) for w in words)

        extras = {id(q): self._extra_words(q) for q in fam}
        fits = [q for q in fam if extras[id(q)] and all(seen(x) for x in extras[id(q)])]
        if fits:
            most = max(len(extras[id(q)]) for q in fits)
            best = [q for q in fits if len(extras[id(q)]) == most]
            return best[0] if len(best) == 1 else None
        for q in fam:
            if q is not e and any(seen(x) for x in extras[id(q)] if not x.startswith("U-")):
                return None
        return e

    def _brand_release_ok(self, row: dict, fda: dict, base: tuple, R: frozenset) -> bool:
        """May an NDC whose FDA dosage form says extended or delayed release take a Part D trade
        name that carries no release marker?

        Only when the trade name cannot stand for an immediate-release product: the NADAC
        description and FDA's proprietary name carry no release marker and are the same name,
        CMS lists exactly one row under that name (a trade name, not the generic name), and every
        prescription product FDA lists under that proprietary name is in the same release family
        (the Vivelle-Dot patch is 'PATCH, EXTENDED RELEASE' and Part D names it plainly).
        """
        if row["otc"] or R or not base:
            return False
        fda_name = " ".join(x for x in (fda["PROPRIETARYNAME"], fda["PROPRIETARYNAMESUFFIX"]) if x.strip())
        if not fda_name or name_split(fda_name)[1] or trade_base(fda_name) != base:
            return False
        rows = self.by_base.get(base, [])
        if len(rows) != 1 or rows[0]["generic"] or rows[0]["rel"]:
            return False
        return self.rx_name_forms.get(base) == {mr_class(fda["DOSAGEFORMNAME"])}

    def _other_form(self, names: list, ings: tuple, R: frozenset) -> dict | None:
        """For a product no Part D row matched by name and release form: the Part D row with the most
        claims that carries its name (NADAC or FDA proprietary base) or its generic name and salt in
        another release form, or None when Part D has no row of that name in any form."""
        seen = {}
        for k in names:
            for e in self.by_base.get(k, []) if k else []:
                if e["rel"] != R:
                    seen[id(e)] = e
        for s in ings:
            if s:
                for e in self.by_gs.get(strip_ions(s), []):
                    if e["rel"] != R and ions_agree(s, e["g"]):
                        seen[id(e)] = e
        if not seen:
            return None
        y = self.year
        return max(seen.values(), key=lambda e: (positive(e["row"][f"Tot_Clms_{y}"]) or 0, part_d_key(e)))

    def _by_words(self, by_name: dict, words: set) -> dict | None:
        """Among several trade-name rows that share the product's base name (Humira, Humira Pen), the
        one whose every brand-name word is in the NADAC description; the one with the most words when
        several fit. None when none fits or the best fit is tied."""
        if any(e["generic"] for e in by_name.values()):
            return None

        def toks(q):
            return [ABBREV.get(t, t) for t in _toks(q["row"]["Brnd_Name"])]

        fits = [q for q in by_name.values() if all(any(_close(t, w) for w in words) for t in toks(q))]
        if not fits:
            return None
        most = max(len(toks(q)) for q in fits)
        best = [q for q in fits if len(toks(q)) == most]
        return best[0] if len(best) == 1 else None

    def _cut_name(self, names: list, R: frozenset, generic: bool) -> tuple[dict | None, str]:
        """For a product no Part D row carries by name (JOIN_CHANGES "cut_name"): the one Overall row
        with the product's release markers whose name CMS may have cut (cut_names) is one of `names`
        cut short (cut_prefix), with no code; (None, "") when there is none; (None,
        "ambiguous_cut_name") when there are several.

        For a generic product (`generic`), `names` are FDA's nonproprietary name and NADAC's, and a
        row qualifies when its Brnd_Name is one of them cut short (CMS's brand name is then the
        generic name itself, whatever the generic-labeled test made of it: 'Butalbital-
        Acetaminophen-Caffe' over 'Butalb/Acetaminophen/Caffeine'), or when it is generic-labeled and
        its Gnrc_Name is ('Clotrimazole-Betamethasone' over 'Clotrimazole/Betamethasone Dip'). A trade
        name whose Gnrc_Name is cut (Atacand HCT) never does. For a brand, `names` are NADAC's name
        and FDA's proprietary name, and only a trade-name row's Brnd_Name counts."""
        hits = {}
        for e in self.cut_rows:
            if e["rel"] != R:
                continue
            for kind, cut in e["cut"]:
                if generic and kind == "generic" and not e["generic"]:
                    continue
                if not generic and (kind != "brand" or e["generic"]):
                    continue
                if any(n and cut_prefix(cut, n) for n in names):
                    hits[id(e)] = e
        if len(hits) > 1:
            return None, "ambiguous_cut_name"
        return (next(iter(hits.values())) if hits else None), ""

    def match(self, row: dict, fda: dict | None) -> tuple[dict | None, str, str, str, dict | None]:
        """(Part D entry or None, basis, join path, reason code when unmatched, and when unmatched the
        Part D entry the reason is about, or None)."""
        C = self.changes
        base, R = name_split(row["name"])
        if "otc_needs_fda_record" in C and row["otc"] and fda is None:
            # With no FDA record the OTC monograph check below cannot run (BETADINE 5% SPRAY, OTC,
            # joined a prescription Betadine row at 8.8x), and Part D leaves OTC drugs out (pd-05).
            return None, "", "", "otc_no_fda_record", None
        fda_mr = mr_class(fda["DOSAGEFORMNAME"]) if fda else ""
        brand_release = False
        if fda_mr and fda_mr != family(R):
            if not self._brand_release_ok(row, fda, base, R):
                return None, "", "", "release_form_conflict", None
            brand_release = True
        if row["otc"] and fda and fda["MARKETINGCATEGORYNAME"].upper().startswith("OTC MONOGRAPH"):
            # Sold under an OTC monograph: OTC only, and Part D excludes OTC drugs, so any Part D
            # row of the same name is a different (prescription) product.
            return None, "", "", "otc_monograph", None
        ing = ingredients(fda["NONPROPRIETARYNAME"]) if fda and fda["NONPROPRIETARYNAME"].strip() else frozenset()
        name_ing = ingredients(" ".join(base)) if base else frozenset()
        product_salts = salt_words(name_ing) | salt_words(ing)
        routes = {x.strip() for x in fda["ROUTENAME"].split(";") if x.strip()} if fda else set()
        fda_name = " ".join(x for x in (fda["PROPRIETARYNAME"], fda["PROPRIETARYNAMESUFFIX"]) if x.strip()) if fda else ""
        names = [base]
        words = {ABBREV.get(t, t) for t in _toks(row["name"])}
        words |= {f"U-{m}" for m in re.findall(r"\b(\d+) UNITS?/ML\b", row["name"].upper())}
        if fda_name:
            fbase, frel = name_split(fda_name)
            if frel and frel != R:
                return None, "", "", "release_form_conflict", None
            if not row["otc"]:
                names.append(fbase)

        def substance_ok(e: dict) -> bool:
            if e["generic"]:
                ref = ingredients(fda["NONPROPRIETARYNAME"], True) if ing else ingredients(" ".join(base), True)
                return same_substance(ref, ingredients(e["row"]["Gnrc_Name"], True))
            if not ing or substance_words(e["g"]) & substance_words(ing):
                return True
            # CMS cuts generic names to 30 characters ('Bictegrav/Emtricit/Tenofov Ala', 'Amoxicillin-
            # Clavulanate Potass': as written in the CSV, no fact id): every substance word on each
            # side must then be a 3+ letter prefix of one on the other.
            return "trade_name_substance_prefix" in C and _words_close(substance_words(e["g"]), substance_words(ing))

        # 1. Exact product name (NADAC description, FDA proprietary name) with the same release markers.
        by_name = {}
        for k in names:
            for e in self.by_base.get(k, []) if k else []:
                if e["rel"] == R:
                    by_name[id(e)] = e
        path = "name"
        if (not by_name and "trade_name_release_marker" in C and R and fda and not row["otc"] and row["rate_class"] != "G"
                and fda_mr and fda_mr == family(R) and fda_name and trade_base(fda_name) == base):
            # NADAC's name carries a release marker CMS's one row of that trade name does not
            # (MYRBETRIQ ER 25 MG TABLET, Part D 'Myrbetriq'; OXYCONTIN ER, Part D 'Oxycontin'). FDA's
            # dosage form confirms the family and FDA's proprietary name is the base.
            only = self.by_base.get(base, [])
            if len(only) == 1 and not only[0]["generic"] and not only[0]["rel"]:
                if row["ndc"] in self.late:
                    # A marked presentation FDA lists only from after the data year (OTEZLA XR, 2025)
                    # cannot be in the unmarked 2024 row, which is then the other product.
                    return None, "", "", "not_in_data_year", only[0]
                by_name, path = {id(only[0]): only[0]}, "release_marker"
        if brand_release:
            # The release-form exception holds only for the one trade-name row it was granted for.
            only = self.by_base.get(base, [])
            if len(by_name) != 1 or next(iter(by_name.values())) is not only[0]:
                return None, "", "", "release_form_conflict", None
        if not by_name and "cut_name" in C and row["rate_class"] != "G" and not row["otc"]:
            # A trade name CMS cut at CUT_NAME_LEN characters (decision 91): it then faces every
            # check a row found by name faces, below.
            cut, code = self._cut_name([nadac_words(row["name"]), fda_name], R, False)
            if code:
                return None, "", "", code, None
            if cut is not None:
                by_name, path = {id(cut): cut}, "cut_name"
        if (len(by_name) > 1 and "exact_generic_name" in C and ing
                and (fda["NONPROPRIETARYNAME"].strip().upper(), fda["DOSAGEFORMNAME"].strip().upper()) not in EXACT_GENERIC_EXCEPTIONS):
            # Several rows share the name (Meloxicam and 'Meloxicam, Submicronized'): the one whose
            # generic name is exactly FDA's nonproprietary name, if there is exactly one.
            same = [e for e in by_name.values() if e["g"] == ing]
            if len(same) == 1:
                by_name = {id(same[0]): same[0]}
        if len(by_name) > 1 and "presentation_words" in C and row["rate_class"] != "G" and not row["otc"]:
            pick = self._by_words(by_name, words)
            if pick is not None:
                by_name, path = {id(pick): pick}, "presentation"
        if len(by_name) > 1:
            return None, "", "", "ambiguous_name", None
        if by_name:
            e = next(iter(by_name.values()))
            if row["otc"] and e["generic"]:
                # Part D excludes OTC drugs: a Part D row named by the generic name is the
                # prescription product (ibuprofen 400-800 mg, not the 200 mg OTC tablet).
                return None, "", "", "otc_generic_name", e
            if not substance_ok(e):
                return None, "", "", "generic_name_disagrees", e
            e = self._presentation(e, words)
            if e is None:
                return None, "", "", "ambiguous_presentation", None
            e = self._family_presentation(e, row["name"])
            if e is None:
                return None, "", "", "ambiguous_presentation", None
            e = self._salt_resolve(e, product_salts, routes)
            if e is None:
                return None, "", "", "ambiguous_salt", None
            if not substance_ok(e):
                return None, "", "", "generic_name_disagrees", e
            # basis names the kind of Part D row: "generic" when CMS's brand name is the generic
            # name itself, "brand" when it is a trade name.
            return e, ("generic" if e["generic"] else "brand"), path, "", None
        if row["otc"]:
            return None, "", "", "otc_no_exact_name", None
        if row["rate_class"] != "G":
            return None, "", "", "no_brand_name", self._other_form(names, (ing, name_ing), R)

        # 2. Generic rows only: the generic name (FDA nonproprietary name, or the NADAC name),
        #    against Part D rows whose brand name is the generic name itself.
        cands = {}
        for s in (ing, name_ing):
            if not s:
                continue
            hits = list(self.by_g.get(s, [])) or [e for e in self.by_gs.get(strip_ions(s), []) if ions_agree(s, e["g"])]
            for e in hits:
                # The NADAC description must name as many ingredients as the Part D generic name
                # (FDA lists one omeprazole + sodium bicarbonate product as just "omeprazole").
                if len(name_ing) > 1 and len(name_ing) != len(e["g"]):
                    continue
                # Found through the NADAC name, the row must still not contradict a salt FDA states
                # (timolol hemihydrate is not timolol maleate).
                if ing and not ions_agree(ing, e["g"]):
                    continue
                if e["rel"] == R or self._unmarked_ok(e, R, fda, s):
                    cands[id(e)] = e
        if len(cands) > 1:
            # Several rows of one generic-name family (same Gnrc_Name and release markers) are
            # presentations of it; the NADAC description may settle which one this is.
            first = next(iter(cands.values()))
            fam = {id(q) for q in self._family(first)}
            if not set(cands) <= fam:
                return None, "", "", "ambiguous_generic", None
            plain = [q for q in cands.values() if not self._extra_words(q)]
            e = self._family_presentation(plain[0], row["name"]) if len(plain) == 1 else None
            # Only a row whose presentation words the description names settles it; the plain row
            # is not picked by default, because the candidates were ambiguous to begin with.
            if e is None or not self._extra_words(e):
                return None, "", "", "ambiguous_generic", None
            cands = {id(e): e}
        if not cands and "cut_name" in C:
            # A generic name CMS cut at CUT_NAME_LEN characters (decision 91), with step 2's checks
            # and the substance check a generic-named row found by name faces.
            cut, code = self._cut_name([fda["NONPROPRIETARYNAME"] if fda else "", nadac_words(row["name"])], R, True)
            if code:
                return None, "", "", code, None
            if (cut is not None and not (len(name_ing) > 1 and len(name_ing) != len(cut["g"]))
                    and not (ing and not ions_agree(ing, cut["g"]))):
                ref = ingredients(fda["NONPROPRIETARYNAME"], True) if ing else ingredients(" ".join(base), True)
                if not same_substance(ref, ingredients(cut["row"]["Gnrc_Name"], True)):
                    return None, "", "", "generic_name_disagrees", cut
                e = self._family_presentation(cut, row["name"])
                if e is None:
                    return None, "", "", "ambiguous_presentation", None
                e = self._salt_resolve(e, product_salts, routes)
                if e is None:
                    return None, "", "", "ambiguous_salt", None
                return e, "generic", "cut_name", "", None
        if not cands:
            return None, "", "", "no_generic_name", self._other_form(names, (ing, name_ing), R)
        e = self._family_presentation(next(iter(cands.values())), row["name"])
        if e is None:
            return None, "", "", "ambiguous_presentation", None
        e = self._salt_resolve(e, product_salts, routes)
        if e is None:
            return None, "", "", "ambiguous_salt", None
        return e, "generic", "generic_name", "", None


# Why the join gives a row no Part D figure, one code per row (row.part_d_unmatched.code). The
# file leaves OTC drugs out (pd-05), a * after a brand name marks an average over routes (pd-18),
# a dosage unit is the drug's smallest dispensable amount (pd-16) and the average is the data
# year's, over every strength and form of the name (pd-04, pd-15).
PART_D_UNMATCHED = {
    "release_form_conflict": "FDA's dosage form or name states a release form the NADAC description does not (or the reverse)",
    "ambiguous_name": "more than one Part D row carries this product name and release form",
    "generic_name_disagrees": "a Part D row has this name but its generic name disagrees with FDA's nonproprietary name",
    "otc_no_exact_name": "OTC product with no Part D row of exactly this name (Part D excludes OTC claims)",
    "otc_monograph": "OTC product sold under an FDA OTC monograph; Part D excludes OTC drugs, so a Part D row of this name is a different product",
    "otc_generic_name": "OTC product whose name matches only a Part D row named by the generic name, which is the prescription product (Part D excludes OTC drugs)",
    "ambiguous_presentation": "Part D lists presentations of this name separately (e.g. vial vs pen) and the NADAC description does not settle which one this NDC is",
    "ambiguous_salt": "Part D has rows for this substance under different salts (e.g. Buprenorphine vs Buprenorphine HCl) and neither the NADAC description nor FDA's nonproprietary name settles which",
    "no_brand_name": "no Part D row with this brand name and release form",
    "ambiguous_generic": "more than one Part D generic row could match",
    "no_generic_name": "no Part D row with this generic name and release form",
    "no_value": "the matched Part D row has no average spending per dosage unit for the data year",
    "mixed_units": "NADAC prices the NDCs joined to this Part D name in more than one unit and this NDC's unit is not the clear majority, so CMS's average per dosage unit is not in this NDC's unit",
    "multi_route_no_identity": "the Part D name carries CMS's * (an average over several routes of administration) and this NDC has no FDA identity with a route, and no accepted FDA product record for its product code with one, so its route is unknown",
    "multi_route_minority": "the Part D name carries CMS's * (an average over several routes of administration) and this NDC's FDA route is not the one most NDCs joined to the name share",
    "multi_route_tie": "the Part D name carries CMS's * (an average over several routes of administration) and the NDCs joined to it split evenly between routes, so no route is shared by most of them",
    "not_in_data_year": "FDA lists this NDC as first marketed after the Part D data year, so CMS's average for the name cannot include it, and its unit (or its release-marked presentation) is not the name's",
    "presentation_price_gap": f"the Part D row was picked by its presentation words among several rows of the same base name, and the NADAC per-unit prices of the NDCs joined to it differ by "
                              f"{PRESENTATION_PRICE_GAP} times or more, so the pick is not trusted",
    "otc_no_fda_record": "OTC product with no FDA record, so the check that it is not sold under an OTC monograph cannot run (Part D excludes OTC drugs)",
    "ambiguous_cut_name": f"no Part D row carries this product's name, and more than one row whose name CMS cut at {CUT_NAME_LEN} characters could be it",
}


def route_parts(route: str | None) -> frozenset:
    """FDA ROUTENAME as a set of routes ('INTRAMUSCULAR; INTRAVENOUS' -> {INTRAMUSCULAR, INTRAVENOUS})."""
    return frozenset(x.strip().upper() for x in (route or "").split(";") if x.strip())


ROUTE_FROM_PRODUCT = "fda_product"


def row_route(row: dict) -> tuple[str | None, str | None]:
    """(route, where it came from) for the multi-route split.

    The route of the row's FDA identity (exact package match) when it has one; otherwise, for an
    NDC the FDA NDC Directory does not list as a package of its own, the route of the FDA product record of its
    product code that product_code_fda() accepted and the name join already used
    (row["_code_route"], set in build()). Never a looser lookup. (None, None) if neither names one.
    """
    if row["identity"] is not None:
        route = row["identity"].get("route")
        return (route, "identity") if route_parts(route) else (None, None)
    route = row.get("_code_route")
    return (route, ROUTE_FROM_PRODUCT) if route_parts(route) else (None, None)


def _route_majority(parts: list) -> tuple[frozenset | None, list, bool]:
    """The majority route over a list of route component sets: (kept indexes, shared components,
    tie). Each component is counted over the sets that include it; the component covering the
    most sets keeps them. Components covering exactly the same sets are one choice. Two
    components covering as many sets but not the same sets are a tie. (None, [], False) if no
    set names a component."""
    cover: dict[str, frozenset] = {}
    for i, ps in enumerate(parts):
        for c in ps:
            cover[c] = cover.get(c, frozenset()) | {i}
    if not cover:
        return None, [], False
    most = max(len(v) for v in cover.values())
    tops = {v for v in cover.values() if len(v) == most}
    if len(tops) > 1:
        return None, [], True
    keep = next(iter(tops))
    return keep, sorted(c for c, v in cover.items() if v == keep), False


def star_route_split(hits: list) -> tuple[list, list, str]:
    """Split the NDCs joined to one Part D name marked * into (kept hits, [(row, reason)], route).

    The contract (docs/ARCHITECTURE.md): a row joins such a name only when its FDA route is known
    and shared by every row joined to that name; a row whose route is unknown or in the minority
    does not. A row's route is its FDA identity's, or, with no package in the Directory, that of
    the FDA product record of its product code the join accepted (row_route()). Rows with neither
    are 'multi_route_no_identity'.

    The rows with an FDA identity decide the route, exactly as before product-record routes were
    used: each route FDA names for them is counted over the rows whose ROUTENAME includes it
    ('INTRAMUSCULAR; INTRAVENOUS' includes INTRAMUSCULAR); the route covering the most rows keeps
    them, and every kept row then shares it. Identity rows outside it are 'multi_route_minority'.
    If two routes cover equally many rows but not the same rows, no route is shared by most of
    them and every row with a route is 'multi_route_tie'. Routes are FDA's own words, compared
    exactly: PARENTERAL is not merged with INTRAVENOUS, nor INTRAOCULAR with OPHTHALMIC.

    A row whose route came from the product record follows that decision and never votes in it:
    it is kept only when its route includes every component of the kept route, else it is
    'multi_route_minority' (or 'multi_route_tie' when the identity rows tie). Such rows are often
    a second package (an inner pouch or blister) of a product whose listed package already
    counts, so letting them vote would count one product twice. Only when no row has an identity
    route do the product-record rows decide among themselves, by the same rule. Kept rows whose
    route came from the product record are marked row["_route_from"] = "fda_product"; route is
    the shared route, as text ("" if none is kept).
    """
    by_identity, by_product, dropped = [], [], []
    for h in hits:
        h[0].pop("_route_from", None)
        route, where = row_route(h[0])
        if route is None:
            dropped.append((h[0], "multi_route_no_identity"))
        elif where == ROUTE_FROM_PRODUCT:
            by_product.append((h, route_parts(route)))
        else:
            by_identity.append((h, route_parts(route)))
    deciders = by_identity or by_product
    followers = by_product if by_identity else []
    keep, shared, tie = _route_majority([ps for _, ps in deciders])
    if keep is None:
        if tie:
            dropped += [(h[0], "multi_route_tie") for h, _ in deciders + followers]
        return [], dropped, ""
    need = frozenset(shared)
    kept = []
    for i, (h, ps) in enumerate(deciders):
        if i in keep:
            kept.append(h)
        else:
            dropped.append((h[0], "multi_route_minority"))
    for h, ps in followers:
        if need <= ps:
            kept.append(h)
        else:
            dropped.append((h[0], "multi_route_minority"))
    for h in kept:
        if row_route(h[0])[1] == ROUTE_FROM_PRODUCT:
            h[0]["_route_from"] = ROUTE_FROM_PRODUCT
    kept_ids = {id(h) for h in kept}
    return [h for h in hits if id(h) in kept_ids], dropped, " and ".join(shared)


def star_route_note(route: str, kept: int, joined: list, matched: int) -> str:
    """The reason note on a * name's figure: which route its rows share, how many of the NDCs
    the name join matched point at it (joined: the kept rows the unit rule also lets through), and
    how many of those took their route from FDA's product record because the FDA NDC Directory does
    not list them as packages of their own."""
    if kept == matched:
        note = f"All {matched} NADAC NDCs the name join matched to it have an FDA route including {route}."
    else:
        note = (f"Only NADAC NDCs whose FDA route includes {route} point at this name ({len(joined)} of the {matched} "
                f"the name join matched); NDCs of another route or with no known FDA route do not.")
    k, n = sum(1 for row in joined if row.get("_route_from") == ROUTE_FROM_PRODUCT), len(joined)
    if k:
        same = "FDA's record for the same product (labeler and product code)"
        if n == 1:
            note += (f" The one NDC that points at this name is not listed in the FDA NDC Directory as a package of its own; "
                     f"its route was taken from {same}.")
        elif k == n:
            note += (f" None of the {n} NDCs that point at this name is listed in the FDA NDC Directory as a package of its own; "
                     f"each one's route was taken from {same}.")
        else:
            verb = "is not listed in the FDA NDC Directory as a package of its own; its" if k == 1 else                 "are not listed in the FDA NDC Directory as packages of their own; their"
            note += f" {k} of the {n} NDCs that point at this name {verb} route was taken from {same}."
    return note


MAJORITY_UNIT_SHARE = 0.9


def part_d_key(e: dict) -> str:
    """Key into part_d_names: CMS's own Brnd_Name and Gnrc_Name strings, exactly as written."""
    return f"{e['row']['Brnd_Name']}|{e['row']['Gnrc_Name']}"


def part_d_entry(e: dict, basis: str, unit: str, pd: PartD, mix: str | None = None) -> dict | None:
    """The part_d_names entry for a matched Part D row, priced per the NADAC unit its joined
    rows share, or None if the file has no figure for the year."""
    r, y, src = e["row"], pd.year, pd.src
    avg = positive(r[f"Avg_Spnd_Per_Dsg_Unt_Wghtd_{y}"])
    claims = positive(r[f"Tot_Clms_{y}"])
    if avg is None:
        return None
    flag = r[f"Outlier_Flag_{y}"].strip()
    outlier = True if flag == "1" else False if flag == "0" else None
    who = f"{r['Brnd_Name']} / {r['Gnrc_Name']}"
    notes = ""
    if "*" in r["Brnd_Name"]:
        notes += " *: CMS says this average reflects multiple routes of administration, which may have different unit prices."
    if outlier:
        notes += " CMS outlier flag 1: the average is substantially affected by outlier records."
    elif outlier is None:
        notes += f" Outlier_Flag_{y} is blank in the file."
    if mix:
        notes += " " + mix
    eff, period = period_start(src["period"]), src["period"]
    entry = {
        "brand_name": r["Brnd_Name"],
        "generic_name": r["Gnrc_Name"],
        # Wording follows CMS's methodology document (see docs/DATA_SOURCES.md).
        "avg_per_unit": record(
            num(avg), "usd",
            f"Part D {y} average spend per dosage unit for {who}: all makers, strengths, forms and routes combined, "
            f"claim-weighted; gross cost incl. dispensing fees and patient pay, before rebates. Unit taken as NADAC's "
            f"{unit}. Joined on {basis} name.{notes}",
            src, eff, unit, period, source_key="partd",
        ),
    }
    if claims is not None:
        entry["claims"] = record(
            num(claims), "count",
            f"Part D {y} claims (fills incl. refills) for {who}, all makers, strengths and forms.",
            src, eff, "claim", period, source_key="partd",
        )
    entry["outlier"] = outlier
    # FX-05 rule d (owner call 1) compares the name's average with its makers'. The file gives one
    # row per maker under each name besides 'Overall' (pd-14, pd-17: each is a claims-weighted
    # average per dosage unit). Kept compact, in file order, as [Mftr_Name, claims, average per unit],
    # the columns sources.partd.maker_columns names; a maker with no claims or no average in the year
    # is left out and counted in makers_skipped.
    makers, skipped = [], 0
    for m in pd.makers.get((r["Brnd_Name"], r["Gnrc_Name"]), ()):
        c, a = positive(m[f"Tot_Clms_{y}"]), positive(m[f"Avg_Spnd_Per_Dsg_Unt_Wghtd_{y}"])
        if c is None or a is None:
            skipped += 1
            continue
        makers.append([m["Mftr_Name"], num(c), num(a)])
    entry["makers"] = makers
    entry["makers_skipped"] = skipped
    return entry


# ============================================================ Part B

ASP_ENCODING = "cp1252"  # the Section 508 CSVs contain 0xA0 and are not valid UTF-8


def read_asp_csv(src: dict, want: list[str]) -> list[dict]:
    with zipfile.ZipFile(src["path"]) as z:
        member = src.get("member")
        if not member or member not in z.namelist():
            sys.exit(f"{src['file']}: manifest member {member!r} not in the zip; re-run tools/fetch_asp.py online.")
        text = z.read(member).decode(ASP_ENCODING)
    rows = list(csv.reader(io.StringIO(text, newline="")))
    for i, r in enumerate(rows):
        cells = [c.strip() for c in r]
        if all(w in cells for w in want):
            out = []
            for x in rows[i + 1:]:
                if any(c.strip() for c in x):
                    out.append({h: (x[j].strip() if j < len(x) else "") for j, h in enumerate(cells) if h})
            return out
    sys.exit(f"{src['file']}: no header row with {want}")


PKG_LEVEL_RE = re.compile(r"^([\d.]+)\s+(.+?)\s+in\s+1\s+(.+)$", re.I)
DISCRETE = ("TABLET", "CAPSULE", "VIAL", "SYRINGE", "KIT", "PATCH", "INHALER", "AMPULE", "CARTRIDGE", "PEN", "INJECTOR",
            "BAG", "BOTTLE", "PACKET", "POUCH", "APPLICATOR", "SUPPOSITORY", "TROCHE", "LOZENGE", "FILM", "IMPLANT",
            "INSERT", "RING", "DEVICE", "TUBE", "CONTAINER", "CAN", "JAR", "BLISTER")


def _discrete(content: str) -> bool:
    first = re.split(r"[ ,]", content, 1)[0].rstrip("S")
    return first in DISCRETE


def package_totals(desc: str | None) -> dict | None:
    """From an FDA package description, the NDC's total amount in mL / g and its count of discrete items.

    '10 VIAL in 1 CARTON (x) / 2 mL in 1 VIAL' -> {'ML': 20, 'EA': 10}
    '120 TABLET, FILM COATED in 1 BOTTLE (x)'  -> {'EA': 120}
    EA counts the deepest discrete level (tablets, capsules, vials, syringes ...). Kits and
    multi-component packages ('*', '+') and anything that is not one linear chain are not parsed.
    """
    if not desc or "*" in desc or "+" in desc:
        return None
    clean = re.sub(r"\(\s*[\d-]+\s*\)", " ", desc)
    levels = []
    for part in clean.split(" / "):
        m = PKG_LEVEL_RE.match(" ".join(part.split()))
        if not m:
            return None
        try:
            n = Decimal(m.group(1))
        except InvalidOperation:
            return None
        levels.append((n, m.group(2).strip().upper(), m.group(3).strip().upper()))
    for (_, content, _), (_, _, container) in zip(levels, levels[1:]):
        if content != container:
            return None
    out = {}
    total = Decimal(1)
    for n, _, _ in levels:
        total *= n
    inner = levels[-1][1]
    if inner == "ML":
        out["ML"] = total
    elif inner == "G":
        out["GM"] = total
    deepest = max((i for i, (_, content, _) in enumerate(levels) if _discrete(content)), default=None)
    if deepest is not None:
        ea = Decimal(1)
        for n, _, _ in levels[: deepest + 1]:
            ea *= n
        out["EA"] = ea
    return out or None


def kit_count(desc: str | None) -> Decimal | None:
    """Number of kits in an NDC whose FDA package description has a KIT level, else None.

    '1 KIT in 1 CARTON (0074-3641-03) * 1 mL in 1 SYRINGE * 1 mL in 1 PACKET' -> 1. Only the outer
    chain is read (the parts after '*' or '+' are the kit's components), down to the first level
    that holds kits.
    """
    if not desc:
        return None
    outer = re.split(r"[*+]", desc, 1)[0]
    outer = re.sub(r"\(\s*[\d-]+\s*\)", " ", outer)
    count = Decimal(1)
    for part in outer.split(" / "):
        m = PKG_LEVEL_RE.match(" ".join(part.split()))
        if not m:
            return None
        try:
            n = Decimal(m.group(1))
        except InvalidOperation:
            return None
        count *= n
        if re.split(r"[ ,]", m.group(2).strip().upper(), 1)[0] == "KIT":
            return count
    return None


STRENGTH_RE = re.compile(r"^\s*(\d*\.?\d+)\s*(mg|g|mcg)\s*/\s*(1|mL)\s*$", re.I)
DOSAGE_RE = re.compile(r"^\s*(\d*\.?\d+)\s*(MG|GM|G|MCG)\s*$", re.I)
TO_MG = {"MG": Decimal(1), "G": Decimal(1000), "GM": Decimal(1000), "MCG": Decimal("0.001")}


def units_by_strength(identity: dict | None, amount: Decimal, unit: str, dosage: str | None) -> Decimal | None:
    """Billable units in the NDC worked out from FDA's single-ingredient strength: strength per EA
    (or per mL) x the NDC's amount / the HCPCS code dosage. None when any part is not plain."""
    if not identity or not identity.get("strength") or not dosage:
        return None
    s, d = STRENGTH_RE.match(identity["strength"]), DOSAGE_RE.match(dosage)
    if not s or not d or {"1": "EA", "ML": "ML"}[s.group(3).upper()] != unit:
        return None
    total_mg = Decimal(s.group(1)) * TO_MG[s.group(2).upper()] * amount
    per_unit_mg = Decimal(d.group(1)) * TO_MG[d.group(2).upper()]
    return total_mg / per_unit_mg if per_unit_mg else None


class PartB:
    def __init__(self, limits_src: dict, xwalk_src: dict):
        self.limits_src, self.xwalk_src = limits_src, xwalk_src
        if limits_src["period"] != xwalk_src["period"]:
            sys.exit(f"Part B files are for different quarters: {limits_src['period']} vs {xwalk_src['period']}")
        self.limits = {}
        for r in read_asp_csv(limits_src, ["HCPCS Code", "Short Description", "HCPCS Code Dosage", "Payment Limit", "Co-insurance Percentage"]):
            code = r["HCPCS Code"]
            if code:
                self.limits.setdefault(code, []).append(r)
        self.xwalk = defaultdict(list)
        self.alt_ids = 0
        self.reconciled_by: dict[str, str | None] = {}
        lines = read_asp_csv(xwalk_src, ["NDC", "LABELER NAME", "PKG SIZE", "PKG QTY", "BILLUNITS", "BILLUNITSPKG"])
        if not lines:
            sys.exit(f"{xwalk_src['file']}: the crosswalk has no lines.")
        self.code_col = next(iter(lines[0]))  # the first column, e.g. "_2026_CODE"
        # Labelers billing under each code, over ALL of the code's crosswalk lines (alternate-ID
        # lines included), from the crosswalk's own LABELER NAME column, spelled as CMS spells it.
        self.labelers: dict[str, set] = defaultdict(set)
        for r in lines:
            n = r["NDC"].replace("-", "")
            if NDC_RE.match(n) and r["NDC"].count("-") == 2:
                self.xwalk[n].append(r)
            else:
                self.alt_ids += 1
            name = " ".join(r["LABELER NAME"].split())
            if not name:
                sys.exit(f"{xwalk_src['file']}: a line for {r[self.code_col]} has no LABELER NAME; labelers per code would be incomplete.")
            self.labelers[r[self.code_col]].add(name)

    def block(self, row: dict, identity: dict | None) -> tuple[dict | None, dict | None, str]:
        """(row.part_b, the part_b_codes entry for its HCPCS code, reason code when unmatched)."""
        hits = self.xwalk.get(row["ndc"])
        if not hits:
            return None, None, "not_in_crosswalk"
        keys = {(h[self.code_col], h["PKG SIZE"], h["PKG QTY"], h["BILLUNITSPKG"]) for h in hits}
        if len(keys) > 1:
            return None, None, "ambiguous_crosswalk"
        h = hits[0]
        code = h[self.code_col]
        lim = self.limits.get(code)
        if not lim:
            return None, None, "hcpcs_not_in_limits"
        if len(lim) > 1:
            return None, None, "hcpcs_repeated_in_limits"
        lim = lim[0]
        limit = positive(lim["Payment Limit"])
        if limit is None:
            return None, None, "limit_not_a_positive_number"
        coins = non_negative(lim["Co-insurance Percentage"])
        size, qty, units = positive(h["PKG SIZE"]), positive(h["PKG QTY"]), positive(h["BILLUNITSPKG"])
        if None in (size, qty, units) or coins is None:
            return None, None, "blank_package_or_coinsurance"

        L, X = self.limits_src, self.xwalk_src
        eff, period = period_start(L["period"]), L["period"]
        dosage = lim["HCPCS Code Dosage"] or h["HCPCS dosage"]
        desc = identity["package_description"] if identity else None
        totals = package_totals(desc)
        amount = size * qty
        # A kit is one NADAC EA: NADAC prices a kit as a whole, not its syringes or vials. When FDA
        # lists the NDC as kits, the EA count is the number of kits; when NADAC's own description
        # calls the NDC a kit (CIMZIA 2X200 MG/ML SYRINGE KIT) and FDA does not, the whole NDC is
        # one EA (only for an NDC FDA lists, so the package itself is known). Either way the
        # crosswalk's PKG SIZE x PKG QTY must equal that count.
        kits = kit_count(desc) if row["unit"] == "EA" else None
        nadac_kit = identity is not None and row["unit"] == "EA" and bool({"KIT", "KT"} & set(_toks(row["name"])))
        reconcile_rule = None
        if kits is not None:
            unit_confirmed = kits == amount
            have = (f"FDA's package description ({desc}) lists {kits.normalize():f} kit{'s' if kits != 1 else ''} per NDC, "
                    f"and OpenBill reads NADAC's EA for a kit as the whole kit")
            reconcile_rule = "kit" if unit_confirmed else None
        elif nadac_kit:
            unit_confirmed = amount == 1
            have = ("NADAC's description calls this NDC a kit, and OpenBill reads NADAC's EA for a kit as the whole "
                    "kit, which is 1 per NDC")
            reconcile_rule = "kit" if unit_confirmed else None
        else:
            unit_confirmed = bool(totals) and totals.get(row["unit"]) == amount
            have = (f"FDA's package description ({desc}) gives {totals[row['unit']].normalize():f} {row['unit']} per NDC"
                    if unit_confirmed else "")
            reconcile_rule = "fda_amount" if unit_confirmed else None
        package_unit = row["unit"] if unit_confirmed else None
        # CMS prints billable units twice: per item (BILLUNITS) and per NDC (BILLUNITSPKG). They
        # should agree (per item x PKG QTY = per NDC). On 208 of 7,403 lines in the October 2026
        # file they do not, and either column can be the wrong one. BILLUNITSPKG is then used only
        # when FDA's single-ingredient strength x the NDC's confirmed amount / the HCPCS dosage
        # equals it exactly: a third source settles which column is right.
        per_item = positive(h["BILLUNITS"])
        expected = per_item * qty if per_item is not None else None
        by_strength = units_by_strength(identity, amount, row["unit"], dosage) if unit_confirmed and reconcile_rule == "fda_amount" else None
        if expected == units:
            units_note = f"Equals BILLUNITS ({h['BILLUNITS']} per item) x PKG QTY."
        elif expected is not None and units == units.to_integral_value() and abs(expected - units) < 1:
            units_note = (f"BILLUNITS ({h['BILLUNITS']} per item) x PKG QTY is {expected.normalize():f}; CMS prints the whole "
                          f"number {units.normalize():f}.")
        elif by_strength is not None and by_strength == units:
            units_note = (f"Does not equal BILLUNITS ({h['BILLUNITS']} per item) x PKG QTY ({expected.normalize():f})"
                          if expected is not None else f"BILLUNITS is {h['BILLUNITS']!r}")
            units_note += (f", but FDA's strength {identity['strength']} x {amount.normalize():f} {row['unit']} per NDC / "
                           f"{dosage} = {units.normalize():f} = BILLUNITSPKG, so BILLUNITSPKG is used and BILLUNITS is not.")
            reconcile_rule = "strength_check"
        else:
            units_note = (f"Does not equal BILLUNITS ({h['BILLUNITS']} per item) x PKG QTY ({expected.normalize():f}); "
                          f"the crosswalk contradicts itself, so package_unit is null." if expected is not None
                          else f"BILLUNITS is {h['BILLUNITS']!r}, so this cannot be checked; package_unit is null.")
            package_unit = None
            reconcile_rule = None
        if unit_confirmed:
            unit_note = (f"{have}, equal to package size x quantity here, so the package is in NADAC's unit {row['unit']}.")
            if not package_unit:
                unit_note += " But the crosswalk's two billable-unit columns disagree, so package_unit is null."
            elif reconcile_rule == "strength_check":
                unit_note += " The crosswalk's two billable-unit columns disagree; FDA's strength settles it (see bill_units_per_package)."
        elif kits is not None or nadac_kit:
            unit_note = (f"{have}, but package size x quantity is {amount.normalize():f} here, so the crosswalk counts "
                         f"something other than the kit NADAC prices and package_unit is null.")
        else:
            unit_note = ("The crosswalk does not state the unit of package size; it could not be confirmed equal to "
                         f"NADAC's unit {row['unit']} from FDA's package description, so package_unit is null.")
        is_cpt = bool(re.match(r"^\d{4}[0-9A-Z]$", code))
        # The file's own Notes column qualifies some limits ("AMP-based payment limit", "8% of
        # reference add-on applied", "Inflation-adjusted coinsurance"); repeat it verbatim.
        note = " ".join((lim.get("Notes") or "").split())
        cms_note = f" Notes column for this code: '{note}'." if note else ""
        # CPT codes (five digits, e.g. vaccine codes 90xxx) and their descriptors are AMA
        # copyright; OpenBill repeats the code but not the descriptor.
        short = None if is_cpt else (lim["Short Description"] or None)
        # Part B pays under a code only in the settings CMS describes for it (J1817: insulin for
        # insulin pump use), not for every pharmacy fill of an NDC that bills under it.
        if short:
            setting = (f" Part B pays under {code} only in the settings CMS describes for this code; the file's short "
                       f"description of it is '{short}'.")
        elif is_cpt:
            setting = (f" Part B pays under {code} only in the settings CMS describes for this code (a CPT code, whose "
                       f"descriptor is AMA copyright and is not repeated here).")
        else:
            setting = f" Part B pays under {code} only in the settings CMS describes for this code; the file gives it no short description."
        dosage = dosage or None
        code_entry = {
            "hcpcs": code,
            "hcpcs_dosage": dosage,
            "short_description": short,
            "payment_limit": record(
                num(limit), "usd",
                f"Medicare Part B payment allowance limit for HCPCS {code}, dollars per {dosage}, quarter {period} "
                f"(column 'Payment Limit'). CMS: generally 106% of the manufacturer-reported average sales price; "
                f"presence in the file does not mean Medicare covers the drug.{setting}{cms_note}",
                L, eff, dosage, period, source_key="asp_limits",
            ),
            "coinsurance_pct": record(
                num(coins), "percent",
                f"Beneficiary coinsurance percentage printed for HCPCS {code} in the Part B payment limit file (column 'Co-insurance Percentage').{cms_note}",
                L, eff, None, period, source_key="asp_limits",
            ),
            "labelers": sorted(self.labelers[code]),
        }
        b = {
            "hcpcs": code,
            "bill_units_per_package": record(
                num(units), "count",
                f"Billable units of HCPCS {code} ({dosage}) in the whole 11-digit NDC: crosswalk column BILLUNITSPKG "
                f"('Billable Units Per 11-Digit NDC'). {units_note}",
                X, eff, None, period, source_key="asp_crosswalk",
            ),
            "package_size": record(
                num(size), "quantity",
                f"Amount in one item of this NDC, crosswalk column PKG SIZE. {unit_note}",
                X, eff, package_unit, period, source_key="asp_crosswalk",
            ),
            "package_qty": record(
                num(qty), "count",
                "Number of items in this NDC, crosswalk column PKG QTY.",
                X, eff, None, period, source_key="asp_crosswalk",
            ),
            "package_unit": package_unit,
        }
        # Which check reconciled package_unit, for counts.part_b_unit_reconciled_by.
        self.reconciled_by[row["ndc"]] = reconcile_rule if package_unit else None
        return b, code_entry, ""


# ============================================================ Medicare negotiated prices (MFP)

# CMS's negotiation-program file: one row per NDC-11 and price row (fetch_mfp.py checks the shape).
MFP_COLUMNS = [
    "IPAY", "Selected Drug Name", "Active Ingredient Name or Active Moiety Name", "NDC-9", "NDC-11",
    "XREF NDC-11", "HCPCS Code", "MFP Effective Date", "MFP End Date", "Single MFP per 30 DES",
    "NDC-9 MFP per Unit Price", "HCPCS Code Dosage", "HCPCS Code Dosage Price", "HCPCS MFP Effective Date",
    "HCPCS MFP End Date", "As of Date", "Type of Update", "Remarks",
]
MFP_ENCODING = "utf-8-sig"
MFP_NDC9_RE = re.compile(r"^\d{5}-\d{4}$")
MFP_PER_UNIT = "unit"
MFP_PER_30DAY = "30-day equivalent supply"
MFP_NO_NADAC = {
    "other_ndc9_in_nadac": "the NADAC file has no row with this NDC-9, but has rows with another NDC-9 of the same selected drug",
    "drug_not_in_nadac": "the NADAC file has no row with any NDC-9 of this selected drug",
}


def mfp_price(s: str, where: str) -> Decimal | None:
    """'$4.145072' or '$8,979.645026' -> Decimal; a blank cell -> None; anything else stops the build."""
    s = (s or "").strip()
    if not s:
        return None
    d = positive(s[1:] if s.startswith("$") else "x")
    if d is None:
        sys.exit(f"MFP {where}: price {s!r} is not a dollar amount; refusing to guess.")
    return d


def read_mfp(src: dict) -> tuple[dict[str, dict], dict]:
    """The negotiation-program file, one entry per NDC-9 with every row that does not end before it starts.

    Rows of one NDC-9 that differ only in the NDC-11, the cross-referenced NDC-11, the HCPCS
    columns, the row's as-of date, type of update or remarks carry the same price and dates and
    become one price entry. One NDC-9 may be listed under two IPAYs of the same drug (TRADJENTA:
    2027, and 2028 when CMS renegotiated its price): the entry's ipay is the first, and each price
    names its own. A row with no start date has no price either (fetch_mfp.py checks): CMS lists a
    drug deselected before its price was set that way, and the row never applies. Which entry is
    in force on a date is decided in src/core, not here.
    Returns ({NDC-9 digits: entry}, file counts).
    """
    with zipfile.ZipFile(src["path"]) as z:
        csvs = [n for n in z.namelist() if n.lower().endswith(".csv")]
        if len(csvs) != 1:
            sys.exit(f"{src['file']}: expected one CSV member, found {csvs}. Re-run fetch_mfp.py.")
        text = z.read(csvs[0]).decode(MFP_ENCODING)
    reader = csv.reader(io.StringIO(text, newline=""))
    header = [c.strip() for c in next(reader, [])]
    if header != MFP_COLUMNS:
        sys.exit(f"{csvs[0]}: unexpected header {header}. Re-run fetch_mfp.py.")
    rows = [dict(zip(MFP_COLUMNS, (c.strip() for c in r))) for r in reader if any(c.strip() for c in r)]
    by9: dict[str, dict] = {}
    void = undated = 0
    void9: set[str] = set()
    undated9: set[str] = set()
    for i, r in enumerate(rows, start=2):
        where = f"{csvs[0]} line {i}"
        n9 = r["NDC-9"]
        if not MFP_NDC9_RE.match(n9) or not r["NDC-11"].startswith(n9 + "-"):
            sys.exit(f"{where}: NDC-9 {n9!r} / NDC-11 {r['NDC-11']!r} not in the file's shape. Re-run fetch_mfp.py.")
        if not r["MFP Effective Date"]:
            # "MFP not established": no dates, no price, so the row never applies.
            if r["MFP End Date"] or r["Single MFP per 30 DES"] or r["NDC-9 MFP per Unit Price"]:
                sys.exit(f"{where}: no MFP Effective Date, but an end date or a price; refusing to guess when it applies.")
            undated += 1
            undated9.add(n9)
            continue
        start = iso(r["MFP Effective Date"])
        end = iso(r["MFP End Date"]) if r["MFP End Date"] else None
        if end is not None and end < start:
            # CMS's way of withdrawing a row (Deselect, End Date): it never applies.
            void += 1
            void9.add(n9)
            continue
        unit = mfp_price(r["NDC-9 MFP per Unit Price"], where)
        day30 = mfp_price(r["Single MFP per 30 DES"], where)
        if (unit is None) != (day30 is None):
            sys.exit(f"{where}: one negotiated price is blank and the other is not; refusing to pick one.")
        key = n9.replace("-", "")
        ipay = int(r["IPAY"])
        e = by9.setdefault(key, {"ndc9": n9, "selected_drug": r["Selected Drug Name"],
                                 "ingredient": r["Active Ingredient Name or Active Moiety Name"] or None,
                                 "ipay": ipay, "ndc11": set(), "prices": {}})
        if (e["selected_drug"], e["ingredient"] or "") != (r["Selected Drug Name"], r["Active Ingredient Name or Active Moiety Name"]):
            sys.exit(f"{where}: NDC-9 {n9} is listed under two selected drugs; refusing to pick one.")
        e["ipay"] = min(e["ipay"], ipay)
        e["ndc11"].add(r["NDC-11"].replace("-", ""))
        if e["prices"].setdefault((start, end, unit, day30), ipay) != ipay:
            sys.exit(f"{where}: NDC-9 {n9} has the same price and dates under two IPAYs; refusing to pick one.")
    # One NDC-9 must never have two different prices for the same day.
    for key, e in by9.items():
        spans = sorted(e["prices"], key=lambda p: (p[0], p[1] or "9999-12-31"))
        for a, b in zip(spans, spans[1:]):
            if a[1] is None or b[0] <= a[1]:
                sys.exit(f"MFP NDC-9 {e['ndc9']}: rows from {a[0]} and {b[0]} overlap with different prices or dates; refusing to pick one.")
        e["prices"] = [(*p, e["prices"][p]) for p in spans]
    counts = {"file_rows": len(rows), "void_rows": void, "undated_rows": undated, "ndc9": len(by9),
              "ndc9_void_only": len({n.replace("-", "") for n in void9} - set(by9)),
              "ndc9_undated_only": len({n.replace("-", "") for n in undated9} - set(by9))}
    return by9, counts


def mfp_block(e: dict, src: dict, ndc: str | None) -> dict:
    """An NDC-9's negotiated prices as written in data/drugs.json (on a row, or in mfp_without_nadac)."""
    prices = []
    for start, end, unit, day30, ipay in e["prices"]:
        p = {"effective_date": start, "end_date": end}
        span = f"from {start} to {end}" if end else f"from {start}, with no end date in the file"
        if unit is not None:
            p["unit_price"] = record(
                num(unit), "usd",
                f"Medicare negotiated price (maximum fair price) per unit for NDC-9 {e['ndc9']} ({e['selected_drug']}), "
                f"{span}: column 'NDC-9 MFP per Unit Price' of CMS's negotiated price file. The file does not name the unit. "
                f"Selected for initial price applicability year {ipay}.",
                src, start, MFP_PER_UNIT, source_key="mfp")
            p["price_30day"] = record(
                num(day30), "usd",
                f"Medicare negotiated price (maximum fair price) for a 30-day equivalent supply of {e['selected_drug']}, "
                f"NDC-9 {e['ndc9']}, {span}: column 'Single MFP per 30 DES'. It is not the price of a package.",
                src, start, MFP_PER_30DAY, source_key="mfp")
        prices.append(p)
    b = {"ndc9": e["ndc9"], "selected_drug": e["selected_drug"], "ingredient": e["ingredient"], "ipay": e["ipay"]}
    if ndc is not None:
        b["ndc11_listed"] = ndc in e["ndc11"]
    b["prices"] = prices
    return b


# ============================================================ Medicaid dispensing fees (hand transcription)

FEES_CSV_NAME = "tools/sources/medicaid_dispensing_fees.csv"  # as sources.medicaid_fees.transcription names it
FEES_CSV = ROOT / FEES_CSV_NAME
FEE_FIELDS = ["jurisdiction", "type", "fee_low", "fee_high", "tiered", "fee_text", "nadac_named", "nadac_basis", "formula", "page", "note"]
FEE_TYPES = {"state", "DC", "territory"}
FEE_RE = re.compile(r"^\d+\.\d\d$")
FEE_PAGE_RE = re.compile(r"^\d+(?:-\d+)?$")
FEE_HEADER_RE = re.compile(r"^#\s*([a-z][a-z0-9_]*):\s*(.*?)\s*$")
FEE_PER = "prescription"


def read_fees(src: dict, path: Path | None = None) -> tuple[dict[str, str], list[dict]]:
    """(header, rows) of tools/sources/medicaid_dispensing_fees.csv, checked against the cached PDF.

    The figures are a person's transcription of the PDF; the build refuses to run when the cached
    PDF is not the file the header names (another quarter, or the same name with other bytes).
    """
    path = path or FEES_CSV
    lines = path.read_text(encoding="utf-8").splitlines(keepends=True)
    header: dict[str, str] = {}
    for line in lines:
        if not line.startswith("#"):
            break
        m = FEE_HEADER_RE.match(line.rstrip("\n"))
        if m:
            header[m.group(1)] = m.group(2)
    for k in ("source_file", "quarter_ending", "effective_date", "posted_date", "sha256", "bytes"):
        if not header.get(k):
            sys.exit(f"{path.name}: the header has no {k}.")
    if (header["source_file"], header["sha256"], header["bytes"]) != (src["file"], src["sha256"], str(src["bytes"])):
        sys.exit(f"{path.name} was transcribed from {header['source_file']} (sha256 {header['sha256'][:12]}...), "
                 f"the cache holds {src['file']} (sha256 {src['sha256'][:12]}...). Transcribe the new table first.")
    if header["posted_date"] != src.get("as_of_date"):
        sys.exit(f"{path.name} says CMS posted the table on {header['posted_date']}, the manifest says {src.get('as_of_date')}.")
    dt.date.fromisoformat(header["effective_date"])
    body = "".join(line for line in lines if not line.startswith("#"))
    reader = csv.DictReader(io.StringIO(body, newline=""))
    if reader.fieldnames != FEE_FIELDS:
        sys.exit(f"{path.name}: columns {reader.fieldnames}, expected {FEE_FIELDS}.")
    rows = list(reader)
    seen = set()
    for r in rows:
        j = r["jurisdiction"]
        bad = []
        if not j or j in seen:
            bad.append("a blank or repeated jurisdiction")
        seen.add(j)
        if r["type"] not in FEE_TYPES:
            bad.append(f"type {r['type']!r}")
        if r["tiered"] not in ("yes", "no") or r["nadac_named"] not in ("yes", "no", "partial"):
            bad.append("tiered or nadac_named is not one of its words")
        if not FEE_PAGE_RE.match(r["page"]):
            bad.append(f"page {r['page']!r}")
        if bool(r["fee_low"]) != bool(r["fee_high"]):
            bad.append("one fee is blank and the other is not")
        elif r["fee_low"]:
            if not (FEE_RE.match(r["fee_low"]) and FEE_RE.match(r["fee_high"])):
                bad.append("a fee is not dollars and cents")
            elif Decimal(r["fee_low"]) > Decimal(r["fee_high"]) or Decimal(r["fee_low"]) <= 0:
                bad.append("fee_low is above fee_high, or not above zero")
            elif (r["fee_low"] != r["fee_high"]) != (r["tiered"] == "yes"):
                bad.append("the tiered flag disagrees with the two fees")
            if not r["fee_text"]:
                bad.append("a fee with no fee_text")
        elif not r["formula"]:
            bad.append("no fee and no formula")
        if bad:
            sys.exit(f"{path.name}, {j or '?'}: " + "; ".join(bad) + ".")
    return header, rows


def fee_entries(header: dict, rows: list[dict], src: dict) -> dict[str, dict]:
    """medicaid_dispensing_fees: one entry per jurisdiction, keyed by its name, as transcribed."""
    out = {}
    q = header["quarter_ending"]
    eff = header["effective_date"]
    for r in rows:
        j = r["jurisdiction"]
        e = {"jurisdiction": j, "type": r["type"], "tiered": r["tiered"] == "yes"}
        if r["fee_low"]:
            for k, which in (("fee_low", "lowest"), ("fee_high", "highest")):
                what = (f"the {which} standard retail tier" if r["tiered"] == "yes" else "the standard retail fee")
                e[k] = record(
                    num(Decimal(r[k])), "usd",
                    f"{j}'s Medicaid professional dispensing fee for a fee-for-service fill, {what}, per CMS's table of state "
                    f"Medicaid reimbursement for the quarter ending {q} (PDF page {r['page']}), transcribed by hand. "
                    "It is the fee the state plan sets for Medicaid fee-for-service fills; it is not a cash price.",
                    src, eff, FEE_PER, source_key="medicaid_fees")
        e["fee_text"] = r["fee_text"] or None
        e["formula"] = r["formula"] or None
        e["nadac_named"] = r["nadac_named"]
        e["nadac_basis"] = r["nadac_basis"] or None
        e["page"] = r["page"]
        e["note"] = r["note"] or None
        out[j] = e
    return out


# ============================================================ build

# ============================================================ Medicaid fills (N4, decision 94)

# The columns of the national State Drug Utilization Data file tools/fetch_sdud.py assembles, and of
# the rebate program's unit types. If CMS changes them, stop rather than guess.
SDUD_COLUMNS = [
    "Utilization Type", "State", "NDC", "Labeler Code", "Product Code", "Package Size", "Year", "Quarter",
    "Suppression Used", "Product Name", "Units Reimbursed", "Number of Prescriptions",
    "Total Amount Reimbursed", "Medicaid Amount Reimbursed", "Non Medicaid Amount Reimbursed",
]
MDRP_COLUMNS = ["NDC", "Year", "Quarter", "Unit Type"]
SDUD_UNITS_RE = re.compile(r"^\d{1,12}(?:\.\d{1,3})?$")
# The two records' reasons, shared by every row (so the file says them once per row, briefly); the
# sources entry and docs/DATA_SOURCES.md say the rest: suppressed rows add nothing, and CMS counts
# units in the NDC's rebate program unit type.
SDUD_UNITS_REASON = "Units Reimbursed, summed over this NDC's national (State XX) rows in the period, in its rebate program unit type."
SDUD_RX_REASON = "Number of Prescriptions, summed over the same rows."
SDUD_PAID_REASON = "Total Amount Reimbursed, summed over the same rows: what Medicaid and others reimbursed the pharmacy, dispensing fees included."
SDUD_AMOUNT_RE = re.compile(r"^\d{1,12}(?:\.\d{1,2})?$")


def read_sdud(src: dict, ndcs: set[str]) -> tuple[dict[str, dict], dict]:
    """Per NDC of `ndcs`: units reimbursed in thousandths and the total amount reimbursed in cents
    (ints, exact), prescriptions, the units and prescriptions of its fee-for-service rows
    (Utilization Type FFSU; the rest are managed care's, MCOU), rows and suppressed rows, from the
    national file fetch_sdud.py assembled; and the file's own counts."""
    quarters = {(int(q[:4]), int(q[5:])) for q in src.get("quarters") or []}
    if len(quarters) != 4:
        sys.exit(f"The sdud manifest entry names {len(quarters)} quarters, not 4. Run tools/fetch_sdud.py.")
    use: dict[str, dict] = {}
    file_ndcs: set[str] = set()
    rows = suppressed = 0
    with src["path"].open("r", encoding="utf-8", newline="") as f:
        reader = csv.reader(f)
        if next(reader, None) != SDUD_COLUMNS:
            sys.exit(f"{src['file']}: unexpected header. Run tools/fetch_sdud.py, which checks it.")
        for r in reader:
            if not r:
                continue
            c = dict(zip(SDUD_COLUMNS, r))
            if len(r) != len(SDUD_COLUMNS) or c["State"] != "XX" or (int(c["Year"]), int(c["Quarter"])) not in quarters or not NDC_RE.match(c["NDC"]):
                sys.exit(f"{src['file']}: a row outside the national rows of {sorted(quarters)}: {r[:9]}")
            rows += 1
            ndc = c["NDC"]
            file_ndcs.add(ndc)
            hidden = c["Suppression Used"] == "true"
            suppressed += hidden
            if ndc not in ndcs:
                continue
            u = use.setdefault(ndc, {"units_milli": 0, "prescriptions": 0, "paid_cents": 0, "ffs_units_milli": 0, "ffs_prescriptions": 0,
                                     "rows": 0, "suppressed_rows": 0})
            u["rows"] += 1
            if hidden:
                u["suppressed_rows"] += 1
                continue
            if (c["Suppression Used"] != "false" or not SDUD_UNITS_RE.match(c["Units Reimbursed"]) or not c["Number of Prescriptions"].isdigit()
                    or not SDUD_AMOUNT_RE.match(c["Total Amount Reimbursed"])):
                sys.exit(f"{src['file']}: NDC {ndc}: unreadable units, prescriptions or amount {r[8:13]}")
            u["units_milli"] += int(Decimal(c["Units Reimbursed"]) * 1000)
            u["prescriptions"] += int(c["Number of Prescriptions"])
            u["paid_cents"] += int(Decimal(c["Total Amount Reimbursed"]) * 100)
            if c["Utilization Type"] not in ("FFSU", "MCOU"):
                sys.exit(f"{src['file']}: NDC {ndc}: unknown Utilization Type {c['Utilization Type']!r}")
            if c["Utilization Type"] == "FFSU":
                u["ffs_units_milli"] += int(Decimal(c["Units Reimbursed"]) * 1000)
                u["ffs_prescriptions"] += int(c["Number of Prescriptions"])
    stats = {"file_rows": rows, "file_suppressed_rows": suppressed, "file_ndcs": len(file_ndcs),
             "file_ndcs_not_in_nadac": len(file_ndcs - ndcs)}
    return use, stats


def read_mdrp_unit_types(src: dict, ndcs: set[str], quarters: list[str]) -> dict[str, list[str]]:
    """Per NDC of `ndcs`: the distinct Unit Types the rebate program file gives it in `quarters`
    (the State Drug Utilization Data quarters), sorted. An NDC it does not list there is absent."""
    want = {(int(q[:4]), int(q[5:])) for q in quarters}
    out: dict[str, set[str]] = defaultdict(set)
    with src["path"].open("r", encoding="utf-8", newline="") as f:
        reader = csv.reader(f)
        if next(reader, None) != MDRP_COLUMNS:
            sys.exit(f"{src['file']}: unexpected header. Run tools/fetch_sdud.py, which checks it.")
        for r in reader:
            if not r:
                continue
            if len(r) != 4 or not NDC_RE.match(r[0]) or not re.match(r"^[A-Z]{2,3}$", r[3]):
                sys.exit(f"{src['file']}: an unexpected row {r[:4]}")
            if r[0] in ndcs and (int(r[1]), int(r[2])) in want:
                out[r[0]].add(r[3])
    return {k: sorted(v) for k, v in out.items()}


def medicaid_use_block(u: dict | None, types: list[str], src: dict) -> dict:
    """A row's medicaid_use: the summed units, prescriptions and total amount reimbursed as filed
    records (each only when it is above 0), the NDC's rebate program unit types in the period, and
    its suppressed rows. The amount lets the fill rule check that Medicaid's units are NADAC's
    (decision 94): dollars for units that are not NADAC's stand far from NADAC's price for them.
    fee_for_service is [units, prescriptions] of the fee-for-service rows, the rest being managed
    care's, when there are any: the two may count one NDC's units differently (decision 99)."""
    period = src["period"]
    block: dict = {}
    if u and u["units_milli"] > 0:
        per = types[0] if len(types) == 1 else None
        block["units"] = record(num(Decimal(u["units_milli"]) / 1000), "quantity", SDUD_UNITS_REASON, src, period_start(period),
                                per=per, period=period, source_key="sdud")
    if u and u["prescriptions"] > 0:
        block["prescriptions"] = record(u["prescriptions"], "count", SDUD_RX_REASON, src, period_start(period),
                                        per="prescription", period=period, source_key="sdud")
    if u and u["paid_cents"] > 0 and u["prescriptions"] > 0:
        block["reimbursed"] = record(num(Decimal(u["paid_cents"]) / 100), "usd", SDUD_PAID_REASON, src, period_start(period),
                                     period=period, source_key="sdud")
    if u and u["ffs_prescriptions"] > 0:
        block["fee_for_service"] = [num(Decimal(u["ffs_units_milli"]) / 1000), u["ffs_prescriptions"]]
    block["unit_types"] = types
    block["suppressed_rows"] = u["suppressed_rows"] if u else 0
    return block


def write_json(doc_head: dict, tables: dict[str, dict], rows: list[dict]) -> None:
    """Head (schema, sources, counts) indented; then each table sorted by key, one entry per line;
    then the rows, one per line. So a refresh diff shows which names, codes and NDCs changed."""
    OUT.parent.mkdir(parents=True, exist_ok=True)

    def compact(v) -> str:
        return json.dumps(v, ensure_ascii=False, separators=(",", ":"))

    head = json.dumps(doc_head, indent=2, ensure_ascii=False)
    parts = [head[:-2]]
    for name, table in tables.items():
        entries = ",\n".join(f"    {compact(k)}:{compact(table[k])}" for k in sorted(table))
        parts.append(f'  {compact(name)}: {{\n{entries}\n  }}' if entries else f'  {compact(name)}: {{}}')
    body = ",\n".join(compact(row) for row in rows)
    tmp = OUT.with_name(OUT.name + ".part")
    with tmp.open("w", encoding="utf-8", newline="\n") as f:
        f.write(",\n".join(parts) + ',\n  "rows": [\n' + body + "\n  ]\n}\n")
    json.loads(tmp.read_text(encoding="utf-8"))  # never leave a broken file behind
    tmp.replace(OUT)


def source_entry(key: str, src: dict, **extra) -> dict:
    e = {
        "name": SOURCE_NAMES[key],
        "title": src.get("title"),
        "publisher": src.get("publisher"),
        "license": src.get("license"),
        "source_url": src["landing_url"],
        "download_url": src["download_url"],
        "source_file": src["file"],
        "sha256": src["sha256"],
        "bytes": src["bytes"],
        "period": src.get("period"),
        "as_of_date": src.get("as_of_date"),
        "retrieved_date": src["retrieved_date"],
    }
    e.update({k: v for k, v in extra.items() if v is not None})
    return e


def write_samples(out_rows: list[dict], pd_reasons: dict, pb_rows: list[dict], fda_raw: dict,
                  pd_names: dict, pb_codes: dict) -> list[str]:
    target = os.environ.get("OPENBILL_SAMPLES")
    if not target:
        return []
    d = Path(target)
    d.mkdir(parents=True, exist_ok=True)
    matched = [r for r in out_rows if r["part_d"]]
    step = max(len(matched) // 60, 1)
    pick = matched[::step][:60]
    unmatched = [r for r in out_rows if not r["part_d"] and not r["otc"]]
    ustep = max(len(unmatched) // 40, 1)
    upick = unmatched[::ustep][:40]
    cols = ["status", "rate_class", "nadac_name", "ndc", "fda_proprietary", "fda_nonproprietary", "fda_dosage_form",
            "partd_brand", "partd_generic", "basis", "partd_avg_per_unit", "nadac_per_unit", "unit", "outlier", "reason"]
    lines = ["\t".join(cols)]
    for r in pick + upick:
        i = r["identity"] or {}
        p = r["part_d"]
        n = pd_names[p["key"]] if p else {}
        vals = ["matched" if p else "unmatched", r["rate_class"], r["name"], r["ndc"], i.get("proprietary_name") or "",
                i.get("nonproprietary_name") or "", i.get("dosage_form") or "",
                n.get("brand_name", ""), n.get("generic_name", ""), p["basis"] if p else "",
                str(n["avg_per_unit"]["value"]) if p else "", str(r["nadac"]["value"]), r["unit"],
                str(n["outlier"]) if p else "", "" if p else pd_reasons.get(r["ndc"], "")]
        lines.append("\t".join(v.replace("\t", " ") for v in vals))
    (d / "part_d_sample.tsv").write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    cols = ["nadac_name", "ndc", "unit", "nadac_per_unit", "hcpcs", "hcpcs_dosage", "payment_limit", "coinsurance_pct",
            "bill_units_per_ndc", "package_size", "package_qty", "package_unit", "fda_package_description",
            "medicare_per_nadac_unit_if_reconciled"]
    lines = ["\t".join(cols)]
    bstep = max(len(pb_rows) // 200, 1) if len(pb_rows) > 200 else 1
    for r in (pb_rows[::bstep][:200] if len(pb_rows) > 200 else pb_rows):
        b = r["part_b"]
        c = pb_codes[b["hcpcs"]]
        per = ""
        if b["package_unit"]:
            v = (Decimal(str(c["payment_limit"]["value"])) * Decimal(str(b["bill_units_per_package"]["value"]))
                 / (Decimal(str(b["package_size"]["value"])) * Decimal(str(b["package_qty"]["value"]))))
            per = f"{v:.5f}"
        vals = [r["name"], r["ndc"], r["unit"], str(r["nadac"]["value"]), b["hcpcs"], c["hcpcs_dosage"] or "",
                str(c["payment_limit"]["value"]), str(c["coinsurance_pct"]["value"]), str(b["bill_units_per_package"]["value"]),
                str(b["package_size"]["value"]), str(b["package_qty"]["value"]), b["package_unit"] or "",
                (r["identity"] or {}).get("package_description") or "", per]
        lines.append("\t".join(v.replace("\t", " ") for v in vals))
    (d / "part_b_sample.tsv").write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    return [str(d / "part_d_sample.tsv"), str(d / "part_b_sample.tsv")]


def fda_name_table(products: list[dict]) -> dict[str, list]:
    """PROPRIETARYNAME (upper case, spaces folded) -> the distinct NONPROPRIETARYNAMEs FDA lists under
    it, each as FDA most often writes it, for human prescription product records whose
    proprietary name is not their nonproprietary name. Sorted, so the table is the same every build."""
    spell: dict[str, Counter] = defaultdict(Counter)
    names: dict[str, set] = defaultdict(set)
    for pr in products:
        if pr["PRODUCTTYPENAME"].strip() not in FDA_NAME_TYPES:
            continue
        brand = " ".join(pr["PROPRIETARYNAME"].split()).upper()
        generic = " ".join(pr["NONPROPRIETARYNAME"].split())
        if not brand or not generic or brand == generic.upper():
            continue
        spell[generic.upper()][generic] += 1
        names[brand].add(generic.upper())
    best = {g: min(c.items(), key=lambda kv: (-kv[1], kv[0]))[0] for g, c in spell.items()}
    return {b: sorted(best[g] for g in gs) for b, gs in sorted(names.items())}


FDA_NAME_TYPES = {"HUMAN PRESCRIPTION DRUG"}
PART_D_TOP_N = 100


def part_d_top(pd: PartD, run: dict, n: int) -> dict:
    """The n Part D Overall rows with the most claims and the n with the most spending in the data
    year (Tot_Clms, Tot_Spndng: pd-15, the year's aggregate): [key, claims, spending, NADAC rows
    joined, {code: NADAC rows the join refused for it}]."""
    y = pd.year
    joined, refused = Counter(), defaultdict(Counter)
    for e, *_ in run["joined"].values():
        joined[part_d_key(e)] += 1
    for code, about, _ in run["unmatched"].values():
        if about is not None:
            refused[part_d_key(about)][code] += 1

    def line(e):
        k = part_d_key(e)
        return [k, num(positive(e["row"][f"Tot_Clms_{y}"]) or Decimal(0)), num(positive(e["row"][f"Tot_Spndng_{y}"]) or Decimal(0)),
                joined[k], dict(sorted(refused[k].items()))]

    def top(col):
        return [line(e) for e in sorted(pd.entries, key=lambda e: (-(positive(e["row"][col]) or Decimal(0)), part_d_key(e)))[:n]]

    return {"n": n, "columns": ["key", f"Tot_Clms_{y}", f"Tot_Spndng_{y}", "rows_joined", "rows_refused_by_code"],
            "by_claims": top(f"Tot_Clms_{y}"), "by_spending": top(f"Tot_Spndng_{y}")}


# N7 (decision 92): what Part D spent in the data year under one name, as CMS files it (pd-15, the
# year's aggregate; gross, before rebates, including what patients paid: pd-01, pd-02), for every
# name a card or the search can show it under. Never per unit and never a price: src/core says where.
TOTALS_YEARS = 5  # the data years the file carries, the latest last
TOTALS_REASONS = {
    "spending": "Part D {y} total spending under this name (Tot_Spndng_{y}): every strength, form, maker and route CMS files under it; gross drug cost, including dispensing fees and what patients paid, before rebates.",
    "claims": "Part D {y} claims under this name (Tot_Clms_{y}): fills, including refills, of every strength, form and maker.",
    "beneficiaries": "Part D {y} beneficiaries with at least one claim under this name (Tot_Benes_{y}), as CMS files it.",
    "per_claim": "Part D {y} average spending per claim under this name, as CMS files it (Avg_Spnd_Per_Clm_{y}): the name's total spending over its claims, every strength and form together; not the cost of any one fill.",
    "per_beneficiary": "Part D {y} average spending per beneficiary under this name, as CMS files it (Avg_Spnd_Per_Bene_{y}): the name's total spending over its beneficiaries; not what any one person's drug cost.",
}
TOTALS_COLUMNS = {"spending": ("Tot_Spndng", "usd", None), "claims": ("Tot_Clms", "count", "claim"),
                  "beneficiaries": ("Tot_Benes", "count", "beneficiary"), "per_claim": ("Avg_Spnd_Per_Clm", "usd", "claim"),
                  "per_beneficiary": ("Avg_Spnd_Per_Bene", "usd", "beneficiary")}


def totals_name(s: str | None) -> str:
    """A name as the totals table compares it: spacing folded, upper case, nothing else. CMS's *
    stays, so a name CMS marks as averaging several routes is no FDA name."""
    return " ".join((s or "").split()).upper()


def part_d_totals(csv_rows: list[dict], src: dict, year: int, rows, fda_names: dict) -> tuple[dict, dict]:
    """The part_d_totals table and its counts.

    A name is in the table when it is, spacing and case aside, the FDA proprietary name of a NADAC
    row that is not OTC (identity.proprietary_name) or an FDA prescription proprietary name in
    fda_names, exactly one Overall row of the file carries it as Brnd_Name, and that row files a
    total spending for the data year. Nothing else: no cut name, no name with CMS's * (no FDA name
    has one), no generic name (decision 92). Nor a name CMS also files with a * ("Potassium
    Chloride" beside "Potassium Chloride*"): the plain row is then only the part of the name CMS
    keeps apart, so it is not every strength and form under it (decision 99). Each entry:
    brand_name and generic_name as CMS writes them; outlier, the data year's Outlier_Flag (True,
    False, or None when blank); the data year's spending, claims, beneficiaries, average per claim
    and average per beneficiary as filed records, each left out when CMS leaves it blank; and
    years: [data year, Tot_Spndng, Tot_Clms, Tot_Benes] for each data year in the file, oldest
    first, None where CMS leaves a cell blank (sources.partd.totals_columns)."""
    wanted = set(fda_names)
    for r in rows:
        idn = r.get("identity")
        if idn and idn.get("proprietary_name") and not r["otc"]:
            wanted.add(totals_name(idn["proprietary_name"]))
    overall: dict[str, list] = defaultdict(list)
    for r in csv_rows:
        if r["Mftr_Name"] == "Overall":
            overall[totals_name(r["Brnd_Name"])].append(r)
    years = [y for y in range(year - TOTALS_YEARS + 1, year + 1) if f"Tot_Spndng_{y}" in csv_rows[0]]
    eff, period = period_start(src["period"]), src["period"]
    count = Counter()
    table: dict[str, dict] = {}
    for k, rs in sorted(overall.items()):
        if k not in wanted:
            continue
        if len(rs) != 1:
            count["several_rows"] += 1
            continue
        if f"{k}*" in overall or f"{k} *" in overall:
            count["starred_row"] += 1
            continue
        r = rs[0]
        if positive(r[f"Tot_Spndng_{year}"]) is None:
            count["no_spending"] += 1
            continue
        e = {"brand_name": r["Brnd_Name"], "generic_name": r["Gnrc_Name"],
             "outlier": {"1": True, "0": False}.get(r[f"Outlier_Flag_{year}"].strip())}
        for field, (col, kind, per) in TOTALS_COLUMNS.items():
            v = positive(r[f"{col}_{year}"])
            if v is not None:
                e[field] = record(num(v), kind, TOTALS_REASONS[field].format(y=year), src, eff, per, period, source_key="partd")
        e["years"] = [[y] + [num(v) if (v := positive(r[f"{c}_{y}"])) is not None else None
                             for c in ("Tot_Spndng", "Tot_Clms", "Tot_Benes")] for y in years]
        table[r["Brnd_Name"]] = e
    count["names"] = len(table)
    return table, dict(sorted(count.items()))


def check_reject_share(rejected: list[tuple[str, str]], total: int) -> None:
    """Stop the build when more than MAX_REJECT_SHARE of the week's NADAC rows were rejected."""
    if len(rejected) <= MAX_REJECT_SHARE * total:
        return
    why = Counter(reason for _, reason in rejected)
    lines = "\n".join(f"  {n:>7,}  {reason}" for reason, n in why.most_common(10))
    sys.exit(f"{len(rejected):,} of {total:,} NADAC rows were rejected ({100 * len(rejected) / total:.1f}%, the limit is {100 * MAX_REJECT_SHARE:.1f}%). "
             f"Not building data/drugs.json from this file. The most common reasons:\n{lines}")


def build() -> int:
    S = load_sources()
    nadac_src = S["nadac"]
    raw, as_of, weeks = read_nadac(nadac_src["path"])
    if nadac_src.get("as_of_date") not in (None, as_of):
        sys.exit(f"Manifest says NADAC as of {nadac_src.get('as_of_date')}, the file's newest week is {as_of}. Re-run fetch_nadac.py.")
    nadac_src = S["nadac"] = {**nadac_src, "as_of_date": as_of}
    rows, rejected, duplicates = build_nadac_rows(raw, nadac_src)
    check_reject_share(rejected, len(raw))

    identities, fda_raw, fda_info = load_identities(S["fda_ndc"]["path"])
    pd_csv = read_part_d_csv(S["partd"])
    pb = PartB(S["asp_limits"], S["asp_crosswalk"])
    pd_end = period_end(S["partd"]["period"])
    # NDCs FDA lists only from after the Part D period (JOIN_CHANGES "unit_count_in_data_year").
    late = {n: d for n, d in fda_info["starts"].items() if n in rows and d > pd_end}

    pb_unmatched = Counter()
    pb_reason: dict[str, str] = {}
    pb_codes: dict[str, dict] = {}
    fda_for: dict[str, tuple] = {}
    by_code_rows = 0
    # (NADAC description, product code) pairs with at least one NDC FDA lists exactly.
    listed = {(r["name"], n[:9]) for n, r in rows.items() if n in identities}
    for ndc, row in rows.items():
        row["identity"] = identities.get(ndc)
        fda = fda_raw.get(ndc)
        from_code = False
        if fda is None and row["identity"] is None:
            # No exact package match: match with the record of the FDA product this NDC's product
            # code belongs to, so it faces the same FDA checks as the product's listed packages.
            fda = product_code_fda(row, fda_info["by_product_code"], (row["name"], ndc[:9]) in listed)
            from_code = fda is not None
            by_code_rows += from_code
            if from_code:
                # The route of that same accepted record: a * name's route split may use it.
                row["_code_route"] = blank_to_none(fda["ROUTENAME"])
                row["_code_product_ndc"] = fda["PRODUCTNDC"].strip()
        fda_for[ndc] = (fda, from_code)
        b, code_entry, why = pb.block(row, row["identity"])
        row["part_b"] = b
        if b is None:
            pb_unmatched[why] += 1
            pb_reason[ndc] = why
            continue
        # One entry per HCPCS code. Every row that joins a code must describe it identically.
        known = pb_codes.setdefault(b["hcpcs"], code_entry)
        if known != code_entry:
            sys.exit(f"HCPCS {b['hcpcs']}: rows describe the code differently (e.g. NDC {ndc}); refusing to pick one.")

    def part_d_run(changes: frozenset) -> dict:
        """The Part D join of every row under the given JOIN_CHANGES: {"joined": NDC -> (Part D
        entry, basis, join path, part_d_names entry, name id), "unmatched": NDC -> (code, the Part D
        entry the code is about or None, extra facts), ...}."""
        pd = PartD(S["partd"], fda_info["rx_forms_checked" if "rx_forms_by_substance" in changes else "rx_forms"],
                   fda_info["rx_name_forms"], pd_csv, changes, late)
        hits: dict[int, list] = defaultdict(list)
        unmatched: dict[str, tuple] = {}
        for ndc, row in rows.items():
            row.pop("_route_from", None)
            e, basis, path, code, about = pd.match(row, fda_for[ndc][0])
            if e is not None:
                hits[id(e)].append((row, e, basis, path))
            else:
                unmatched[ndc] = (code, about, {})
        # CMS's "dosage unit" is not stated per drug (pd-16 defines it only in general). When NADAC prices the NDCs that joined one
        # Part D name in more than one unit (capsules per EA, the solution per ML), CMS's average
        # mixes units. Only NDCs in a unit that covers at least MAJORITY_UNIT_SHARE of those NDCs
        # get the figure, with the mix stated; the others get none.
        # The unit rule counts every NDC the name join matched (it is about what CMS's average
        # mixes, and dropping NDCs of other routes below does not change CMS's average), except NDCs
        # in a unit that only NDCs FDA lists from after the data year have: CMS's average cannot mix
        # in a unit nothing sold that year was priced in (Ozempic's 2026 tablets, per EA, beside its
        # pens, per mL). A late NDC in a unit an earlier NDC also has still counts: most late NDCs
        # are new packages or relabels of products sold that year (leaving every late NDC out turned
        # 182 rows of Ibuprofen, Tretinoin, Nortriptyline and Colestipol mixed-unit). Only the count
        # changes: a late NDC in the name's unit keeps the figure (withholding late NDCs outright
        # drops about 2,000 joined rows).
        units_of, late_left_out = {}, {}
        for k, hs in hits.items():
            rs = [h[0] for h in hs]
            if "unit_count_in_data_year" in changes:
                on_time = {r["unit"] for r in rs if r["ndc"] not in late}
                if on_time:
                    counted = [r for r in rs if r["unit"] in on_time]
                    late_left_out[k] = len(rs) - len(counted)
                    rs = counted
            units_of[k] = Counter(r["unit"] for r in rs)
        # A Part D name CMS marks with * averages several routes of administration (pd-18). Only NDCs with a
        # known FDA route that every NDC joined to the name shares keep it (docs/ARCHITECTURE.md): the
        # route of the row's FDA identity, or, for an NDC whose package is not in the Directory, the
        # route of the product-code record product_code_fda() accepted for it above.
        route_notes: dict[int, str] = {}
        route_from_used = Counter()  # rows whose * route split used the product-code route, by outcome
        for k in list(hits):
            hs = hits[k]
            if "*" not in hs[0][1]["row"]["Brnd_Name"]:
                continue
            kept, dropped, route = star_route_split(hs)
            for row, why in dropped:
                unmatched[row["ndc"]] = (why, hs[0][1], {})
                if why != "multi_route_no_identity" and row["identity"] is None:
                    route_from_used[why] += 1
            if kept:
                hits[k] = kept
                units, total = units_of[k], sum(units_of[k].values())
                joined = [row for row, _, _, _ in kept if units[row["unit"]] / total >= MAJORITY_UNIT_SHARE]
                route_notes[k] = star_route_note(route, len(kept), joined, len(hs))
            else:
                del hits[k]
        # A pick by presentation words stands only while the NADAC per-unit prices of every NDC
        # joined to the picked name, in the picked rows' unit, are within PRESENTATION_PRICE_GAP.
        gap = set()
        for k, hs in hits.items():
            for u in {r["unit"] for r, _, _, p in hs if p == "presentation"}:
                vals = [Decimal(str(r["nadac"]["value"])) for r, _, _, _ in hs if r["unit"] == u]
                if max(vals) >= PRESENTATION_PRICE_GAP * min(vals):
                    gap.add((k, u))
        joined: dict[str, tuple] = {}
        for k, hs in hits.items():
            units = units_of[k]
            total = sum(units.values())
            for row, e, basis, path in hs:
                if path == "presentation" and (k, row["unit"]) in gap:
                    unmatched[row["ndc"]] = ("presentation_price_gap", e, {})
                    continue
                share = units[row["unit"]] / total
                mix = route_notes.get(k)
                if len(units) > 1:
                    others = ", ".join(f"{n} per {u}" for u, n in sorted(units.items()) if u != row["unit"])
                    unit_mix = f"{units[row['unit']]} of {total} NADAC NDCs joined to this name are priced per {row['unit']} ({others}): CMS's average mixes those units."
                    mix = f"{mix} {unit_mix}" if mix else unit_mix
                if late_left_out.get(k):
                    n = late_left_out[k]
                    note = (f"{n} NADAC {'NDC' if n == 1 else 'NDCs'} joined to this name {'is' if n == 1 else 'are'} not counted in "
                            f"the unit check: {'its' if n == 1 else 'their'} unit is one only NDCs FDA lists from after {pd_end} have.")
                    mix = f"{mix} {note}" if mix else note
                entry = part_d_entry(e, basis, row["unit"], pd, mix) if share >= MAJORITY_UNIT_SHARE else None
                if entry:
                    joined[row["ndc"]] = (e, basis, path, entry, k)
                elif share < MAJORITY_UNIT_SHARE:
                    # A late NDC whose unit only late NDCs have is not in the data year; one in a
                    # counted unit is withheld for the mix like any other.
                    code = "not_in_data_year" if row["ndc"] in late and not units[row["unit"]] and "unit_count_in_data_year" in changes else "mixed_units"
                    unmatched[row["ndc"]] = (code, e, {"units": dict(sorted(units.items()))})
                else:
                    unmatched[row["ndc"]] = ("no_value", e, {})
        return {"pd": pd, "joined": joined, "unmatched": unmatched, "route_from_used": route_from_used}

    # Each change alone on the earlier rules, then all of them (the build's result, run last so the
    # rows' route marks are the final run's): rows gained and lost, and the Part D names they reach.
    def gained_lost(a: dict, b: dict) -> dict:
        gained = [n for n in b["joined"] if n not in a["joined"]]
        lost = [n for n in a["joined"] if n not in b["joined"]]
        return {"gained": len(gained), "gained_names": len({b["joined"][n][4] for n in gained}),
                "lost": len(lost), "lost_names": len({a["joined"][n][4] for n in lost})}

    def change_rows(a: dict, b: dict) -> dict:
        """For the hand check (OPENBILL_JOIN_DUMP): each gained and lost NDC with its NADAC name,
        Part D name, the Part D average and NADAC per unit, and the reason code it has instead."""
        def one(n, r, other):
            e = r["joined"][n][0]
            code = other["unmatched"].get(n, ("",))[0]
            return [n, rows[n]["name"], part_d_key(e), r["joined"][n][3]["avg_per_unit"]["value"], rows[n]["nadac"]["value"], code]
        return {"gained": [one(n, b, a) for n in sorted(b["joined"]) if n not in a["joined"]],
                "lost": [one(n, a, b) for n in sorted(a["joined"]) if n not in b["joined"]]}

    base_run = part_d_run(frozenset())
    join_changes, dump = {}, {}
    for ch in JOIN_CHANGES:
        one_run = part_d_run(frozenset({ch}))
        join_changes[ch] = gained_lost(base_run, one_run)
        dump[ch] = change_rows(base_run, one_run)
    run = part_d_run(ALL_JOIN_CHANGES)
    join_changes["all"] = {**gained_lost(base_run, run), "rows_before": len(base_run["joined"]), "rows_after": len(run["joined"])}
    dump["all"] = change_rows(base_run, run)
    if os.environ.get("OPENBILL_JOIN_DUMP"):
        Path(os.environ["OPENBILL_JOIN_DUMP"]).write_text(json.dumps(dump, indent=1, ensure_ascii=False), encoding="utf-8")
    pd = run["pd"]
    route_from_used = run["route_from_used"]

    pd_names: dict[str, dict] = {}
    pd_reasons: dict[str, str] = {}
    pd_unmatched = Counter()
    for ndc, (e, basis, path, entry, k) in run["joined"].items():
        row = rows[ndc]
        key = part_d_key(e)
        known = pd_names.setdefault(key, entry)
        if known != entry:
            sys.exit(f"Part D {key}: joined NDCs need different entries (e.g. NDC {ndc}); refusing to pick one.")
        row["part_d"] = {"key": key, "basis": basis}
        if row.get("_route_from") == ROUTE_FROM_PRODUCT:
            # This join depends on the route of the FDA product record: say so on the row.
            # product_ndc is FDA's own PRODUCTNDC ("50268-662"), so a reader can find the record;
            # inner_of lists the FDA packages of that product whose description prints this NDC
            # as an inner unit ([] when none does).
            row["part_d"].update(route_from=ROUTE_FROM_PRODUCT, route=row["_code_route"],
                                 product_ndc=row["_code_product_ndc"],
                                 inner_of=sorted(fda_info["inner_of"].get(ndc, ())))
            route_from_used["joined"] += 1
        row["_pd_path"] = path
        if fda_for[ndc][1]:
            row["_pd_by_code"] = True
    for ndc, (code, about, extra) in run["unmatched"].items():
        row = rows[ndc]
        row["part_d"] = None
        if code in ("mixed_units", "no_value", "not_in_data_year") and row.get("_route_from") == ROUTE_FROM_PRODUCT:
            route_from_used[code] += 1
        pd_reasons[ndc] = PART_D_UNMATCHED[code]
        pd_unmatched[code] += 1
        # The join's own reason, so the page can state it (FX-11, W11/J14): the code, the Part D
        # row it is about when there is one (Brnd_Name, as CMS writes it), the unit counts behind
        # mixed_units, and FDA's start-marketing date behind not_in_data_year.
        u = {"code": code}
        if about is not None:
            u["name"] = about["row"]["Brnd_Name"]
        if extra.get("units"):
            u["units"] = extra["units"]
        if code == "not_in_data_year":
            u["start"] = late[ndc]
        row["part_d_unmatched"] = u
    for row in rows.values():
        row.pop("_route_from", None)
        if row["part_b"] is None:
            row["part_b_unmatched"] = pb_reason[row["ndc"]]
    # Two different Part D rows must never share a key (CMS's Overall rows are one per brand +
    # generic name; this would catch a file where they are not).
    key_owner: dict[str, int] = {}
    for e, _, _, _, _ in run["joined"].values():
        if key_owner.setdefault(part_d_key(e), id(e)) != id(e):
            sys.exit(f"Two Part D Overall rows share the key {part_d_key(e)!r}.")

    # Medicare negotiated prices (F3): a NADAC row whose NDC-11 starts with an NDC-9 of CMS's file
    # gets every price entry of that NDC-9; an NDC-9 no NADAC row starts with is listed, with why.
    mfp_by9, mfp_file = read_mfp(S["mfp"])
    for ndc, row in rows.items():
        e = mfp_by9.get(ndc[:9])
        if e is not None:
            row["mfp"] = mfp_block(e, S["mfp"], ndc)
    nadac9 = {ndc[:9] for ndc in rows}
    drugs_in_nadac = {e["selected_drug"] for k, e in mfp_by9.items() if k in nadac9}
    mfp_without: dict[str, dict] = {}
    mfp_without_why = Counter()
    for k, e in mfp_by9.items():
        if k in nadac9:
            continue
        why = "other_ndc9_in_nadac" if e["selected_drug"] in drugs_in_nadac else "drug_not_in_nadac"
        mfp_without_why[why] += 1
        b = mfp_block(e, S["mfp"], None)
        mfp_without[k] = {"ndc9": b["ndc9"], "selected_drug": b["selected_drug"], "ingredient": b["ingredient"], "ipay": b["ipay"],
                          "ndc11s": sorted(e["ndc11"]), "reason": MFP_NO_NADAC[why], "prices": b["prices"]}

    # Medicaid dispensing fees (F4): the hand transcription, checked against the cached PDF.
    fee_header, fee_rows = read_fees(S["medicaid_fees"])
    fees = fee_entries(fee_header, fee_rows, S["medicaid_fees"])

    # N4 (decision 94): Medicaid's units and prescriptions per NDC over four quarters, and the unit
    # the rebate program counts each NDC in. The core (medicaidFill in src/core/rules.js) checks the
    # unit against NADAC's and divides; this only sums what the files say.
    sdud_use, sdud_stats = read_sdud(S["sdud"], set(rows))
    mdrp_types = read_mdrp_unit_types(S["mdrp"], set(rows), S["sdud"]["quarters"])
    for ndc, row in rows.items():
        if ndc in sdud_use:
            row["medicaid_use"] = medicaid_use_block(sdud_use[ndc], mdrp_types.get(ndc, []), S["sdud"])

    # The weekly NADAC history of every row's NDC (FX-04), from the same yearly file.
    hist = read_nadac_history(nadac_src["path"], set(rows))
    all_weeks = sorted({w for h in hist.values() for w in h})
    week_index = {w: i for i, w in enumerate(all_weeks)}
    points = {ndc: history_points(row, hist.get(ndc, {})) for ndc, row in rows.items()}
    by_name: dict[str, list] = defaultdict(list)
    for ndc, row in rows.items():
        by_name[row["name"]].append(ndc)
    series_names = {name for name, ndcs in by_name.items() if needs_series([points[n] for n in ndcs])}
    for ndc, row in rows.items():
        if points[ndc]:
            row["nadac_history"] = history_block(row, points[ndc], nadac_src, week_index if row["name"] in series_names else None, week_index)
    hist_count = {"rows": sum(1 for r in rows.values() if "nadac_history" in r),
                  "rows_with_series": sum(1 for r in rows.values() if "series" in r.get("nadac_history", {})),
                  "products_with_series": len(series_names),
                  "rows_moved_3x": sum(1 for r in rows.values() if "nadac_history" in r and
                                       Decimal(str(r["nadac_history"]["high"]["value"])) >= HISTORY_SERIES_FROM * Decimal(str(r["nadac_history"]["low"]["value"])))}

    # N5 (decision 95): each row's NADAC in the mid-year weekly file of NADAC's own file of Part D's
    # data year, and how well that one file stands in for the year.
    same_year = same_year_rows(rows, S["nadac_same_year"], pd.year)

    # FX-09: FDA's proprietary names with the nonproprietary names FDA lists under each, from the FDA
    # NDC Directory's product file only (FDA fields, no other list), so search can name the generic
    # of a brand NADAC does not price under its own name, or say a drug is not in NADAC at all.
    fda_names = fda_name_table(fda_info["product_records"])

    # N7 (decision 92): Part D's totals under the names cards and the search can show them under.
    totals, totals_count = part_d_totals(pd_csv, S["partd"], pd.year, rows.values(), fda_names)

    # D18: the Part D names with the most claims and the most spending, with whether NADAC rows
    # join them and, if not, the codes of the NADAC rows the join refused for them.
    top_names = part_d_top(pd, run, PART_D_TOP_N)

    out_rows = sorted(rows.values(), key=lambda x: (x["name"], x["ndc"]))
    paths = Counter(r.pop("_pd_path") for r in out_rows if "_pd_path" in r)
    by_code_matched = sum(1 for r in out_rows if r.pop("_pd_by_code", False))
    # Fixed key order on every row, matching the contract.
    order = ["ndc", "name", "unit", "otc", "rate_class", "explanation_codes", "carried_forward", "identity",
             "nadac", "generic_nadac", "nadac_history", "nadac_same_year", "part_d", "part_d_unmatched", "part_b", "part_b_unmatched", "mfp",
             "medicaid_use"]
    out_rows = [{k: r[k] for k in order if k in r} for r in out_rows]

    def records_of(r):
        yield r["nadac"]
        if r.get("generic_nadac"):
            yield r["generic_nadac"]
        if r.get("nadac_history"):
            yield r["nadac_history"]["low"]
            yield r["nadac_history"]["high"]
        if r.get("nadac_same_year"):
            yield r["nadac_same_year"]
        if r["part_b"]:
            for k in ("bill_units_per_package", "package_size", "package_qty"):
                yield r["part_b"][k]
        for p in r.get("mfp", {}).get("prices", ()):
            for k in ("unit_price", "price_30day"):
                if k in p:
                    yield p[k]
        for k in ("units", "prescriptions", "reimbursed"):
            if k in r.get("medicaid_use", {}):
                yield r["medicaid_use"][k]

    def table_records():
        for n in pd_names.values():
            yield n["avg_per_unit"]
            if n.get("claims"):
                yield n["claims"]
        for c in pb_codes.values():
            yield c["payment_limit"]
            yield c["coinsurance_pct"]
        for e in mfp_without.values():
            for p in e["prices"]:
                for k in ("unit_price", "price_30day"):
                    if k in p:
                        yield p[k]
        for e in fees.values():
            for k in ("fee_low", "fee_high"):
                if k in e:
                    yield e[k]
        for e in totals.values():
            for k in TOTALS_COLUMNS:
                if k in e:
                    yield e[k]

    # Every record in the file, once: row records plus the shared table records.
    by_state = Counter(rec["state"] for r in out_rows for rec in records_of(r))
    by_state.update(rec["state"] for rec in table_records())
    row_state = Counter(r["nadac"]["state"] for r in out_rows)
    n = len(out_rows)
    classes = sorted({r["rate_class"] for r in out_rows})
    pd_rows = [r for r in out_rows if r["part_d"]]
    pb_rows = [r for r in out_rows if r["part_b"]]
    mfp_rows = [r for r in out_rows if "mfp" in r]
    counts = {
        "rows": n,
        "rows_by_state": dict(sorted(row_state.items())),
        "records_by_state": dict(sorted(by_state.items())),
        "distinct_names": len({r["name"] for r in out_rows}),
        "identity_matched": sum(1 for r in out_rows if r["identity"]),
        "identity_ambiguous": sum(1 for r in out_rows if r["ndc"] in fda_info["ambiguous"]),
        # Rows whose FDA identity carries pharm_classes, and the distinct [EPC] entries among them
        # (the class pages). Ambiguous: FDA lists the package under product records whose
        # PHARM_CLASSES differ, so none is written.
        "identity_with_pharm_classes": sum(1 for r in out_rows if r["identity"] and "pharm_classes" in r["identity"]),
        "identity_pharm_classes_ambiguous": sum(1 for r in out_rows if r["ndc"] in fda_info["pharm_ambiguous"]),
        "epc_classes": len({c for r in out_rows if r["identity"] for c in r["identity"].get("pharm_classes", ()) if c.endswith(" [EPC]")}),
        "part_d_matched": len(pd_rows),
        "part_d_by_basis": dict(sorted(Counter(r["part_d"]["basis"] for r in pd_rows).items())),
        "part_d_by_join": dict(sorted(paths.items())),
        "part_d_by_rate_class": {c: {"rows": sum(1 for r in out_rows if r["rate_class"] == c),
                                     "matched": sum(1 for r in pd_rows if r["rate_class"] == c)} for c in classes},
        "part_d_otc": {"rows": sum(1 for r in out_rows if r["otc"]), "matched": sum(1 for r in pd_rows if r["otc"])},
        "part_d_outliers": sum(1 for r in pd_rows if pd_names[r["part_d"]["key"]]["outlier"] is True),
        "part_d_outlier_flag_blank": sum(1 for r in pd_rows if pd_names[r["part_d"]["key"]]["outlier"] is None),
        "part_d_multiple_routes": sum(1 for r in pd_rows if "*" in pd_names[r["part_d"]["key"]]["brand_name"]),
        # Rows with no exact FDA package match that were matched using their product code's FDA record.
        "part_d_fda_by_product_code": {"rows": by_code_rows, "matched": by_code_matched},
        # Rows with no exact FDA package match that joined a * name by name and whose route split
        # used the route of that product-code record: how many, how many kept the join because of
        # it (part_d.route_from = "fda_product"), and what happened to the others.
        "part_d_route_from_product_code": {"rows": sum(route_from_used.values()), "joined": route_from_used["joined"],
                                           "not_joined": dict(sorted((k, v) for k, v in route_from_used.items() if k != "joined"))},
        "part_d_unmatched": dict(sorted(pd_unmatched.items(), key=lambda kv: (-kv[1], kv[0]))),
        # The 2026-11 join changes (JOIN_CHANGES): rows that gain and lose a Part D figure, and the
        # Part D names they reach, with each change alone on the earlier rules and with all of them.
        "part_d_join_changes": join_changes,
        # D18: the top Part D names by claims and by spending (PART_D_TOP_N each), joined or not.
        "part_d_top": top_names,
        # FX-04: rows with a weekly history, those that carry the weekly series, and rows whose own
        # lowest and highest weekly values are HISTORY_SERIES_FROM or more apart.
        "nadac_history": hist_count,
        # N5: rows with a NADAC in the mid-year weekly file of Part D's year, and rows that file prices
        # in another unit than today's (they get none).
        "nadac_same_year": {"rows": same_year["rows"], "rows_other_unit": same_year["rows_other_unit"]},
        # FX-09: FDA proprietary names in fda_names.
        "fda_names": len(fda_names),
        # N7: names in part_d_totals, and the FDA names left out (several Overall rows under the
        # name; no spending in the data year).
        "part_d_totals": totals_count,
        "part_b_matched": len(pb_rows),
        "part_b_unit_reconciled": sum(1 for r in pb_rows if r["part_b"]["package_unit"]),
        "part_b_unit_reconciled_by": dict(sorted(Counter(pb.reconciled_by[r["ndc"]] for r in pb_rows if r["part_b"]["package_unit"]).items())),
        "part_b_unmatched": dict(sorted(pb_unmatched.items(), key=lambda kv: (-kv[1], kv[0]))),
        "part_d_names": len(pd_names),
        "part_b_codes": len(pb_codes),
        "part_b_single_labeler_codes": sum(1 for c in pb_codes.values() if len(c["labelers"]) == 1),
        "carried_forward": sum(r["carried_forward"] for r in out_rows),
        "with_generic_nadac": sum("generic_nadac" in r for r in out_rows),
        "rejected": len(rejected),
        "duplicate_ndcs": duplicates,
        # Medicare negotiated prices: the file's rows, the rows that end before they start, its NDC-9s
        # (and the NDC-9s whose every row is void), the NADAC rows and descriptions that carry an mfp
        # block, the NDC-9s they reach, those whose own NDC-11 is listed, and the NDC-9s no NADAC row has.
        "mfp_file_rows": mfp_file["file_rows"],
        "mfp_file_void_rows": mfp_file["void_rows"],
        "mfp_file_undated_rows": mfp_file["undated_rows"],
        "mfp_ndc9": mfp_file["ndc9"],
        "mfp_ndc9_void_only": mfp_file["ndc9_void_only"],
        "mfp_ndc9_undated_only": mfp_file["ndc9_undated_only"],
        "mfp_rows": len(mfp_rows),
        "mfp_distinct_names": len({r["name"] for r in mfp_rows}),
        "mfp_ndc9_joined": len({r["ndc"][:9] for r in mfp_rows}),
        "mfp_rows_ndc11_listed": sum(1 for r in mfp_rows if r["mfp"]["ndc11_listed"]),
        "mfp_without_nadac": len(mfp_without),
        "mfp_without_nadac_by_reason": dict(sorted(mfp_without_why.items())),
        # The state fee table: entries, and entries with a dollar figure.
        "medicaid_dispensing_fees": len(fees),
        "medicaid_dispensing_fees_with_figure": sum(1 for e in fees.values() if "fee_low" in e),
        # N4: rows with State Drug Utilization Data, with units and prescriptions (not every row
        # suppressed), and by how many rebate program unit types the NDC has in the period; the file's
        # own rows, suppressed rows and NDCs, and its NDCs no NADAC row has.
        "medicaid_use": {
            "rows": sum(1 for r in out_rows if "medicaid_use" in r),
            "rows_with_prescriptions": sum(1 for r in out_rows if "prescriptions" in r.get("medicaid_use", {})),
            "rows_all_suppressed": sum(1 for r in out_rows if "medicaid_use" in r and "prescriptions" not in r["medicaid_use"]),
            "rows_by_unit_types": {str(k): v for k, v in sorted(Counter(len(r["medicaid_use"]["unit_types"]) for r in out_rows if "medicaid_use" in r).items())},
            **sdud_stats,
        },
    }

    sources = {
        "nadac": source_entry("nadac", nadac_src, weeks_in_file=weeks,
                              history={"weeks": all_weeks, "series_from": num(HISTORY_SERIES_FROM),
                                       "series_columns": ["first week index", "last week index", "NADAC per unit"],
                                       "weekly_columns": ["first week index", "last week index", "NADAC per unit", "effective date"]}),
        "fda_ndc": source_entry("fda_ndc", S["fda_ndc"], products=fda_info["products"], packages=fda_info["packages"]),
        "partd": source_entry("partd", S["partd"], data_year=pd.year,
                              maker_columns=["Mftr_Name", f"Tot_Clms_{pd.year}", f"Avg_Spnd_Per_Dsg_Unt_Wghtd_{pd.year}"],
                              totals_columns=["data year", "Tot_Spndng", "Tot_Clms", "Tot_Benes"],
                              data_dictionary_url=S["partd"].get("data_dictionary_url"),
                              methodology_url=S["partd"].get("methodology_url")),
        "asp_limits": source_entry("asp_limits", S["asp_limits"], member=S["asp_limits"].get("member")),
        "asp_crosswalk": source_entry("asp_crosswalk", S["asp_crosswalk"], member=S["asp_crosswalk"].get("member")),
        "mfp": source_entry("mfp", S["mfp"], member=S["mfp"].get("member"), served_name=S["mfp"].get("served_name")),
        "medicaid_fees": source_entry("medicaid_fees", S["medicaid_fees"], quarter_ending=fee_header["quarter_ending"],
                                      effective_date=fee_header["effective_date"],
                                      transcription=FEES_CSV_NAME),
        "sdud": source_entry("sdud", S["sdud"], quarters=S["sdud"].get("quarters"), datasets=S["sdud"].get("datasets")),
        "mdrp": source_entry("mdrp", S["mdrp"], dataset_id=S["mdrp"].get("dataset_id"), newest_quarter=S["mdrp"].get("newest_quarter")),
        "nadac_same_year": source_entry("nadac_same_year", S["nadac_same_year"], **{k: v for k, v in same_year.items() if k not in ("rows", "rows_other_unit")}),
    }
    referenced_d = {r["part_d"]["key"] for r in pd_rows}
    referenced_b = {r["part_b"]["hcpcs"] for r in pb_rows}
    if referenced_d != set(pd_names) or referenced_b != set(pb_codes):
        sys.exit("A table entry is not referenced by any row, or a row points at a missing entry.")
    write_json({"schema": SCHEMA, "sources": sources, "counts": counts},
               {"part_d_names": pd_names, "part_b_codes": pb_codes, "mfp_without_nadac": mfp_without,
                "medicaid_dispensing_fees": fees, "fda_names": fda_names, "part_d_totals": totals}, out_rows)
    samples = write_samples(out_rows, pd_reasons, pb_rows, fda_raw, pd_names, pb_codes)

    age = (dt.date.fromisoformat(nadac_src["retrieved_date"]) - dt.date.fromisoformat(as_of)).days
    eff = sorted(r["nadac"]["effective_date"] for r in out_rows)
    pct = lambda a, b: f"{100 * a / max(b, 1):.1f}%"
    c = counts
    print(f"""
data/drugs.json  ({OUT.stat().st_size / 1e6:,.1f} MB, schema {SCHEMA})
  sources         """ + "\n                  ".join(f"{k:<14} {S[k]['file']}  sha256 {S[k]['sha256'][:12]}... (verified)" for k in SOURCE_IDS) + f"""
  as of           {as_of}  (newest of {weeks} weekly NADAC files; retrieved {nadac_src['retrieved_date']}, {age} days later)
  rows            {n:,}  (one per NDC; {c['distinct_names']:,} distinct drug descriptions)
  filed           {row_state.get(FILED, 0):,} of {n:,} rows ({pct(row_state.get(FILED, 0), n)})
  price records   {sum(by_state.values()):,}  {dict(sorted(by_state.items()))}
  generic NADAC   {c['with_generic_nadac']:,} brand rows also carry their generic's NADAC
  carried fwd     {c['carried_forward']:,} rows not re-surveyed this cycle (explanation code 4)
  effective dates {eff[0]} .. {eff[-1]}
  rejected        {c['rejected']}   duplicates {c['duplicate_ndcs']}
  identity        {c['identity_matched']:,} of {n:,} rows ({pct(c['identity_matched'], n)}) by exact NDC in the FDA NDC Directory; {c['identity_ambiguous']} ambiguous
  classes         {c['identity_with_pharm_classes']:,} identity rows carry FDA pharm_classes; {c['epc_classes']:,} distinct [EPC] classes; {c['identity_pharm_classes_ambiguous']} ambiguous
  Part D          {c['part_d_matched']:,} of {n:,} rows ({pct(c['part_d_matched'], n)}), data year {pd.year}; by basis {c['part_d_by_basis']}; by join {c['part_d_by_join']}
                  """ + "; ".join(f"{k} {v['matched']:,}/{v['rows']:,} ({pct(v['matched'], v['rows'])})" for k, v in c["part_d_by_rate_class"].items())
          + f"""; OTC {c['part_d_otc']['matched']}/{c['part_d_otc']['rows']}
                  outliers {c['part_d_outliers']:,}, outlier flag blank {c['part_d_outlier_flag_blank']}, multiple-route (*) names {c['part_d_multiple_routes']:,}
                  no exact FDA package: {c['part_d_fda_by_product_code']['rows']:,} rows matched with their product code's FDA record, {c['part_d_fda_by_product_code']['matched']:,} of them joined
                  * route from that record: {c['part_d_route_from_product_code']['rows']:,} rows, {c['part_d_route_from_product_code']['joined']:,} joined; not joined {c['part_d_route_from_product_code']['not_joined']}
  Part B          {c['part_b_matched']:,} rows joined through the crosswalk ({pct(c['part_b_matched'], n)}); package unit reconciled to the NADAC unit on {c['part_b_unit_reconciled']:,} {c['part_b_unit_reconciled_by']}
  tables          part_d_names {c['part_d_names']:,}; part_b_codes {c['part_b_codes']:,} ({c['part_b_single_labeler_codes']:,} with a single labeler on the crosswalk)
  Part D totals   {c['part_d_totals']}
  negotiated      {c['mfp_rows']:,} rows ({c['mfp_distinct_names']:,} descriptions) carry the prices of {c['mfp_ndc9_joined']:,} of the file's {c['mfp_ndc9']:,} NDC-9s ({c['mfp_rows_ndc11_listed']:,} rows' own NDC-11 is listed);
                  {c['mfp_without_nadac']:,} NDC-9s have no NADAC row {c['mfp_without_nadac_by_reason']}; file rows {c['mfp_file_rows']:,}, {c['mfp_file_void_rows']} end before they start ({c['mfp_ndc9_void_only']} NDC-9s only those),
                  {c['mfp_file_undated_rows']} have no start date and no price ({c['mfp_ndc9_undated_only']} NDC-9s only those)
  state fees      {c['medicaid_dispensing_fees']} entries, {c['medicaid_dispensing_fees_with_figure']} with a dollar figure (quarter ending {fee_header['quarter_ending']}, posted {fee_header['posted_date']}; {FEES_CSV.name})
  Medicaid use    {c['medicaid_use']['rows']:,} rows in State Drug Utilization Data ({c['medicaid_use']['rows_with_prescriptions']:,} with prescriptions, {c['medicaid_use']['rows_all_suppressed']:,} every row suppressed); unit types per row {c['medicaid_use']['rows_by_unit_types']}
                  file {c['medicaid_use']['file_rows']:,} rows, {c['medicaid_use']['file_suppressed_rows']:,} suppressed, {c['medicaid_use']['file_ndcs']:,} NDCs ({c['medicaid_use']['file_ndcs_not_in_nadac']:,} not in NADAC)
  same year       {c['nadac_same_year']['rows']:,} rows priced in NADAC's {same_year['data_year']} file of {same_year['mid_year_week']} ({same_year['ndcs_in_mid_year_week']:,} NDCs in it; {c['nadac_same_year']['rows_other_unit']:,} rows in another unit then);
                  that one file against the mean of all {same_year['weeks_in_file']}, over {same_year['stand_in']['ndcs']:,} NDCs in every one: median {same_year['stand_in']['median_pct']}%, 90th percentile {same_year['stand_in']['p90_pct']}%
""".rstrip())
    for why, k in c["part_d_unmatched"].items():
        print(f"    Part D unmatched  {k:>6,}  {why}")
    for ch, g in c["part_d_join_changes"].items():
        print(f"    Part D join change {ch:<28} +{g['gained']:>5,} rows ({g['gained_names']:,} names)  -{g['lost']:>4,} rows ({g['lost_names']:,} names)")
    for why, k in list(c["part_b_unmatched"].items())[:5]:
        print(f"    Part B unmatched  {k:>6,}  {why}")
    for ndc, why in rejected[:20]:
        print(f"  rejected {ndc}: {why}")
    if len(rejected) > 20:
        print(f"  ... and {len(rejected) - 20:,} more rejected rows")
    for s in samples:
        print(f"  sample          {s}")
    if age > STALE_AFTER_DAYS:
        print(f"WARNING: newest NADAC week is {age} days older than the retrieval date. The source may be stale.")
    return 0


if __name__ == "__main__":
    sys.exit(build())
