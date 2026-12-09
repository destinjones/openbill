#!/usr/bin/env python3
"""Fetch CMS's state Medicaid reimbursement table (a PDF) into tools/cache/ and check it is the
one tools/sources/medicaid_dispensing_fees.csv was transcribed from.

CMS posts the table each quarter on https://www.medicaid.gov/medicaid/prescription-drugs/state-prescription-drug-resources:
  medicaid_fees   "Medicaid Prescription Reimbursement Information by State - Quarter Ending
                  <Month> <Year>", a PDF of each state plan's ingredient cost basis and
                  professional dispensing fee for fee-for-service fills. (A similarly named HTML
                  page under that address still shows September 2022; it is not used.)

The figures are not read from the PDF by any script: a person transcribes them into
tools/sources/medicaid_dispensing_fees.csv, whose header names the PDF's file name, quarter,
posting date, size and sha256. This script finds the current PDF on the page, downloads it, and
fails (exit 4) when CMS links another file or quarter, or when the file's sha256 or size is not the
one in that header: the transcription then describes an older table, and must be redone before the
next build. A PDF that fails is not kept; the cached copy and the manifest stay as they were.

The request carries OpenBill's own User-Agent (cachelib.USER_AGENT), a plain Accept header, and
nothing else: no e-mail address and no browser disguise. www.medicaid.gov sometimes refuses it
(on 2026-11-08 some requests got HTTP 403 and a later one downloaded the file). Then download the
PDF in a browser and give it to this script with --import FILE: the file is checked against the
transcription's header in the same way, then cached with the page's address as its source.
Nothing else is read from it.

Usage:
  python tools/fetch_medicaid_fees.py [--offline | --require-online] [--force]
  python tools/fetch_medicaid_fees.py --import FILE
"""

from __future__ import annotations

import csv
import hashlib
import html
import io
import os
import re
import sys
import urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cachelib  # noqa: E402
from cachelib import FetchError  # noqa: E402
from fetch_asp import _text, iter_zip_links  # noqa: E402

KEY = "medicaid_fees"
LABEL = "Medicaid dispensing fees"
TRANSCRIPTION = Path(__file__).resolve().parent / "sources" / "medicaid_dispensing_fees.csv"
PAGE = "https://www.medicaid.gov/medicaid/prescription-drugs/state-prescription-drug-resources"
PUBLISHER = "Centers for Medicare & Medicaid Services (CMS)"
# A US government work. The page and the PDF state no licence or terms for the table: see
# docs/DATA_SOURCES.md.
LICENSE = "https://www.usa.gov/government-copyright"
PAGE_ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
PAGE_LIMIT = 8 << 20  # the real page is about 0.14 MB

HREF_PDF_RE = re.compile(r'(?<![A-Za-z0-9_])href="([^"]+\.pdf)"', re.I)
LINK_TEXT_RE = re.compile(r"^Medicaid Prescription Reimbursement Information by State\b", re.I)
MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December"
QUARTER_RE = re.compile(rf"\bQuarter Ending\s+({MONTHS})\s+(\d{{4}})\b", re.I)
HEADER_RE = re.compile(r"^#\s*([a-z][a-z0-9_]*):\s*(.*?)\s*$")
HEADER_KEYS = ("source_file", "download_url", "landing_url", "title", "quarter_ending", "effective_date",
               "posted_date", "sha256", "bytes", "retrieved_date")


def read_header(path: Path | None = None) -> dict:
    """The '# key: value' lines at the top of the transcription, with the ones this script needs checked."""
    path = path or TRANSCRIPTION
    header: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.startswith("#"):
            break
        m = HEADER_RE.match(line)
        if m:
            header[m.group(1)] = m.group(2)
    missing = [k for k in HEADER_KEYS if not header.get(k)]
    if missing:
        raise FetchError(f"{path.name}: the header lacks {missing}")
    if not re.fullmatch(r"[0-9a-f]{64}", header["sha256"]) or not header["bytes"].isdigit():
        raise FetchError(f"{path.name}: the header's sha256 or bytes is malformed")
    cachelib.safe_cache_name(KEY, header["source_file"])
    cachelib.check_url(header["download_url"])
    return header


def count_rows(path: Path | None = None) -> tuple[int, int]:
    """(entries, entries with a dollar figure) in the transcription."""
    path = path or TRANSCRIPTION
    body = "".join(line for line in path.read_text(encoding="utf-8").splitlines(keepends=True) if not line.startswith("#"))
    rows = list(csv.DictReader(io.StringIO(body, newline="")))
    return len(rows), sum(1 for r in rows if r.get("fee_low"))


def find_pdf() -> dict:
    """The one reimbursement-table PDF linked from the page, with the quarter printed with it."""
    page = cachelib.get_text(PAGE, limit=PAGE_LIMIT, accept=PAGE_ACCEPT)
    found: dict[str, tuple[str, str | None]] = {}
    for href, inner, after in iter_zip_links(page, HREF_PDF_RE):
        text = _text(inner)
        if not LINK_TEXT_RE.match(text):
            continue
        url = urllib.parse.urljoin(PAGE, html.unescape(href))
        parts = urllib.parse.urlparse(url)
        if parts.query or parts.fragment:
            raise FetchError(f"the table's link {url!r} carries a query or #fragment")
        q = QUARTER_RE.search(text) or QUARTER_RE.search(_text(after.split("<a", 1)[0]))
        found.setdefault(url, (text, f"{q.group(1).title()} {q.group(2)}" if q else None))
    if len(found) != 1:
        raise FetchError(f"{PAGE} links {len(found)} reimbursement tables ({sorted(found)}); expected exactly one")
    url, (text, quarter) = next(iter(found.items()))
    return {"url": url, "link_text": text, "quarter": quarter}


def meta_for(link: dict, header: dict) -> dict:
    name = urllib.parse.unquote(urllib.parse.urlparse(link["url"]).path.rsplit("/", 1)[-1])
    if name != header["source_file"] or link["quarter"] != header["quarter_ending"]:
        raise FetchError(f"CMS now links {name} (quarter ending {link['quarter']}); {TRANSCRIPTION.name} was transcribed from "
                         f"{header['source_file']} (quarter ending {header['quarter_ending']}). Transcribe the new table and "
                         "update the file's header before the next build")
    return {
        "title": header["title"],
        "publisher": PUBLISHER,
        "license": LICENSE,
        "landing_url": PAGE,
        "download_url": link["url"],
        "file": name,
        "period": None,
        "as_of_date": header["posted_date"],
        "quarter_ending": header["quarter_ending"],
    }


def check_pdf(path: Path, header: dict) -> None:
    """The file is a PDF with the sha256 and size the transcription's header records."""
    with path.open("rb") as f:
        if f.read(5) != b"%PDF-":
            raise FetchError(f"{path.name} is not a PDF")
    size = path.stat().st_size
    digest = cachelib.sha256_file(path)
    if digest != header["sha256"] or size != int(header["bytes"]):
        raise FetchError(f"this PDF has sha256 {digest} ({size:,} bytes); {TRANSCRIPTION.name} was transcribed from "
                         f"sha256 {header['sha256']} ({int(header['bytes']):,} bytes). CMS has changed the table: "
                         "re-read it, update the transcription and its header, then build again")


REFUSED_HINT = ("www.medicaid.gov refused the request. OpenBill sends its own user agent and does not change it to get "
                "past a refusal. Download {url} in a browser, check it is the table for the quarter ending {quarter}, "
                "then run: python tools/fetch_medicaid_fees.py --import <that file>")


def import_file(src: Path, header: dict) -> int:
    """Check a PDF a person downloaded against the transcription's header and cache it."""
    if not src.is_file():
        print(f"{LABEL}: FAILED: {src} is not a file", file=sys.stderr)
        return 4
    limit = cachelib.DOWNLOAD_LIMITS[KEY]
    if src.stat().st_size > limit:
        print(f"{LABEL}: FAILED: {src.name} is over the {limit:,}-byte limit", file=sys.stderr)
        return 4
    try:
        check_pdf(src, header)
    except FetchError as e:
        print(f"{LABEL}: FAILED: {e}. Nothing was imported.", file=sys.stderr)
        return 4
    name = cachelib.safe_cache_name(KEY, header["source_file"])
    cachelib.CACHE.mkdir(parents=True, exist_ok=True)
    dest = cachelib.CACHE / name
    part = dest.with_name(dest.name + ".part")
    h = hashlib.sha256()
    try:
        with src.open("rb") as f, part.open("wb") as out:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
                out.write(chunk)
        if h.hexdigest() != header["sha256"]:
            raise FetchError("the file changed while it was copied")
    except (OSError, FetchError) as e:
        part.unlink(missing_ok=True)
        print(f"{LABEL}: FAILED: {e}. Nothing was imported.", file=sys.stderr)
        return 4
    except BaseException:
        part.unlink(missing_ok=True)
        raise
    os.replace(part, dest)
    old = cachelib.load_manifest().get(KEY)
    now = cachelib.utc_now().isoformat()
    retrieved_at = old["retrieved_at"] if old and old.get("sha256") == header["sha256"] and old.get("retrieved_at") else now
    entry = {
        "title": header["title"],
        "publisher": PUBLISHER,
        "license": LICENSE,
        "landing_url": PAGE,
        "download_url": header["download_url"],
        "file": name,
        "sha256": header["sha256"],
        "bytes": int(header["bytes"]),
        "etag": None,
        "last_modified": None,
        "retrieved_at": retrieved_at,
        "retrieved_date": retrieved_at[:10],
        "checked_at": now,
        "period": None,
        "as_of_date": header["posted_date"],
        "quarter_ending": header["quarter_ending"],
        "imported": True,
    }
    cachelib.save_entry(KEY, entry)
    if old and old.get("file") and old["file"] != name:
        cachelib._drop_superseded(old["file"])
    report(entry, f"imported from a file downloaded by hand ({src.name}); its sha256 matches the transcription")
    return 0


def report(entry: dict, happened: str) -> None:
    n, with_figure = count_rows()
    print(f"""
{LABEL}  {entry['title']}
  status          {happened}
  file            {entry['file']}  ({entry['bytes'] / 1e3:,.1f} KB)
  sha256          {entry['sha256']}  (verified; matches {TRANSCRIPTION.name})
  source          {entry['landing_url']}
  retrieved       {entry['retrieved_date']}   posted {entry.get('as_of_date')}{' (imported by hand)' if entry.get('imported') else ''}
  transcription   {n} entries, {with_figure} with a dollar figure
""".rstrip())


def main(argv: list[str] | None = None) -> int:
    ap = cachelib.arg_parser(__doc__.split("\n\n")[0])
    ap.add_argument("--import", dest="import_file", metavar="FILE", type=Path,
                    help="cache a PDF downloaded by hand, after checking it against the transcription's header")
    args = ap.parse_args(argv)
    if args.import_file and (args.offline or args.require_online or args.force):
        ap.error("--import cannot be combined with --offline, --require-online or --force")
    try:
        header = read_header()
    except (OSError, FetchError) as e:
        print(f"{LABEL}: FAILED: {e}", file=sys.stderr)
        return 4
    if args.import_file:
        return import_file(args.import_file, header)

    # Printed with a refusal of the page or of the PDF, and only then.
    cachelib.REFUSED_HINTS[KEY] = REFUSED_HINT.format(url=header["download_url"], quarter=header["quarter_ending"])
    entry, happened, code = cachelib.run_source(KEY, LABEL, lambda: meta_for(find_pdf(), header), args.offline, args.force,
                                                lambda part, meta: check_pdf(part, header))
    if code:
        return cachelib.finish(code, args)
    try:
        check_pdf(cachelib.cached_path(entry), header)
    except FetchError as e:
        print(f"{LABEL}: FAILED: {e}", file=sys.stderr)
        return cachelib.finish(4, args)
    report(entry, happened)
    return cachelib.finish(0, args)


if __name__ == "__main__":
    sys.exit(main())
