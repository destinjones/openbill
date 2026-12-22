"""Drives tools/fetch_*.py, tools/build_drugs.py, tools/check_refresh.py and
tools/reverify_spotchecks.py over the tiny files beside it, with a temporary cache and a stubbed
network: nothing is downloaded and tools/cache/ is never touched. It prints one JSON object of
what happened; tests/pipeline.test.js holds the expectations.

Usage: python -I tests/fixtures/pipeline/harness.py <tools dir> <fixtures dir>
"""

import contextlib
import copy
import csv
import datetime as dt
import email.message
import hashlib
import io
import json
import shutil
import sys
import tempfile
import urllib.error
import urllib.parse
import zipfile
from pathlib import Path

sys.dont_write_bytecode = True
TOOLS, FIX = Path(sys.argv[1]), Path(sys.argv[2])
sys.path.insert(0, str(TOOLS))

import build_drugs  # noqa: E402
import cachelib  # noqa: E402
import check_refresh  # noqa: E402
import fetch_all  # noqa: E402
import fetch_asp  # noqa: E402
import fetch_fda_ndc  # noqa: E402
import fetch_medicaid_fees  # noqa: E402
import fetch_mfp  # noqa: E402
import fetch_nadac  # noqa: E402
import fetch_nadac_year  # noqa: E402
import fetch_partd  # noqa: E402
import fetch_sdud  # noqa: E402
import reverify_spotchecks  # noqa: E402
from cachelib import FetchError  # noqa: E402

WORK = Path(tempfile.mkdtemp(prefix="openbill-pipeline-"))
out = {}
# The state-fee transcription the fetcher and the builder read: the fixture, never tools/sources/.
FEES_CSV = FIX / "medicaid_fees.csv"
fetch_medicaid_fees.TRANSCRIPTION = FEES_CSV
build_drugs.FEES_CSV = FEES_CSV


# ---------------------------------------------------------------- a temporary cache and network

class Resp:
    def __init__(self, data, headers=None, length="auto"):
        self.headers = email.message.Message()
        for k, v in (headers or {}).items():
            self.headers[k] = v
        if length == "auto":
            self.headers["Content-Length"] = str(len(data))
        elif length is not None:
            self.headers["Content-Length"] = str(length)
        self._b = io.BytesIO(data)

    def read(self, n=-1):
        return self._b.read(n)

    def geturl(self):
        return "https://www.cms.gov/x"

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def close(self):
        pass


routes = {}
sent = []  # (url, method, the headers a fetcher added) for every request


def fake_http(url, method="GET", headers=None, timeout=60):
    sent.append((url, method, dict(headers or {})))
    for prefix, answer in routes.items():
        if url == prefix or url.startswith(prefix + "?"):
            if callable(answer):
                answer = answer(url)
            if isinstance(answer, BaseException):
                raise answer
            data, head, length = (answer + ("auto",))[:3] if isinstance(answer, tuple) else (answer, {}, "auto")
            return Resp(b"" if method == "HEAD" else data, head, None if method == "HEAD" else length)
    raise FetchError(f"HTTP 404 Not Found from {url}")


REAL_HTTP = cachelib.http
cachelib.http = fake_http


def set_today(iso):
    d = dt.date.fromisoformat(iso)
    cachelib.utc_now = lambda: dt.datetime(d.year, d.month, d.day, 12, tzinfo=dt.timezone.utc)


def new_cache(name):
    d = WORK / name
    d.mkdir()
    cachelib.CACHE = d
    cachelib.MANIFEST = d / "manifest.json"
    build_drugs.CACHE = d
    build_drugs.MANIFEST = d / "manifest.json"
    build_drugs.OUT = d / "drugs.json"
    cachelib.FELL_BACK.clear()
    routes.clear()
    return d


class Captured(io.StringIO):
    """Stands in for sys.stdout, which the tools reconfigure to UTF-8."""

    def reconfigure(self, **kw):
        pass


def run(fn, *args):
    """Call fn, capture what it prints; a SystemExit becomes its code and message."""
    so, se = Captured(), Captured()
    code = None
    with contextlib.redirect_stdout(so), contextlib.redirect_stderr(se):
        try:
            code = fn(*args)
        except SystemExit as e:
            code = e.code if isinstance(e.code, int) else 1
            if not isinstance(e.code, int):
                print(e.code, file=sys.stderr)
    return {"code": code, "out": so.getvalue(), "err": se.getvalue()}


def refused(fn, *args):
    try:
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            fn(*args)
    except FetchError as e:
        return str(e)
    return None


def raised(fn, *args):
    """The exception type name and message fn raises, or None."""
    try:
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            fn(*args)
    except BaseException as e:  # noqa: BLE001
        return {"type": type(e).__name__, "message": str(e)}
    return None


def zip_bytes(members):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in members.items():
            z.writestr(name, data)
    return b.getvalue()


def text(name):
    return (FIX / name).read_text(encoding="utf-8")


def crlf(name):
    return text(name).replace("\n", "\r\n").encode("cp1252")


FDA_ZIP = zip_bytes({"product.txt": crlf("product.txt"), "package.txt": crlf("package.txt")})
LIMITS_MEMBER = "section 508 version of October 2026 Medicare Part B Payment Limit File 091626.csv"
XWALK_MEMBER = "section 508 version of October 2026 ASP NDC-HCPCS Crosswalk 091126.csv"
LIMITS_ZIP = zip_bytes({LIMITS_MEMBER: text("asp_limits.csv").encode("cp1252")})
XWALK_ZIP = zip_bytes({XWALK_MEMBER: text("asp_crosswalk.csv").encode("cp1252")})
PAGE = text("asp_page.html")
LIMITS_URL = "https://www.cms.gov/files/zip/october-2026-medicare-part-b-payment-limit-files-final.zip"
XWALK_URL = "https://www.cms.gov/files/zip/october-2026-ndc-hcpcs-crosswalk-final.zip"

# ---------------------------------------------------------------- NADAC discovery

NADAC_SEARCH = fetch_nadac.API + "/search"
NADAC_CSV_URL = "https://download.medicaid.gov/data/nadac-fixture-10-14-2026.csv"


def nadac_item(ident):
    return fetch_nadac.API + f"/metastore/schemas/dataset/items/{ident}"


def nadac_routes(extra_results=(), csv_bytes=None, etag='"a"'):
    results = [
        {"title": "NADAC (National Average Drug Acquisition Cost) 2025", "identifier": "d2025"},
        {"title": "NADAC (National Average Drug Acquisition Cost) 2026", "identifier": "d2026"},
        {"title": "First Time NADAC Rates", "identifier": "first"},
        {"title": "NADAC Comparison", "identifier": "comparison"},
        *extra_results,
    ]
    routes[NADAC_SEARCH] = json.dumps({"results": results}).encode()
    for r in results:
        routes[nadac_item(r["identifier"])] = json.dumps({
            "title": r["title"],
            "distribution": [{"data": {"format": "csv", "downloadURL": NADAC_CSV_URL.replace("10-14-2026", r["identifier"])}}],
            "publisher": {"data": {"name": "data.medicaid.gov"}},
        }).encode()
    data = (csv_bytes if csv_bytes is not None else text("nadac.csv").encode())
    routes[NADAC_CSV_URL.replace("10-14-2026", "d2026")] = (data, {"ETag": etag})


new_cache("nadac_year")
nadac_routes()
out["nadac_year_title"] = fetch_nadac.find_current_dataset()["title"]
new_cache("nadac_retitled")
nadac_routes([{"title": "National Average Drug Acquisition Cost (NADAC) 2027", "identifier": "d2027"}])
out["nadac_retitled_year"] = fetch_nadac.find_current_dataset()["year"]
new_cache("nadac_two")
nadac_routes([{"title": "NADAC 2026", "identifier": "other"}])
out["nadac_two_for_a_year"] = refused(fetch_nadac.find_current_dataset)
# The other NADAC datasets with a year in their titles are still not the weekly one (R10).
new_cache("nadac_lookalikes")
nadac_routes([{"title": "NADAC Comparison 2026", "identifier": "cmp2026"}, {"title": "First Time NADAC Rates 2026", "identifier": "first2026"}])
out["nadac_lookalike_titles"] = refused(fetch_nadac.find_current_dataset) or fetch_nadac.find_current_dataset()["title"]
new_cache("nadac_maintenance")
routes[NADAC_SEARCH] = json.dumps({"error": "maintenance"}).encode()
r = run(fetch_nadac.main, [])
out["nadac_maintenance"] = {"code": r["code"], "err": r["err"]}
new_cache("nadac_not_json")
routes[NADAC_SEARCH] = b"<html>503 Backend fetch failed</html>"
r = run(fetch_nadac.main, [])
out["nadac_not_json"] = {"code": r["code"], "err": r["err"]}

# ---------------------------------------------------------------- NADAC fetch: flow and refusals

set_today("2026-10-16")
d = new_cache("nadac_flow")
nadac_routes()
r = run(fetch_nadac.main, [])
entry = cachelib.load_manifest()["nadac"]
good_file = entry["file"]
good_sha = entry["sha256"]
out["nadac_flow"] = {"code": r["code"], "as_of": entry["as_of_date"], "weeks": entry["weeks_in_file"], "file": entry["file"], "retrieved": entry["retrieved_date"]}
# Same ETag: not downloaded again. A changed ETag: downloaded.
downloads = []
real_download = cachelib._download
cachelib._download = lambda *a, **k: (downloads.append(a[0]), real_download(*a, **k))[1]
r = run(fetch_nadac.main, [])
out["nadac_unchanged"] = {"code": r["code"], "downloads": len(downloads), "said": "unchanged on server" in r["out"]}
downloads.clear()
nadac_routes(etag='"b"')
r = run(fetch_nadac.main, [])
out["nadac_new_etag"] = {"code": r["code"], "downloads": len(downloads)}
cachelib._download = real_download

# Nothing in the cache checks out: exit 3, and the bytes are never silently replaced.
good_bytes = (d / good_file).read_bytes()
(d / good_file).write_bytes(good_bytes.replace(b"5.52114", b"9.52114"))
r = run(fetch_nadac.main, ["--offline"])
out["nadac_hash_mismatch"] = {"code": r["code"], "err": r["err"]}
out["verify_hash_mismatch"] = raised(cachelib.verify, cachelib.load_manifest()["nadac"])
(d / good_file).write_bytes(good_bytes)

# A malformed new file under next week's name: exit 4, the old file and the manifest stay, and
# --offline still works (INFRA-15).
manifest_before = cachelib.MANIFEST.read_text(encoding="utf-8")
BAD_CSV = b"NDC Description,NDC,Price Per Unit,Effective Date\nFOO,00000000000,1.0,11/11/2026\n"
routes[nadac_item("d2026")] = json.dumps({
    "title": "NADAC (National Average Drug Acquisition Cost) 2026",
    "distribution": [{"data": {"format": "csv", "downloadURL": "https://download.medicaid.gov/data/nadac-fixture-11-11-2026.csv"}}],
}).encode()
routes["https://download.medicaid.gov/data/nadac-fixture-11-11-2026.csv"] = (BAD_CSV, {"ETag": '"bad"'})
r = run(fetch_nadac.main, [])
out["nadac_malformed"] = {
    "code": r["code"],
    "err": r["err"],
    "old_file_kept": (d / good_file).read_bytes() == good_bytes,
    "manifest_unchanged": cachelib.MANIFEST.read_text(encoding="utf-8") == manifest_before,
    "new_file_absent": not (d / "nadac-fixture-11-11-2026.csv").exists(),
    "no_part_left": not list(d.glob("*.part")),
    "removed_message": "removed superseded" in r["out"],
}
r = run(fetch_nadac.main, ["--offline"])
out["nadac_malformed_offline"] = r["code"]

# A good new file under next week's name does supersede the old one.
routes["https://download.medicaid.gov/data/nadac-fixture-11-11-2026.csv"] = (text("nadac.csv").replace("10/14/2026", "10/15/2026").encode(), {"ETag": '"good"'})
r = run(fetch_nadac.main, [])
out["nadac_superseded"] = {"code": r["code"], "old_gone": not (d / good_file).exists(), "said": "removed superseded" in r["out"], "as_of": cachelib.load_manifest()["nadac"]["as_of_date"]}

# An as-of date too old for a weekly file: a dataset this script did not find (INFRA-05 scenario H
# after the title check passes): exit 4 online, but not offline.
set_today("2026-10-24")
d = new_cache("nadac_age_ok")
nadac_routes()
out["nadac_age_10"] = run(fetch_nadac.main, [])["code"]
set_today("2026-10-25")
d = new_cache("nadac_age_old")
nadac_routes()
r = run(fetch_nadac.main, [])
out["nadac_age_11"] = {"code": r["code"], "err": r["err"]}
out["nadac_age_offline"] = run(fetch_nadac.main, ["--offline"])["code"]
set_today("2026-10-16")

# The header check on its own.
p = WORK / "bad_header.csv"
p.write_bytes(BAD_CSV)
out["summarise_bad_header"] = refused(fetch_nadac.summarise, p)
p.write_text(text("nadac.csv").splitlines()[0] + "\n", encoding="utf-8")
out["summarise_no_rows"] = refused(fetch_nadac.summarise, p)

# ---------------------------------------------------------------- a truncated download

d = new_cache("truncated")
routes["https://www.cms.gov/x.csv"] = (b"12345", {}, 99)
out["truncated"] = refused(cachelib._download, "https://www.cms.gov/x.csv", d / "x.csv")
out["truncated_left_nothing"] = not (d / "x.csv").exists() and not (d / "x.csv.part").exists()
routes["https://www.cms.gov/empty.csv"] = (b"", {}, None)
out["empty_download"] = refused(cachelib._download, "https://www.cms.gov/empty.csv", d / "empty.csv")

# ---------------------------------------------------------------- --require-online

DOWN = urllib.error.URLError(OSError("getaddrinfo failed"))
d = new_cache("require_online")
nadac_routes()
run(fetch_nadac.main, [])
routes[NADAC_SEARCH] = DOWN
cachelib.FELL_BACK.clear()
r = run(fetch_nadac.main, [])
out["fallback_plain"] = {"code": r["code"], "err": r["err"], "out": r["out"]}
cachelib.FELL_BACK.clear()
r = run(fetch_nadac.main, ["--require-online"])
out["fallback_required"] = {"code": r["code"], "err": r["err"]}
cachelib.FELL_BACK.clear()
out["offline_flag"] = run(fetch_nadac.main, ["--offline"])["code"]
out["offline_and_required_refused"] = run(fetch_nadac.main, ["--offline", "--require-online"])["code"]
d = new_cache("require_online_empty")
routes[NADAC_SEARCH] = DOWN
out["no_cache_no_network"] = run(fetch_nadac.main, ["--require-online"])["code"]

# A cached week older than MAX_AS_OF_AGE_DAYS, kept because the network failed, is NOT REFRESHED, not
# a dataset this script failed to find (R10).
d = new_cache("nadac_old_fallback")
nadac_routes()
run(fetch_nadac.main, [])
set_today("2026-10-30")
routes[NADAC_SEARCH] = DOWN
cachelib.FELL_BACK.clear()
r = run(fetch_nadac.main, [])
out["nadac_old_fallback"] = {"code": r["code"], "err": r["err"]}
cachelib.FELL_BACK.clear()
r = run(fetch_nadac.main, ["--require-online"])
out["nadac_old_fallback_required"] = {"code": r["code"], "err": r["err"]}
cachelib.FELL_BACK.clear()
set_today("2026-10-16")


def required_fallback(main, down):
    """A fetcher run once online, then with these URLs unreachable: plain, and with --require-online (R06)."""
    online = run(main, [])
    for url in down:
        routes[url] = DOWN
    cachelib.FELL_BACK.clear()
    plain = run(main, [])
    cachelib.FELL_BACK.clear()
    required = run(main, ["--require-online"])
    cachelib.FELL_BACK.clear()
    return {"online": online["code"], "plain": plain["code"], "code": required["code"], "err": required["err"]}

real_call = fetch_all.subprocess.call
seen_flags = []


def fake_call(codes):
    it = iter(codes)

    def call(args):
        seen_flags.append(args[3:])
        return next(it)
    return call


# One exit code per fetcher, in fetch_all.FETCHERS' order: NADAC, FDA, Part D, NADAC of Part D's
# year (N5), Part B, negotiated prices, state fees, State Drug Utilization Data.
fetch_all.subprocess.call = fake_call([0, 5, 0, 0, 5, 0, 0, 0])
r = run(fetch_all.main, [])
out["fetch_all_plain"] = {"code": r["code"], "out": r["out"], "err": r["err"], "flags": seen_flags[0]}
fetch_all.subprocess.call = fake_call([0, 5, 0, 0, 0, 0, 0, 0])
out["fetch_all_required"] = run(fetch_all.main, ["--require-online"])["code"]
fetch_all.subprocess.call = fake_call([0, 4, 0, 0, 0, 0, 0, 0])
r = run(fetch_all.main, [])
out["fetch_all_failed"] = {"code": r["code"], "out": r["out"]}
seen_flags.clear()
fetch_all.subprocess.call = fake_call([0, 0, 0, 0, 0, 0, 0, 0])
out["fetch_all_offline"] = {"code": run(fetch_all.main, ["--offline"])["code"], "flags": seen_flags[0]}
fetch_all.subprocess.call = real_call

# ---------------------------------------------------------------- NADAC of Part D's year (fetch_nadac_year, N5)

NADAC_2024 = text("nadac_2024.csv")


def ny_routes(csv_by_year):
    """The DKAN search lists NADAC 2023 to 2026; each year in csv_by_year has its CSV."""
    nadac_routes([{"title": f"NADAC (National Average Drug Acquisition Cost) {y}", "identifier": f"d{y}"} for y in (2023, 2024)])
    for y, body in csv_by_year.items():
        routes[NADAC_CSV_URL.replace("10-14-2026", f"d{y}")] = (body.encode(), {"ETag": f'"{y}"'})


def ny_run(partd_year, csv_by_year, args=None):
    """fetch_nadac_year with Part D's data year in the manifest; what it did and recorded."""
    new_cache(f"nadac_year_{partd_year}_{len(out)}")
    if partd_year is not None:
        cachelib.save_entry("partd", {**{f: None for f in cachelib.ENTRY_FIELDS}, "file": "partd.csv", "data_year": partd_year})
    ny_routes(csv_by_year)
    r = run(fetch_nadac_year.main, args or [])
    e = cachelib.load_manifest().get("nadac_same_year") or {}
    return {"code": r["code"], "err": r["err"], "out": r["out"],
            "entry": {k: e.get(k) for k in ("file", "year", "dataset_id", "as_of_date", "weeks_in_file", "mid_year_week", "title")}}


set_today("2026-12-09")
out["nadac_year_ok"] = ny_run(2024, {2024: NADAC_2024})
# Year rollover: when Part D's data year moves on, the fetcher takes that year's file.
out["nadac_year_rollover"] = ny_run(2025, {2025: NADAC_2024.replace("/2024", "/2025").replace("/2023", "/2024")})
out["nadac_year_missing_year"] = ny_run(2022, {})
out["nadac_year_no_partd"] = ny_run(None, {2024: NADAC_2024})
# The file must be all of that year, with a weekly file on or after 1 July.
out["nadac_year_other_year"] = ny_run(2024, {2024: NADAC_2024.replace("12/25/2024", "01/01/2025")})
out["nadac_year_no_july"] = ny_run(2024, {2024: "".join(l for l in NADAC_2024.splitlines(keepends=True) if "07/03/2024" not in l and "12/25/2024" not in l)})
out["nadac_year_mid_week"] = fetch_nadac_year.mid_year_week(["2024-06-26", "2024-07-03", "2024-07-10"], 2024)
# The same file, but the manifest's mid-year week is not the file's: written again, with nothing downloaded.
ny_run(2024, {2024: NADAC_2024})
cachelib.update_entry("nadac_same_year", mid_year_week="2024-07-10")
downloads.clear()
r = run(fetch_nadac_year.main, [])
out["nadac_year_mid_week_repaired"] = {"code": r["code"], "downloads": len(downloads), "mid_year_week": cachelib.load_manifest()["nadac_same_year"]["mid_year_week"]}

# ---------------------------------------------------------------- Part B: which quarter

JAN_LIMITS = '<a href="/files/zip/january-2027-medicare-part-b-payment-limit-files.zip">January 2027 Medicare Part B Payment Limit Files</a> 12/18/2026 - Final file'
JAN_XWALK = '<a href="/files/zip/january-2027-ndc-hcpcs-crosswalk.zip">January 2027 NDC-HCPCS Crosswalk</a> 12/18/2026 - Final file'
JAN_LIMITS_RENAMED = '<a href="/files/zip/january-2027-part-b-payment-limits.zip">January 2027 Part B Payment Limits</a> 12/18/2026'
JAN_XWALK_RENAMED = '<a href="/files/zip/january-2027-crosswalk.zip">January 2027 HCPCS-NDC Crosswalk</a> 12/18/2026'
JAN_NOC = '<a href="/files/zip/january-2027-noc-pricing-file.zip">January 2027 NOC Pricing File</a> 12/18/2026'


def quarter(page, today):
    """(quarter chosen, or the error) for a doctored page on a given day, and what it printed."""
    new_page = page
    routes[fetch_asp.PAGE] = new_page.encode()
    so, se = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(so), contextlib.redirect_stderr(se):
        try:
            q = fetch_asp.find_quarter(dt.date.fromisoformat(today))
            return {"quarter": list(q["quarter"]), "period": fetch_asp.quarter_period(*q["quarter"]), "said": so.getvalue(), "warned": se.getvalue()}
        except FetchError as e:
            return {"error": str(e)}


new_cache("quarters")
out["asp_live"] = quarter(PAGE, "2026-11-06")
out["asp_on_first_day"] = quarter(PAGE, "2026-10-01")
out["asp_day_before"] = quarter(PAGE, "2026-09-30")
out["asp_future_posted"] = quarter(JAN_LIMITS + JAN_XWALK + PAGE, "2026-12-20")
out["asp_future_started"] = quarter(JAN_LIMITS + JAN_XWALK + PAGE, "2027-01-01")
out["asp_half_posted"] = quarter(JAN_LIMITS + PAGE, "2026-12-20")
out["asp_half_posted_in_grace"] = quarter(JAN_LIMITS + PAGE, "2027-01-10")
out["asp_half_posted_past_grace"] = quarter(JAN_LIMITS + PAGE, "2027-01-11")
out["asp_nothing_new_in_grace"] = quarter(PAGE, "2027-01-10")
out["asp_nothing_new_past_grace"] = quarter(PAGE, "2027-01-11")
out["asp_limits_renamed"] = quarter(JAN_LIMITS_RENAMED + JAN_XWALK + PAGE, "2026-12-20")
out["asp_crosswalk_renamed"] = quarter(JAN_LIMITS + JAN_XWALK_RENAMED + PAGE, "2026-12-20")
out["asp_noc_only"] = quarter(JAN_NOC + PAGE, "2026-12-20")
# A link that matches neither pattern is a rename only for a newer quarter that is not complete (R10).
out["asp_renamed_but_complete"] = quarter(JAN_LIMITS + JAN_XWALK + JAN_LIMITS_RENAMED + PAGE, "2026-12-20")
JAN25_RENAMED = '<a href="/files/zip/january-2025-part-b-payment-limits.zip">January 2025 Part B Payment Limits</a> 12/18/2024'
out["asp_renamed_older"] = quarter(JAN25_RENAMED + PAGE, "2026-11-06")
out["asp_no_quarter"] = quarter("<html></html>", "2026-12-20")
out["asp_all_future"] = quarter(JAN_LIMITS + JAN_XWALK, "2026-12-20")

# ---------------------------------------------------------------- Part B: fetching

d = new_cache("asp_flow")
set_today("2026-10-16")
routes[fetch_asp.PAGE] = PAGE.encode()
routes[LIMITS_URL] = (LIMITS_ZIP, {"ETag": '"l"'})
routes[XWALK_URL] = (XWALK_ZIP, {"ETag": '"x"'})
r = run(fetch_asp.main, [])
m = cachelib.load_manifest()
out["asp_flow"] = {
    "code": r["code"],
    "err": r["err"],
    "limits_period": m["asp_limits"]["period"],
    "limits_member": m["asp_limits"].get("member"),
    "xwalk_quarter": m["asp_crosswalk"]["quarter"],
    "effective_in_file": m["asp_limits"].get("effective_in_file"),
    "as_of": m["asp_limits"].get("as_of_date"),
}
limits_before = (d / m["asp_limits"]["file"]).read_bytes()
manifest_before = cachelib.MANIFEST.read_text(encoding="utf-8")

# A new limits zip that says it is for another quarter (same name, so the old one must survive).
WRONG_QUARTER = zip_bytes({LIMITS_MEMBER: text("asp_limits.csv").replace("October 1, 2026 through December 31", "July 1, 2026 through September 30").encode("cp1252")})
routes[LIMITS_URL] = (WRONG_QUARTER, {"ETag": '"wrong"'})
r = run(fetch_asp.main, [])
out["asp_wrong_quarter"] = {
    "code": r["code"],
    "err": r["err"],
    "old_file_kept": (d / m["asp_limits"]["file"]).read_bytes() == limits_before,
    "manifest_unchanged": cachelib.MANIFEST.read_text(encoding="utf-8") == manifest_before,
}
# And the same check on a file already in the cache.
(d / m["asp_limits"]["file"]).write_bytes(WRONG_QUARTER)
cachelib.update_entry("asp_limits", sha256=hashlib.sha256(WRONG_QUARTER).hexdigest(), bytes=len(WRONG_QUARTER))
r = run(fetch_asp.main, ["--offline"])
out["asp_wrong_quarter_cached"] = {"code": r["code"], "err": r["err"]}

new_cache("asp_empty")
routes[fetch_asp.PAGE] = PAGE.encode()
routes[LIMITS_URL] = (zip_bytes({LIMITS_MEMBER: "\n".join(text("asp_limits.csv").splitlines()[:7]).encode("cp1252")}), {"ETag": '"e"'})
routes[XWALK_URL] = (XWALK_ZIP, {"ETag": '"x"'})
r = run(fetch_asp.main, [])
out["asp_no_rows"] = {"code": r["code"], "err": r["err"]}
new_cache("asp_bad_zip")
routes[fetch_asp.PAGE] = PAGE.encode()
routes[LIMITS_URL] = (b"this is not a zip file", {"ETag": '"z"'})
routes[XWALK_URL] = (XWALK_ZIP, {"ETag": '"x"'})
r = run(fetch_asp.main, [])
out["asp_bad_zip"] = {"code": r["code"], "err": r["err"]}


def broken_stream(z):
    """The zip with the start of its first member's compressed data overwritten: its directory reads,
    its deflate stream does not (zlib.error, R13)."""
    at = 30 + int.from_bytes(z[26:28], "little") + int.from_bytes(z[28:30], "little")
    return z[:at] + b"\xff" * 8 + z[at + 8:]


d = new_cache("asp_broken_stream")
routes[fetch_asp.PAGE] = PAGE.encode()
routes[LIMITS_URL] = (broken_stream(LIMITS_ZIP), {"ETag": '"s"'})
routes[XWALK_URL] = (XWALK_ZIP, {"ETag": '"x"'})
r = run(fetch_asp.main, [])
out["asp_broken_stream"] = {"code": r["code"], "err": r["err"]}
routes[LIMITS_URL] = (LIMITS_ZIP, {"ETag": '"l"'})
run(fetch_asp.main, [])
m = cachelib.load_manifest()["asp_limits"]
(d / m["file"]).write_bytes(broken_stream(LIMITS_ZIP))
cachelib.update_entry("asp_limits", sha256=hashlib.sha256(broken_stream(LIMITS_ZIP)).hexdigest(), bytes=len(LIMITS_ZIP))
r = run(fetch_asp.main, ["--offline"])
out["asp_broken_stream_cached"] = {"code": r["code"], "err": r["err"]}

new_cache("asp_required")
routes[fetch_asp.PAGE] = PAGE.encode()
routes[LIMITS_URL] = (LIMITS_ZIP, {"ETag": '"l"'})
routes[XWALK_URL] = (XWALK_ZIP, {"ETag": '"x"'})
out["asp_required"] = required_fallback(fetch_asp.main, [fetch_asp.PAGE])

# ---------------------------------------------------------------- Part D

PARTD_CSV_2023 = "https://data.cms.gov/sites/default/files/2025-06/x/DSD_PTD_RY25_P04_V10_DY23_BGM.csv"
PARTD_CSV_2024 = "https://data.cms.gov/sites/default/files/2026-06/y/DSD_PTD_RY26_P04_V10_DY24_BGM.csv"
LANDING = {"accessURL": "https://data.cms.gov/summary-statistics-on-use-and-payments/medicare-medicaid-spending-by-drug/medicare-part-d-spending-by-drug"}


def temporal(y):
    return [{"@type": "PeriodOfTime", "startDate": f"{y}-01-01", "endDate": f"{y}-12-31"}]


def dataset(title, year, url, extra=()):
    return {
        "title": title,
        "identifier": "https://data.cms.gov/data-api/v1/dataset/x/data-viewer",
        "landingPage": LANDING,
        "publisher": {"name": "Centers for Medicare & Medicaid Services"},
        "temporal": temporal(year),
        "distribution": [
            {"title": title, "format": "CSV", "mediaType": "text/csv", "downloadURL": url, "temporal": temporal(year), "modified": f"{year + 2}-06-25"},
            {"title": title, "format": "API", "description": "latest", "accessURL": "https://data.cms.gov/data-api/v1/dataset/7e0b4365-fd63-4a29-8f5e-e0ac9f66a81b/data",
             "resourcesAPI": "https://data.cms.gov/data-api/v1/dataset-resources/r", "temporal": temporal(year)},
            *extra,
        ],
    }


PARTD = dataset("Medicare Part D Spending by Drug : 2024-01-01", 2024, PARTD_CSV_2024)
PARTD_OLD = dataset("Medicare Part D Spending by Drug : 2023-01-01", 2023, PARTD_CSV_2023)
OTHERS = [
    dataset("Medicare Quarterly Part D Spending by Drug : 2026-01-01", 2026, "https://data.cms.gov/q.csv"),
    dataset("Medicare Part D Prescribers - by Provider and Drug : 2025-12-01", 2025, "https://data.cms.gov/p.csv"),
    dataset("Medicare Part B Spending by Drug : 2025-01-01", 2025, "https://data.cms.gov/b.csv"),
    dataset("Medicaid Spending by Drug : 2025-01-01", 2025, "https://data.cms.gov/m.csv"),
]


def catalog(*datasets):
    routes[fetch_partd.CATALOG] = json.dumps({"dataset": list(datasets)}).encode()
    routes["https://data.cms.gov/data-api/v1/dataset-resources/r"] = json.dumps({"data": [
        {"name": "Data Dictionary", "downloadURL": "https://data.cms.gov/dict.pdf"},
        {"name": "Methodology", "downloadURL": "https://data.cms.gov/meth.pdf"},
    ]}).encode()


def partd_try():
    try:
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            m = fetch_partd.resolve()
        return {"period": m["period"], "year": m["data_year"], "file": m["file"]}
    except FetchError as e:
        return {"error": str(e)}


new_cache("partd_pick")
catalog(PARTD_OLD, PARTD, *OTHERS)
out["partd_newest"] = partd_try()
newer = dataset("Medicare Part D Spending by Drug : 2025-01-01", 2025, "https://data.cms.gov/sites/default/files/2027-06/z/DSD_PTD_RY27_P04_V10_DY25_BGM.csv")
catalog(PARTD_OLD, PARTD, newer)
out["partd_next_year"] = partd_try()
retitled = dataset("Medicare Part D Drug Spending : 2025-01-01", 2025, "https://data.cms.gov/sites/default/files/2027-06/z/DSD_PTD_RY27_P04_V10_DY25_BGM.csv")
catalog(PARTD_OLD, PARTD, retitled)
out["partd_retitled"] = partd_try()
catalog({"dataset": []})
out["partd_nothing"] = partd_try()

new_cache("partd_string_temporal")
s = copy.deepcopy(PARTD)
s["temporal"] = "2024-01-01/2024-12-31"
for x in s["distribution"]:
    x["temporal"] = "2024-01-01/2024-12-31"
catalog(s)
r = run(fetch_partd.main, [])
out["partd_string_temporal"] = {"code": r["code"], "err": r["err"]}

set_today("2027-07-04")
new_cache("partd_late")
catalog(PARTD)
so = io.StringIO()
with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(so):
    fetch_partd.resolve()
out["partd_late_warning"] = so.getvalue()
set_today("2026-10-16")

d = new_cache("partd_flow")
catalog(PARTD_OLD, PARTD, *OTHERS)
routes[PARTD_CSV_2024] = (text("partd.csv").encode(), {"ETag": '"p"'})
r = run(fetch_partd.main, [])
m = cachelib.load_manifest()["partd"]
out["partd_flow"] = {"code": r["code"], "err": r["err"], "year": m["data_year"], "period": m["period"], "dictionary": m.get("data_dictionary_url")}

# The file's newest year column disagrees with the catalog's year.
p = WORK / "partd_2025.csv"
p.write_text(text("partd.csv").replace("_2024", "_2025"), encoding="utf-8")
out["partd_newer_column"] = refused(fetch_partd.summarise, p, 2023)
out["partd_missing_year"] = refused(fetch_partd.summarise, p, 2024)
p.write_text(text("partd.csv"), encoding="utf-8")
out["partd_column_ok"] = refused(fetch_partd.summarise, p, 2024)

d = new_cache("partd_bad_new")
catalog(PARTD)
routes[PARTD_CSV_2024] = (b"Brnd_Name,Gnrc_Name\nA,B\n", {"ETag": '"bad"'})
r = run(fetch_partd.main, [])
out["partd_bad_new_file"] = {"code": r["code"], "err": r["err"], "kept": not (d / "DSD_PTD_RY26_P04_V10_DY24_BGM.csv").exists()}

new_cache("partd_required")
catalog(PARTD)
routes[PARTD_CSV_2024] = (text("partd.csv").encode(), {"ETag": '"p"'})
out["partd_required"] = required_fallback(fetch_partd.main, [fetch_partd.CATALOG])

# ---------------------------------------------------------------- FDA

FDA_URL = fetch_fda_ndc.SOURCES["fda_ndc"]["download_url"]
d = new_cache("fda_flow")
routes[fetch_fda_ndc.LANDING] = f'<a href="{FDA_URL}">NDC database file</a>'.encode()
routes[FDA_URL] = (FDA_ZIP, {"ETag": '"f"', "Last-Modified": "Fri, 16 Oct 2026 08:15:39 GMT"})
r = run(fetch_fda_ndc.main, [])
m = cachelib.load_manifest()["fda_ndc"]
out["fda_flow"] = {"code": r["code"], "err": r["err"], "as_of": m["as_of_date"]}
fda_before = (d / "ndctext.zip").read_bytes()
manifest_before = cachelib.MANIFEST.read_text(encoding="utf-8")
routes[FDA_URL] = (zip_bytes({"product.txt": b"WRONG\tHEADER\r\n", "package.txt": crlf("package.txt")}), {"ETag": '"bad"'})
r = run(fetch_fda_ndc.main, [])
out["fda_bad_new_file"] = {"code": r["code"], "err": r["err"], "old_file_kept": (d / "ndctext.zip").read_bytes() == fda_before,
                           "manifest_unchanged": cachelib.MANIFEST.read_text(encoding="utf-8") == manifest_before}
new_cache("fda_landing")
routes[fetch_fda_ndc.LANDING] = b"<p>The NDC Directory has moved.</p>"
out["fda_landing_moved"] = refused(fetch_fda_ndc.resolver("fda_ndc"))

new_cache("fda_required")
routes[fetch_fda_ndc.LANDING] = f'<a href="{FDA_URL}">NDC database file</a>'.encode()
routes[FDA_URL] = (FDA_ZIP, {"ETag": '"f"', "Last-Modified": "Fri, 16 Oct 2026 08:15:39 GMT"})
out["fda_required"] = required_fallback(fetch_fda_ndc.main, [fetch_fda_ndc.LANDING])

# ---------------------------------------------------------------- Medicare negotiated prices (fetch_mfp)

# Since 2026-11-25 the page links one undated address; the server names the dated file it sends
# (Content-Disposition), and the cache keeps the address's name with the date added.
MFP_STAMP = "20261125"
MFP_STABLE = "selected-drug-list-mfp-data-file.zip"
MFP_URL = "https://www.cms.gov/files/zip/" + MFP_STABLE
MFP_SERVED = f"cms_negotiation_program_selected_drug_list_and_maximum_fair_price_data_file_{MFP_STAMP}.zip"
MFP_NAME = f"selected-drug-list-mfp-data-file-{MFP_STAMP}.zip"
MFP_MEMBER = f"CMS_Negotiation_Program_Selected_Drug_List_and_Maximum_Fair_Price_Data_File_{MFP_STAMP}.csv"
# CMS's zip holds the CSV and an Excel copy; only the CSV is read.
MFP_ZIP = zip_bytes({MFP_MEMBER: crlf("mfp.csv"), MFP_MEMBER[:-4] + ".xlsx": b"PK not read"})
MFP_LINK = (f'<p><a href="/files/zip/{MFP_STABLE}" data-entity-type="media">Selected Drug List and Negotiated Prices, also known as '
            'Maximum Fair Prices in Statute (ZIP)</a> (November 25, 2026)</p>')
MFP_EXPLAIN = '<li><a href="/files/zip/mfp-explanation-eliquis.zip">Explanation of the Negotiated Price: Eliquis (ZIP)</a></li>'
# CMS sends no ETag for this file.
MFP_HEADERS = {"Last-Modified": "Wed, 25 Nov 2026 19:42:47 GMT", "Content-Disposition": f"inline; filename={MFP_SERVED}"}


def mfp_link(stamp, date):
    """A link to the dated address CMS used until 2026-11-02."""
    name = f"cms-negotiation-program-selected-drug-list-maximum-fair-price-data-file-{stamp}.zip"
    return f'<li><a href="/files/zip/{name}">Selected Drug List and Negotiated Prices (ZIP)</a> ({date})</li>'


d = new_cache("mfp_flow")
routes[fetch_mfp.PAGE] = (MFP_EXPLAIN + MFP_LINK).encode()
routes[MFP_URL] = (MFP_ZIP, MFP_HEADERS)
r = run(fetch_mfp.main, [])
m = cachelib.load_manifest().get("mfp", {})
out["mfp_flow"] = {"code": r["code"], "err": r["err"], "out": r["out"], "file": m.get("file"), "served": m.get("served_name"), "member": m.get("member"),
                   "as_of": m.get("as_of_date"), "posted": m.get("posted_date"), "url": m.get("download_url"), "period": m.get("period")}
mfp_before = (d / MFP_NAME).read_bytes()
manifest_before = cachelib.MANIFEST.read_text(encoding="utf-8")
routes[MFP_URL] = (zip_bytes({MFP_MEMBER: crlf("mfp.csv").replace(b"NDC-9 MFP per Unit Price", b"Unit Price")}), {**MFP_HEADERS, "ETag": '"bad"'})
r = run(fetch_mfp.main, [])
out["mfp_bad_header"] = {"code": r["code"], "err": r["err"], "old_file_kept": (d / MFP_NAME).read_bytes() == mfp_before,
                         "manifest_unchanged": cachelib.MANIFEST.read_text(encoding="utf-8") == manifest_before}
routes[MFP_URL] = (zip_bytes({MFP_MEMBER.replace(MFP_STAMP, "20261026"): crlf("mfp.csv")}), {**MFP_HEADERS, "ETag": '"member"'})
r = run(fetch_mfp.main, [])
out["mfp_member_date"] = {"code": r["code"], "err": r["err"], "old_file_kept": (d / MFP_NAME).read_bytes() == mfp_before}
r = run(fetch_mfp.main, ["--offline"])
out["mfp_offline"] = {"code": r["code"], "err": r["err"], "out": r["out"]}

MFP_ROWS = [dict(zip(fetch_mfp.COLUMNS, row)) for row in list(csv.reader(io.StringIO(text("mfp.csv"))))[1:]]
ok_row = MFP_ROWS[1]
out["mfp_rows_ok"] = refused(fetch_mfp.check_rows, "m.csv", MFP_ROWS)
out["mfp_rows_bad"] = {
    "price_no_dollar": refused(fetch_mfp.check_rows, "m.csv", [{**ok_row, "NDC-9 MFP per Unit Price": "4.145072"}]),
    "one_price_blank": refused(fetch_mfp.check_rows, "m.csv", [{**ok_row, "Single MFP per 30 DES": ""}]),
    "ndc11_of_other_ndc9": refused(fetch_mfp.check_rows, "m.csv", [{**ok_row, "NDC-11": "00003-0893-21"}]),
    "date": refused(fetch_mfp.check_rows, "m.csv", [{**ok_row, "MFP Effective Date": "2026-01-01"}]),
    "no_date": refused(fetch_mfp.check_rows, "m.csv", [{**ok_row, "MFP Effective Date": ""}]),
    "no_date_price_only": refused(fetch_mfp.check_rows, "m.csv", [{**ok_row, "MFP Effective Date": "", "MFP End Date": ""}]),
    "not_a_day": refused(fetch_mfp.check_rows, "m.csv", [{**ok_row, "MFP End Date": "02/30/2026"}]),
    "hcpcs_date": refused(fetch_mfp.check_rows, "m.csv", [{**ok_row, "HCPCS MFP Effective Date": "2028-01-01"}]),
    "ipay": refused(fetch_mfp.check_rows, "m.csv", [{**ok_row, "IPAY": "26"}]),
    "no_rows": refused(fetch_mfp.check_rows, "m.csv", []),
}
UNDATED = {k: "" for k in ("MFP Effective Date", "MFP End Date", "Single MFP per 30 DES", "NDC-9 MFP per Unit Price")}
out["mfp_rows_undated_ok"] = refused(fetch_mfp.check_rows, "m.csv", [{**ok_row, **UNDATED}])
for label, page in (("none", MFP_EXPLAIN), ("two", MFP_LINK + mfp_link("20261026", "October 26, 2026")),
                    ("date_differs", mfp_link("20261102", "November 3, 2026")),
                    ("stable_no_date", MFP_LINK.replace(" (November 25, 2026)", "")),
                    ("stable_date_differs", MFP_LINK.replace("November 25", "November 26")),
                    ("stable_not_served", MFP_LINK)):
    new_cache(f"mfp_link_{label}")
    routes[fetch_mfp.PAGE] = page.encode()
    routes[MFP_URL] = (MFP_ZIP, {"Last-Modified": MFP_HEADERS["Last-Modified"]} if label == "stable_not_served" else MFP_HEADERS)
    out[f"mfp_link_{label}"] = refused(lambda: fetch_mfp.meta_for(fetch_mfp.find_file()))
new_cache("mfp_link_ok")
routes[fetch_mfp.PAGE] = (MFP_EXPLAIN + mfp_link("20261102", "November 2, 2026") + mfp_link("20261102", "November 2, 2026")).encode()
dated = fetch_mfp.meta_for(fetch_mfp.find_file())
out["mfp_link_dated"] = {k: dated.get(k) for k in ("as_of_date", "file", "served_name")}
routes[fetch_mfp.PAGE] = (MFP_EXPLAIN + MFP_LINK + MFP_LINK).encode()
routes[MFP_URL] = (MFP_ZIP, MFP_HEADERS)
out["mfp_link_twice"] = fetch_mfp.meta_for(fetch_mfp.find_file())["as_of_date"]

new_cache("mfp_required")
routes[fetch_mfp.PAGE] = (MFP_EXPLAIN + MFP_LINK).encode()
routes[MFP_URL] = (MFP_ZIP, MFP_HEADERS)
out["mfp_required"] = required_fallback(fetch_mfp.main, [fetch_mfp.PAGE])

# ---------------------------------------------------------------- state Medicaid fees (fetch_medicaid_fees)

FEES_PDF = b"%PDF-1.4\n% OpenBill pipeline fixture: not the CMS table\n%%EOF\n"
FEES_NAME = "medicaid-prescription-reimbursement-quarter-ending-sep-2026.pdf"
FEES_URL = "https://www.medicaid.gov/" + FEES_NAME
FEES_LINK = (f'<li><a href="/{FEES_NAME}" class="file">Medicaid Prescription Reimbursement Information by State - Quarter '
             'Ending September 2026</a> (PDF, 0.1 KB)</li>')
# The page still links an old HTML page of the same name; it is not a PDF, so it is not this file.
FEES_OLD_PAGE = ('<li><a href="/medicaid/prescription-drugs/state-prescription-drug-resources/drug-reimbursement-information/index.html">'
                 'Medicaid Prescription Reimbursement Information by State - Quarter Ending September 2022</a></li>')
FEES_HEADERS = {"Last-Modified": "Thu, 22 Oct 2026 13:41:35 GMT"}
FEES_PAGE_BYTES = (FEES_OLD_PAGE + FEES_LINK).encode()


def fees_sent(url):
    return [h for u, _, h in sent if u == url]


d = new_cache("fees_flow")
routes[fetch_medicaid_fees.PAGE] = FEES_PAGE_BYTES
routes[FEES_URL] = (FEES_PDF, FEES_HEADERS)
sent.clear()
r = run(fetch_medicaid_fees.main, [])
m = cachelib.load_manifest().get("medicaid_fees", {})
out["fees_flow"] = {"code": r["code"], "err": r["err"], "out": r["out"], "file": m.get("file"), "as_of": m.get("as_of_date"),
                    "quarter": m.get("quarter_ending"), "title": m.get("title"), "sha256": m.get("sha256"), "imported": m.get("imported"),
                    "page_headers": fees_sent(fetch_medicaid_fees.PAGE), "pdf_headers": fees_sent(FEES_URL)}
fees_before = (d / FEES_NAME).read_bytes()
manifest_before = cachelib.MANIFEST.read_text(encoding="utf-8")
routes[FEES_URL] = (FEES_PDF + b"% the next quarter's numbers\n", {"Last-Modified": "Thu, 21 Jan 2027 10:00:00 GMT"})
r = run(fetch_medicaid_fees.main, [])
out["fees_changed"] = {"code": r["code"], "err": r["err"], "old_file_kept": (d / FEES_NAME).read_bytes() == fees_before,
                       "manifest_unchanged": cachelib.MANIFEST.read_text(encoding="utf-8") == manifest_before}
r = run(fetch_medicaid_fees.main, ["--offline"])
out["fees_offline"] = {"code": r["code"], "err": r["err"], "out": r["out"]}

d = new_cache("fees_mismatch_first")
routes[fetch_medicaid_fees.PAGE] = FEES_PAGE_BYTES
routes[FEES_URL] = (FEES_PDF.replace(b"fixture", b"FIXTURE"), FEES_HEADERS)
r = run(fetch_medicaid_fees.main, [])
out["fees_mismatch_first"] = {"code": r["code"], "err": r["err"], "kept": (d / FEES_NAME).exists() or (d / (FEES_NAME + ".part")).exists(),
                              "manifest": "medicaid_fees" in cachelib.load_manifest()}

new_cache("fees_new_quarter")
routes[fetch_medicaid_fees.PAGE] = (FEES_OLD_PAGE + '<a href="/medicaid-prescription-reimbursement-quarter-ending-dec-2026.pdf">'
                                    'Medicaid Prescription Reimbursement Information by State - Quarter Ending December 2026</a>').encode()
r = run(fetch_medicaid_fees.main, [])
out["fees_new_quarter"] = {"code": r["code"], "err": r["err"], "manifest": "medicaid_fees" in cachelib.load_manifest()}
new_cache("fees_no_link")
routes[fetch_medicaid_fees.PAGE] = FEES_OLD_PAGE.encode()
out["fees_no_link"] = refused(fetch_medicaid_fees.find_pdf)
new_cache("fees_two_links")
routes[fetch_medicaid_fees.PAGE] = (FEES_LINK + FEES_LINK.replace(FEES_NAME, "copy-" + FEES_NAME)).encode()
out["fees_two_links"] = refused(fetch_medicaid_fees.find_pdf)

new_cache("fees_refused")
routes[fetch_medicaid_fees.PAGE] = FetchError(f"HTTP 403 Forbidden from {fetch_medicaid_fees.PAGE}")
r = run(fetch_medicaid_fees.main, [])
out["fees_refused"] = {"code": r["code"], "err": r["err"]}
new_cache("fees_pdf_refused")
routes[fetch_medicaid_fees.PAGE] = FEES_PAGE_BYTES
routes[FEES_URL] = FetchError(f"HTTP 403 Forbidden from {FEES_URL}")
sent.clear()
r = run(fetch_medicaid_fees.main, [])
out["fees_pdf_refused"] = {"code": r["code"], "err": r["err"], "asked_pdf": len(fees_sent(FEES_URL)), "manifest": "medicaid_fees" in cachelib.load_manifest()}

d = new_cache("fees_import")
hand = WORK / "downloaded-by-hand.pdf"
hand.write_bytes(FEES_PDF)
set_today("2026-11-08")
r = run(fetch_medicaid_fees.main, ["--import", str(hand)])
m = cachelib.load_manifest().get("medicaid_fees", {})
out["fees_import"] = {"code": r["code"], "err": r["err"], "out": r["out"], "imported": m.get("imported"), "file": m.get("file"),
                      "cached": (d / FEES_NAME).read_bytes() == FEES_PDF if (d / FEES_NAME).exists() else False,
                      "retrieved": m.get("retrieved_date"), "as_of": m.get("as_of_date"), "offline": run(fetch_medicaid_fees.main, ["--offline"])["code"]}
set_today("2026-11-09")
r = run(fetch_medicaid_fees.main, ["--import", str(hand)])
out["fees_import_again_keeps_date"] = cachelib.load_manifest()["medicaid_fees"]["retrieved_date"]
other = WORK / "another.pdf"
other.write_bytes(b"%PDF-1.4\nnot the table\n")
d = new_cache("fees_import_bad")
r = run(fetch_medicaid_fees.main, ["--import", str(other)])
out["fees_import_bad"] = {"code": r["code"], "err": r["err"], "kept": (d / FEES_NAME).exists(), "manifest": "medicaid_fees" in cachelib.load_manifest()}
page = WORK / "saved-page.pdf"
page.write_bytes(b"<!doctype html><title>Access Denied</title>\n")
r = run(fetch_medicaid_fees.main, ["--import", str(page)])
out["fees_import_not_pdf"] = {"code": r["code"], "err": r["err"], "kept": (d / FEES_NAME).exists(), "manifest": "medicaid_fees" in cachelib.load_manifest()}
r = run(fetch_medicaid_fees.main, ["--import", str(hand), "--offline"])
out["fees_import_with_offline"] = r["code"]
set_today("2026-10-16")

new_cache("fees_required")
routes[fetch_medicaid_fees.PAGE] = FEES_PAGE_BYTES
routes[FEES_URL] = (FEES_PDF, FEES_HEADERS)
out["fees_required"] = required_fallback(fetch_medicaid_fees.main, [fetch_medicaid_fees.PAGE])


# The real request: OpenBill's own User-Agent always, whatever a caller passes.
class Recorder:
    def __init__(self):
        self.headers = []

    def open(self, req, timeout=60):
        self.headers.append(dict(req.header_items()))
        raise urllib.error.URLError(OSError("not sent"))


rec, real_opener = Recorder(), cachelib._OPENER
cachelib._OPENER = rec
for h in ({"Accept": cachelib.DOWNLOAD_ACCEPT.get("medicaid_fees")}, {"User-Agent": "Mozilla/5.0", "Accept": "*/*"}):
    with contextlib.suppress(urllib.error.URLError):
        REAL_HTTP(FEES_URL, headers=h)
cachelib._OPENER = real_opener
out["http_headers"] = rec.headers
out["user_agent"] = cachelib.USER_AGENT

# ---------------------------------------------------------------- State Drug Utilization Data (fetch_sdud)

SD_API = fetch_sdud.API
SDUD_HEAD = ",".join(fetch_sdud.SDUD_COLUMNS)
SDUD_ROWS = list(csv.reader(io.StringIO(text("sdud.csv"))))[1:]
MDRP_ROWS = list(csv.reader(io.StringIO(text("mdrp.csv"))))[1:]
SD_DATASETS = {
    "sdud26": {"identifier": "sdud26", "title": "State Drug Utilization Data 2026", "modified": "2026-11-24T18:57:05+00:00", "year": 2026},
    "sdud25": {"identifier": "sdud25", "title": "State Drug Utilization Data 2025", "modified": "2026-11-24T16:28:32+00:00", "year": 2025},
    "sdud24": {"identifier": "sdud24", "title": "State Drug Utilization Data 2024", "modified": "2026-05-01T00:00:00+00:00", "year": 2024},
}
sd = {}  # what the fake datastore serves; each case changes a copy


def sd_reset():
    sd.clear()
    sd.update({
        "rows": [list(r) for r in SDUD_ROWS],
        "mdrp": [list(r) for r in MDRP_ROWS],
        "extra": {},  # (year, quarter) -> rows the count says but the download leaves out (negative) or adds
        "modified": {k: v["modified"] for k, v in SD_DATASETS.items()},
        "downloads": 0,
    })


def sd_conditions(url):
    q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query))
    out_ = {}
    i = 0
    while f"conditions[{i}][property]" in q:
        out_[q[f"conditions[{i}][property]"]] = (q[f"conditions[{i}][operator]"], q[f"conditions[{i}][value]"])
        i += 1
    return out_


def sd_rows_for(ident, cond):
    if ident == "mdrp1":
        op, v = cond["year"]
        assert op == ">="
        return [r for r in sd["mdrp"] if int(r[1]) >= int(v)]
    year = SD_DATASETS[ident]["year"]
    assert cond["state"] == ("=", "XX") and cond["year"] == ("=", str(year))
    # The state is not matched here, so a row of another state reaches the fetcher's own check.
    return [r for r in sd["rows"] if r[6] == str(year) and r[7] == cond["quarter"][1]]


def sd_search(url):
    q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query))["fulltext"]
    if q == "State Drug Utilization Data":
        items = [{"identifier": k, "title": v["title"]} for k, v in SD_DATASETS.items()]
        items.append({"identifier": "sdud-old", "title": "State Drug Utilization Data 2026 (old layout)"})
        return json.dumps({"total": len(items), "results": {f"dkan_dataset/{i['identifier']}": i for i in items}}).encode()
    if q == fetch_sdud.MDRP_TITLE:
        items = [{"identifier": "mdrp1", "title": fetch_sdud.MDRP_TITLE}, {"identifier": "mdrp-x", "title": fetch_sdud.MDRP_TITLE + " - Archive"}]
        return json.dumps({"total": 2, "results": items}).encode()
    return json.dumps({"total": 0, "results": []}).encode()


def sd_item(ident):
    def answer(url):
        if ident == "mdrp1":
            return json.dumps({"identifier": "mdrp1", "title": fetch_sdud.MDRP_TITLE, "modified": "2026-11-09T12:00:00+00:00", "license": "https://www.usa.gov/government-works",
                               "publisher": {"data": {"name": "data.medicaid.gov"}},
                               "distribution": [{"data": {"downloadURL": "https://download.medicaid.gov/data/drugproducts-q3-2026.csv"}}]}).encode()
        d = SD_DATASETS[ident]
        return json.dumps({"identifier": ident, "title": d["title"], "modified": sd["modified"][ident], "license": "https://www.usa.gov/publicdomain/label/1.0/",
                           "publisher": {"data": {"name": "data.medicaid.gov"}}}).encode()
    return answer


def sd_query(ident):
    def answer(url):
        cond = sd_conditions(url)
        rows = sd_rows_for(ident, cond)
        key = (cond["year"][1], cond.get("quarter", ("", ""))[1])
        return json.dumps({"count": len(rows) + max(0, sd["extra"].get(key, 0)), "results": []}).encode()
    return answer


def sd_download(ident):
    def answer(url):
        sd["downloads"] += 1
        cond = sd_conditions(url)
        rows = sd_rows_for(ident, cond)
        if ident == "mdrp1":
            props = [v for k, v in sorted(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query)) if k.startswith("properties[")]
            assert props == fetch_sdud.MDRP_PROPERTIES, props
            head = ",".join(fetch_sdud.MDRP_COLUMNS)
        else:
            head = SDUD_HEAD
            key = (cond["year"][1], cond["quarter"][1])
            if sd["extra"].get(key, 0) < 0:
                rows = rows[: sd["extra"][key]]
        body = io.StringIO()
        csv.writer(body, lineterminator="\n").writerows(rows)
        return (head + "\n" + body.getvalue()).encode()
    return answer


def sd_routes():
    routes[f"{SD_API}/search"] = sd_search
    for ident in [*SD_DATASETS, "mdrp1"]:
        routes[f"{SD_API}/metastore/schemas/dataset/items/{ident}"] = sd_item(ident)
        routes[f"{SD_API}/datastore/query/{ident}/0"] = sd_query(ident)
        routes[f"{SD_API}/datastore/query/{ident}/0/download"] = sd_download(ident)


def sd_run(args=None):
    r = run(fetch_sdud.main, args or [])
    m = cachelib.load_manifest()
    e, me = m.get("sdud") or {}, m.get("mdrp") or {}
    return {
        "code": r["code"], "out": r["out"], "err": r["err"], "downloads": sd["downloads"],
        "sdud": {k: e.get(k) for k in ("file", "quarters", "period", "as_of_date", "landing_url", "fingerprint", "datasets")},
        "mdrp": {k: me.get(k) for k in ("file", "newest_quarter", "as_of_date", "dataset_id", "period")},
        "files": sorted(p.name for p in cachelib.CACHE.iterdir() if p.name != "manifest.json"),
    }


new_cache("sdud_ok")
sd_reset()
sd_routes()
out["sdud_ok"] = sd_run()
cached = (cachelib.CACHE / "sdud-national-2025q3-2026q2.csv").read_text(encoding="utf-8").splitlines()
out["sdud_file"] = {"header": cached[0] == SDUD_HEAD, "rows": len(cached) - 1, "first_quarter": cached[1].split(",")[6:8], "last_quarter": cached[-1].split(",")[6:8]}
sd["downloads"] = 0
out["sdud_unchanged"] = sd_run()
sd["downloads"] = 0
sd["modified"]["sdud26"] = "2026-12-01T00:00:00+00:00"
out["sdud_modified"] = sd_run()
out["sdud_offline"] = sd_run(["--offline"])

# A newer quarter: the window moves on, and the rebate program file must cover it.
new_cache("sdud_next")
sd_reset()
sd_routes()
sd["rows"].append(["FFSU", "XX", "00003089421", "00003", "0894", "21", "2026", "3", "false", "ELIQUIS 5", "30", "1", "1.00", "1.00", "0.00"])
out["sdud_next"] = sd_run()

# Refusals: each leaves nothing new behind.
for label, change in (
    ("gap", lambda: sd["rows"].__setitem__(slice(None), [r for r in sd["rows"] if not (r[6] == "2026" and r[7] == "1")])),
    ("short", lambda: sd["extra"].__setitem__(("2026", "2"), -1)),
    ("state", lambda: sd["rows"].__setitem__(0, [*sd["rows"][0][:1], "CA", *sd["rows"][0][2:]])),
    ("numbers", lambda: sd["rows"].__setitem__(0, [*sd["rows"][0][:10], "12.5x", *sd["rows"][0][11:]])),
    ("suppressed_numbers", lambda: sd["rows"].__setitem__(2, [*sd["rows"][2][:10], "5", "1", *sd["rows"][2][12:]])),
    ("amount", lambda: sd["rows"].__setitem__(0, [*sd["rows"][0][:12], "32,000.00", *sd["rows"][0][13:]])),
    ("mdrp_missing_quarter", lambda: sd["mdrp"].__setitem__(slice(None), [r for r in sd["mdrp"] if (r[1], r[2]) != ("2025", "3")])),
    ("mdrp_unit", lambda: sd["mdrp"].__setitem__(0, [*sd["mdrp"][0][:3], "each"])),
):
    new_cache(f"sdud_{label}")
    sd_reset()
    sd_routes()
    change()
    out[f"sdud_refused_{label}"] = sd_run()

new_cache("sdud_two_mdrp")
sd_reset()
sd_routes()
routes[f"{SD_API}/search"] = lambda url: (sd_search(url) if "Utilization" in url else json.dumps({"results": [{"identifier": "mdrp1", "title": fetch_sdud.MDRP_TITLE}, {"identifier": "mdrp2", "title": fetch_sdud.MDRP_TITLE}]}).encode())
out["sdud_refused_two_mdrp"] = sd_run()

# Four quarters found, but a year is missing between the datasets: not four in a row.
real_count = fetch_sdud._count
have = {("2026", "2"), ("2026", "1"), ("2024", "4"), ("2024", "3")}
fetch_sdud._count = lambda ident, cond: int(tuple(v for k, _, v in cond if k != "state") in have)
out["sdud_year_gap"] = refused(fetch_sdud.newest_quarters, [{"id": "sdud26", "year": 2026}, {"id": "sdud24", "year": 2024}])
fetch_sdud._count = real_count

# An assembled file its validate() refuses is not kept, and leaves no manifest entry.
d = new_cache("assembled_refused")
routes["https://data.medicaid.gov/part.csv"] = b"a,b\n1,2\n"


def never_right(path, meta):
    raise cachelib.FetchError("the assembled file is not what it should be")


meta = {"landing_url": "https://data.medicaid.gov/x", "file": "assembled.csv", "download_url": "https://data.medicaid.gov/part.csv", "fingerprint": "1",
        "parts": [{"url": "https://data.medicaid.gov/part.csv", "label": "part 1"}]}
out["assembled_refused"] = {"why": refused(cachelib.ensure_assembled, "sdud", meta, lambda got: got[0][1], False, never_right),
                            "files": sorted(p.name for p in d.iterdir() if p.name != "manifest.json"), "entry": "sdud" in cachelib.load_manifest()}
out["assembled_kept"] = {"why": refused(cachelib.ensure_assembled, "sdud", meta, lambda got: got[0][1], False, lambda path, meta: None),
                         "files": sorted(p.name for p in d.iterdir() if p.name != "manifest.json")}

new_cache("sdud_required")
sd_reset()
sd_routes()
out["sdud_required"] = required_fallback(fetch_sdud.main, [f"{SD_API}/search"])
routes.clear()

# ---------------------------------------------------------------- build_drugs

NADAC_FILE = "nadac-national-average-drug-acquisition-cost-20261014.csv"


def seed_build(name, nadac_csv=None, as_of="2026-10-14", xwalk_period="2026-10-01/2026-12-31", mfp_csv=None, fees_pdf=None, sdud_csv=None, sdud_quarters=None, same_year_csv=None):
    d = new_cache(name)
    mfp_zip = MFP_ZIP if mfp_csv is None else zip_bytes({MFP_MEMBER: mfp_csv.replace("\n", "\r\n").encode("utf-8")})
    files = {
        "nadac": (NADAC_FILE, (nadac_csv or text("nadac.csv")).encode(), {"as_of_date": as_of, "period": None, "landing_url": "https://data.medicaid.gov/dataset/fbb83258"}),
        "fda_ndc": ("ndctext.zip", FDA_ZIP, {"as_of_date": "2026-10-16", "period": None, "landing_url": fetch_fda_ndc.LANDING}),
        "partd": ("DSD_PTD_RY26_P04_V10_DY24_BGM.csv", text("partd.csv").encode(), {"as_of_date": "2026-06-25", "period": "2024-01-01/2024-12-31", "data_year": 2024, "landing_url": LANDING["accessURL"]}),
        "asp_limits": ("october-2026-limits.zip", LIMITS_ZIP, {"as_of_date": "2026-09-17", "period": "2026-10-01/2026-12-31", "member": LIMITS_MEMBER, "landing_url": fetch_asp.PAGE}),
        "asp_crosswalk": ("october-2026-crosswalk.zip", XWALK_ZIP, {"as_of_date": "2026-09-17", "period": xwalk_period, "member": XWALK_MEMBER, "landing_url": fetch_asp.PAGE}),
        "mfp": (MFP_NAME, mfp_zip, {"as_of_date": "2026-11-25", "period": None, "member": MFP_MEMBER, "served_name": MFP_SERVED, "landing_url": fetch_mfp.PAGE}),
        "medicaid_fees": (FEES_NAME, fees_pdf or FEES_PDF, {"as_of_date": "2026-10-22", "period": None, "quarter_ending": "September 2026", "landing_url": fetch_medicaid_fees.PAGE}),
        "sdud": ("sdud-national-2025q3-2026q2.csv", (sdud_csv or text("sdud.csv")).encode(), {
            "as_of_date": "2026-11-24", "period": "2025-07-01/2026-06-30", "quarters": sdud_quarters or ["2025Q3", "2025Q4", "2026Q1", "2026Q2"],
            "datasets": [{"id": "sdud25", "title": "State Drug Utilization Data 2025", "modified": "2026-11-24T16:28:32+00:00"}],
            "landing_url": "https://data.medicaid.gov/dataset/sdud26"}),
        "mdrp": ("mdrp-unit-types-2025q1-2026q3.csv", text("mdrp.csv").encode(), {
            "as_of_date": "2026-11-09", "period": None, "dataset_id": "mdrp1", "newest_quarter": "2026Q3", "landing_url": "https://data.medicaid.gov/dataset/mdrp1"}),
        # N5 (decision 95): NADAC's file of Part D's data year.
        "nadac_same_year": ("nadac-fixture-12-25-2024.csv", (same_year_csv or text("nadac_2024.csv")).encode(), {
            "as_of_date": "2024-12-25", "period": None, "year": 2024, "weeks_in_file": 3, "mid_year_week": "2024-07-03", "landing_url": "https://data.medicaid.gov/dataset/d2024"}),
    }
    for key, (fname, data, meta) in files.items():
        (d / fname).write_bytes(data)
        cachelib.save_entry(key, {
            **{f: None for f in cachelib.ENTRY_FIELDS},
            "file": fname, "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data),
            "download_url": "https://www.cms.gov/" + fname, "title": fname, "publisher": "fixture", "license": "fixture",
            "retrieved_at": "2026-10-17T00:00:00+00:00", "retrieved_date": "2026-10-17", **meta,
        })
    return d


# The newest week, read straight, whatever the manifest says.
p = WORK / "two_weeks.csv"
p.write_text(text("nadac.csv"), encoding="utf-8")
kept, latest, weeks = build_drugs.read_nadac(p)
out["read_nadac"] = {"latest": latest, "weeks": weeks, "rows": len(kept), "weeks_kept": sorted({r["As of Date"] for r in kept})}

p = WORK / "rejects.csv"
p.write_text(text("nadac_rejects.csv"), encoding="utf-8")
raw, _, _ = build_drugs.read_nadac(p)
src = {"landing_url": "https://data.medicaid.gov/dataset/x", "file": "f.csv", "retrieved_date": "2026-10-17", "as_of_date": "2026-10-14"}
rows, rejected, dups = build_drugs.build_nadac_rows(raw, src)
out["rejects"] = {"kept": sorted(rows), "reasons": sorted(why for _, why in rejected), "duplicates": dups}
out["positive"] = [str(build_drugs.positive(x)) for x in ["0", "0.00000", "", "-1", "abc", "0.01451", "1,234.5"]]

kept, latest, weeks = build_drugs.read_nadac(WORK / "two_weeks.csv")
rows, rejected, dups = build_drugs.build_nadac_rows(kept, src)
out["carried"] = {n: rows[n]["carried_forward"] for n in ("90000000041", "90000000022", "90000000033", "00003089421")}
out["explanation_codes"] = rows["00409000925"]["explanation_codes"]
out["nadac_record"] = rows["00003089421"]["nadac"]
out["generic_record"] = {k: rows["90000000033"]["generic_nadac"].get(k) for k in ("value", "state", "effective_date", "per")}

for label, pair in (("one_percent", (1, 200)), ("over", (2, 200))):
    fake = [("n", "why")] * pair[0]
    out[f"reject_share_{label}"] = raised(build_drugs.check_reject_share, fake, pair[1])

d = seed_build("build_ok")
r = run(build_drugs.build)
out["build_ok_exit"] = {"code": r["code"], "err": r["err"]}
doc = json.loads(build_drugs.OUT.read_text(encoding="utf-8"))
by = {x["ndc"]: x for x in doc["rows"]}
out["built"] = {
    "schema": doc["schema"],
    "rows": len(doc["rows"]),
    "as_of": doc["sources"]["nadac"]["as_of_date"],
    "weeks": doc["sources"]["nadac"]["weeks_in_file"],
    "eliquis": by["00003089421"]["nadac"]["value"],
    "eliquis_state": by["00003089421"]["nadac"]["state"],
    "eliquis_file": by["00003089421"]["nadac"]["source_file"],
    "eliquis_join": by["00003089421"]["part_d"],
    "eliquis_identity": by["00003089421"]["identity"]["proprietary_name"],
    "part_d_avg": doc["part_d_names"]["Eliquis|Apixaban"]["avg_per_unit"]["value"],
    "part_d_period": doc["part_d_names"]["Eliquis|Apixaban"]["avg_per_unit"]["period"],
    "ondansetron_hcpcs": by["00409000925"]["part_b"]["hcpcs"],
    "ondansetron_units": by["00409000925"]["part_b"]["bill_units_per_package"]["value"],
    "j2405": doc["part_b_codes"]["J2405"]["payment_limit"]["value"],
    "rejected": doc["counts"]["rejected"],
    "carried": doc["counts"]["carried_forward"],
    "keys": list(doc),
}
# N4 (decision 94): each NDC's Medicaid units and prescriptions, summed over the four quarters.
out["built_sdud"] = {
    "eliquis": by["00003089421"].get("medicaid_use"),
    "ondansetron": by["00409000925"].get("medicaid_use"),
    "metformin": by["00378718505"].get("medicaid_use"),
    "not_in_file": "medicaid_use" in by["90000000022"],
    "counts": doc["counts"]["medicaid_use"],
    "sdud": {k: doc["sources"]["sdud"].get(k) for k in ("name", "source_file", "period", "as_of_date", "quarters")},
    "mdrp": {k: doc["sources"]["mdrp"].get(k) for k in ("name", "source_file", "period", "newest_quarter", "dataset_id")},
}
# N5 (decision 95): each row's NADAC in the mid-year weekly file of Part D's year, the stand-in
# measure, and every week of the current year as runs.
out["built_same_year"] = {
    "eliquis": by["00003089421"].get("nadac_same_year"),
    "humulin": {k: by["00002821501"]["nadac_same_year"][k] for k in ("value", "per", "effective_date", "as_of_date", "state", "source_file")},
    "ondansetron_other_unit": "nadac_same_year" in by["00409000925"],
    "not_in_file": "nadac_same_year" in by["90000000041"],
    "source": {k: doc["sources"]["nadac_same_year"].get(k) for k in ("name", "source_file", "data_year", "weeks_in_file", "first_week", "last_week", "mid_year_week", "ndcs_in_mid_year_week", "stand_in", "as_of_date")},
    "counts": doc["counts"]["nadac_same_year"],
    "weekly": by["00003089421"]["nadac_history"].get("weekly"),
    "weekly_columns": doc["sources"]["nadac"]["history"].get("weekly_columns"),
}
# Stage 2 data: the weekly history, the join's own reasons, the makers, FDA's names, the top names.
hist = by["00003089421"]["nadac_history"]
out["built_stage2"] = {
    "eliquis_history": {"from": hist["from"], "low": [hist["low"][k] for k in ("value", "as_of_date", "effective_date", "per", "state", "source_file")],
                        "high": [hist["high"][k] for k in ("value", "as_of_date", "effective_date", "per")], "series": "series" in hist},
    "history_weeks": doc["sources"]["nadac"]["history"]["weeks"],
    "rows_with_history": sum(1 for x in doc["rows"] if "nadac_history" in x),
    "eliquis_makers": [doc["part_d_names"]["Eliquis|Apixaban"]["makers"], doc["part_d_names"]["Eliquis|Apixaban"]["makers_skipped"]],
    "maker_columns": doc["sources"]["partd"]["maker_columns"],
    "part_d_unmatched": {x["ndc"]: x.get("part_d_unmatched") for x in doc["rows"] if x["part_d"] is None},
    "part_d_unmatched_on_joined": [x["ndc"] for x in doc["rows"] if x["part_d"] is not None and "part_d_unmatched" in x],
    "part_b_unmatched": {x["ndc"]: x.get("part_b_unmatched") for x in doc["rows"]},
    "fda_names": doc["fda_names"],
    "join_changes": doc["counts"]["part_d_join_changes"]["all"],
    "join_change_keys": list(doc["counts"]["part_d_join_changes"]),
    "top_by_claims": doc["counts"]["part_d_top"]["by_claims"],
}
# Stage 4 (decisions 91 and 92): the totals table, and the cut-name test on CMS's own names.
tot = doc["part_d_totals"]
el_t = tot.get("Eliquis", {})
out["built_totals"] = {
    "keys": list(tot),
    "eliquis": {k: el_t[k]["value"] for k in ("spending", "claims", "beneficiaries", "per_claim", "per_beneficiary") if k in el_t},
    "eliquis_per": {k: el_t[k].get("per") for k in ("spending", "claims", "beneficiaries", "per_claim", "per_beneficiary") if k in el_t},
    "eliquis_years": el_t.get("years"),
    "eliquis_record": el_t.get("spending"),
    "columns": doc["sources"]["partd"].get("totals_columns"),
    "count": doc["counts"].get("part_d_totals"),
}
# Decision 99: the rules that keep a total off a name it does not cover, on made-up Overall rows.
def pd_csv(brand, generic, **cols):
    r = dict.fromkeys(text("partd.csv").splitlines()[0].split(","), "")
    r.update({"Brnd_Name": brand, "Gnrc_Name": generic, "Tot_Mftr": "1", "Mftr_Name": "Overall", "Tot_Spndng_2024": "100", "Tot_Clms_2024": "20",
              "Avg_Spnd_Per_Dsg_Unt_Wghtd_2024": "2.5", "Outlier_Flag_2024": "0"})
    r.update(cols)
    return r


PD_SRC = {"landing_url": "https://data.cms.gov/x", "file": "partd.csv", "retrieved_date": "2026-10-17", "as_of_date": "2026-06-25", "period": "2024-01-01/2024-12-31", "data_year": 2024}
tot, tot_count = build_drugs.part_d_totals([
    pd_csv("Fixtizo", "Fixtizumab"), pd_csv("Fixtizo", "Fixtizumab/Hyaluronidase"),  # two Overall rows of one name
    pd_csv("Fixtol", "Fixtolol"), pd_csv("Fixtol*", "Fixtolol"),  # and a name CMS also files with a *
    pd_csv("Fixtem", "Fixtemab"), pd_csv("Fixtem *", "Fixtemab"),
    pd_csv("Fixtemp", "Fixtempril", Tot_Spndng_2024=""),
    pd_csv("Fixta  Pen", "Fixtaglutide", Outlier_Flag_2024="1"),  # two spaces, as CMS writes some names
    pd_csv("Fixtra", "Fixtramine", Outlier_Flag_2024=""),
    pd_csv("Fixtory", "Fixtorine"),
    pd_csv("Fixtory", "Fixtorine", Mftr_Name="Fixture Labs"),
    pd_csv("Unasked", "Unaskedol"),
], PD_SRC, 2024, [], dict.fromkeys(["FIXTIZO", "FIXTOL", "FIXTEM", "FIXTEMP", "FIXTA PEN", "FIXTRA", "FIXTORY"], []))
out["totals_rules"] = {"keys": {k: v["outlier"] for k, v in tot.items()}, "count": tot_count}


# Decision 99: the cut-name join (decision 91) on made-up products, straight through PartD.match().
def fda_rec(generic, brand="", form="TABLET", route="ORAL"):
    return {"NONPROPRIETARYNAME": generic, "PROPRIETARYNAME": brand, "PROPRIETARYNAMESUFFIX": "", "DOSAGEFORMNAME": form, "ROUTENAME": route, "MARKETINGCATEGORYNAME": "ANDA"}


def joined(name, fda, *overall, rate_class="G", otc=False):
    pd = build_drugs.PartD(PD_SRC, {}, rows=list(overall))
    e, basis, how, code, about = pd.match({"ndc": "90000000001", "name": name, "otc": otc, "rate_class": rate_class}, fda)
    return {"to": e and e["row"]["Brnd_Name"], "basis": basis, "how": how, "code": code, "about": about and about["row"]["Brnd_Name"]}


TRI = pd_csv("Triamterene-Hydrochlorothiazid", "Triamterene/Hydrochlorothiazid")
TRI_FDA = fda_rec("Triamterene and Hydrochlorothiazide", "Triamterene and Hydrochlorothiazide")
MULTI = pd_csv("Fixturol Complete Multi-Action", "Fixturolate")
MULTI_FDA = fda_rec("Fixturolate", "Fixturol Complete Multi-Actions")
SALT = pd_csv("Fixtamol Maleate-Dorzolamide H", "Fixtamol Maleate/Dorzolamide")
out["cut_join"] = {
    "generic": joined("TRIAMTERENE-HYDROCHLOROTHIAZIDE 37.5-25 MG TB", TRI_FDA, TRI),
    # 31 characters ending in CMS's *: the cut name and its mark. Only the brand name is cut here.
    "starred": joined("FIXTUROL COMPLETE MULTI-ACTIONS 5 MG TABLET", MULTI_FDA, {**MULTI, "Brnd_Name": "Fixturol Complete Multi-Action*"}, rate_class="B"),
    # Two Overall rows of the cut name: which one cannot be said.
    "two": joined("TRIAMTERENE-HYDROCHLOROTHIAZIDE 37.5-25 MG TB", TRI_FDA, TRI, {**TRI, "Brnd_Name": "Triamterene-Hydrochlorothiazid*"}),
    # An extended-release product beside a cut row with no release marker.
    "extended_release": joined("TRIAMTERENE-HYDROCHLOROTHIAZIDE ER 37.5-25 MG TB", {**TRI_FDA, "DOSAGEFORMNAME": "TABLET, EXTENDED RELEASE"}, TRI),
    # The cut row's own generic name is another substance.
    "other_substance": joined("TRIAMTERENE-HYDROCHLOROTHIAZIDE 37.5-25 MG TB", TRI_FDA, {**TRI, "Gnrc_Name": "Losartan/Hydrochlorothiazide"}),
    # FDA states another salt than the cut row found through NADAC's name.
    "other_salt": joined("FIXTAMOL MALEATE-DORZOLAMIDE HCL 1-1% DROPS", fda_rec("Fixtamol Tartrate and Dorzolamide Hydrochloride", form="SOLUTION/ DROPS", route="OPHTHALMIC"), SALT),
    "same_salt": joined("FIXTAMOL MALEATE-DORZOLAMIDE HCL 1-1% DROPS", fda_rec("Fixtamol Maleate and Dorzolamide Hydrochloride", form="SOLUTION/ DROPS", route="OPHTHALMIC"), SALT),
    # A trade name's row whose generic name is cut is another product's row.
    "trade_row": joined("CANDESARTAN-HYDROCHLOROTHIAZID 16-12.5 MG TAB", fda_rec("Candesartan and Hydrochlorothiazide", "Candesartan and Hydrochlorothiazide"),
                        pd_csv("Fixtacand HCT", "Candesartan/Hydrochlorothiazid")),
    # A brand joins a cut trade name only, never a row named by the generic; and never when sold without a prescription.
    "brand": joined("FIXTUROL COMPLETE MULTI-ACTIONS 5 MG TABLET", MULTI_FDA, MULTI, rate_class="B"),
    "brand_generic_row": joined("TRIAMTERENE-HYDROCHLOROTHIAZIDE 37.5-25 MG TB", TRI_FDA, TRI, rate_class="B"),
    "brand_otc": joined("FIXTUROL COMPLETE MULTI-ACTIONS 5 MG TABLET", MULTI_FDA, MULTI, rate_class="B", otc=True),
}
out["cut"] = {
    "names": [build_drugs.cut_names({"Brnd_Name": b, "Gnrc_Name": g}) for b, g in (
        ("Triamterene-Hydrochlorothiazid", "Triamterene/Hydrochlorothiazid"),
        ("Pantoprazole Sodium*", "Pantoprazole Sodium"),
        ("Amoxicillin-Clavulanate Potas*", "Amoxicillin/Potassium Clav"),
        ("Eliquis", "Apixaban"))],
    "prefix": [build_drugs.cut_prefix(c, f) for c, f in (
        ("Triamterene-Hydrochlorothiazid", "TRIAMTERENE-HYDROCHLOROTHIAZIDE"),
        ("Amoxicillin-Clavulanate Potass", "Amoxicillin and Clavulanate Potassium"),
        ("Drospirenone-Ethinyl Estradiol", "Drospirenone/Ethinyl Estradiol/Levomefolate Calcium"),
        ("Telmisartan-Hydrochlorothiazid", "TELMISARTAN-AMLODIPINE"),
        ("Bismuth/Metronid/Tetracycline", "bismuth subcitrate potassium, metronidazole, and tetracycline hydrochloride"),
        ("Triamterene-Hydrochlorothiazid", "TRIAMTERENE"),
        ("Triamterene", ""))],
    "nadac_words": [build_drugs.nadac_words(n) for n in (
        "TRIAMTERENE-HYDROCHLOROTHIAZIDE 37.5-25 MG TB", "BUTALBITAL-ACETAMINOPHEN-CAFFEINE 50-325-40 MG TABLET", "AMOXICILLIN-CLAV ER 1,000-62.5 TAB")],
}
price = lambda p: [p["effective_date"], p["end_date"], p.get("unit_price", {}).get("value"), p.get("price_30day", {}).get("value")]  # noqa: E731
el = by["00003089421"]["mfp"]
out["built_mfp"] = {
    "eliquis": {k: el[k] for k in ("ndc9", "selected_drug", "ingredient", "ipay", "ndc11_listed")},
    "eliquis_prices": [price(p) for p in el["prices"]],
    "eliquis_record": el["prices"][1]["unit_price"],
    "eliquis_30day_per": el["prices"][0]["price_30day"]["per"],
    "humulin_prices": [price(p) for p in by["00002821501"].get("mfp", {}).get("prices", [])],
    "humulin_listed": by["00002821501"].get("mfp", {}).get("ndc11_listed"),
    "rows_with_mfp": sorted(x["ndc"] for x in doc["rows"] if "mfp" in x),
    "without": {k: [e["selected_drug"], e["reason"], e["ndc11s"], [price(p) for p in e["prices"]]] for k, e in doc["mfp_without_nadac"].items()},
    "without_ipay": {k: e["ipay"] for k, e in doc["mfp_without_nadac"].items()},
    # The IPAY each price's record names: the row's own, so a renegotiated price says its year.
    "price_ipays": {k: [p["unit_price"]["reason"].rsplit("year ", 1)[1] if "unit_price" in p else None for p in e["prices"]]
                    for k, e in [("000030894", el), *doc["mfp_without_nadac"].items()]},
    "counts": {k: v for k, v in doc["counts"].items() if k.startswith("mfp_")},
    "source": doc["sources"]["mfp"],
}
fees = doc["medicaid_dispensing_fees"]
out["built_fees"] = {
    "keys": list(fees),
    "ohio": [fees["Ohio"]["tiered"], fees["Ohio"]["fee_low"]["value"], fees["Ohio"]["fee_high"]["value"], fees["Ohio"]["page"]],
    "kansas": [fees["Kansas"]["tiered"], fees["Kansas"]["fee_low"]["value"], fees["Kansas"]["fee_high"]["value"], fees["Kansas"]["note"]],
    "texas": {k: fees["Texas"].get(k) for k in ("fee_low", "fee_high", "formula", "fee_text", "tiered")},
    "record": fees["Ohio"]["fee_low"],
    "counts": {k: v for k, v in doc["counts"].items() if k.startswith("medicaid_dispensing_")},
    "source": doc["sources"]["medicaid_fees"],
}
first = build_drugs.OUT.read_bytes()
run(build_drugs.build)
out["build_deterministic"] = build_drugs.OUT.read_bytes() == first

d = seed_build("build_as_of", as_of="2026-10-07")
r = run(build_drugs.build)
out["build_as_of_mismatch"] = {"code": r["code"], "err": r["err"], "wrote": build_drugs.OUT.exists()}
d = seed_build("build_quarters", xwalk_period="2026-07-01/2026-09-30")
r = run(build_drugs.build)
out["build_quarter_mismatch"] = {"code": r["code"], "err": r["err"], "wrote": build_drugs.OUT.exists()}
d = seed_build("build_rejects", nadac_csv=text("nadac_rejects.csv"))
r = run(build_drugs.build)
out["build_reject_share"] = {"code": r["code"], "err": r["err"], "wrote": build_drugs.OUT.exists()}
d = seed_build("build_hash")
(d / "ndctext.zip").write_bytes(b"x" * len(FDA_ZIP))
r = run(build_drugs.build)
out["build_hash_mismatch"] = {"code": r["code"], "err": r["err"], "wrote": build_drugs.OUT.exists()}

# A new quarter's PDF in the cache, with the old transcription: the build will not pair them.
d = seed_build("build_fees_stale", fees_pdf=FEES_PDF.replace(b"fixture", b"next quarter"))
r = run(build_drugs.build)
out["build_fees_stale"] = {"code": r["code"], "err": r["err"], "wrote": build_drugs.OUT.exists()}
# A transcription row that contradicts itself, each in a copy of the fixture.
fees_text = text("medicaid_fees.csv")
TEXAS_FORMULA = "((Acquisition Cost + Fixed Component) divided by (1 – the percentage used to calculate the Variable Component)) - Acquisition Cost) + Delivery Incentive + Preferred Generic Incentive"
out["build_fees_bad"] = {}
for label, old, new in (("tier_flag", "Kansas,state,10.50,10.50,no,", "Kansas,state,10.50,10.50,yes,"),
                        ("one_fee", "Kansas,state,10.50,10.50,", "Kansas,state,10.50,,"),
                        ("nothing", f"Retail = NADAC,{TEXAS_FORMULA},26,", "Retail = NADAC,,26,"),
                        ("not_cents", "Kansas,state,10.50,10.50,", "Kansas,state,10.5,10.5,"),
                        ("posted", "# posted_date: 2026-10-22", "# posted_date: 2026-10-23")):
    assert fees_text.count(old) == 1, label
    bad = WORK / f"fees_{label}.csv"
    bad.write_text(fees_text.replace(old, new), encoding="utf-8")
    build_drugs.FEES_CSV = bad
    d = seed_build(f"build_fees_{label}")
    r = run(build_drugs.build)
    out["build_fees_bad"][label] = {"code": r["code"], "err": r["err"], "wrote": build_drugs.OUT.exists()}
build_drugs.FEES_CSV = FEES_CSV
mfp_lines = text("mfp.csv").splitlines(keepends=True)
# Two prices of one NDC-9 on the same day, and one of a row's two prices blank: refused, never picked.
# A row with no start date but a price, and the same price and dates under two IPAYs: refused too.
for label, extra in (("overlap", "2026,ELIQUIS; ELIQUIS SPRINKLE,APIXABAN,00003-0894,00003-0894-41,,,07/01/2026,12/31/2026,$240.00,$4.300000,,,,,11/25/2025,Recalc,x\n"),
                     ("one_blank", "2026,ELIQUIS; ELIQUIS SPRINKLE,APIXABAN,00003-0894,00003-0894-41,,,01/01/2026,12/31/2026,,$4.145072,,,,,11/25/2025,Recalc,x\n"),
                     ("two_names", "2026,APIXABAN FIXTURE,APIXABAN,00003-0894,00003-0894-41,,,01/01/2026,12/31/2026,$231.00,$4.145072,,,,,11/25/2025,New NDC,x\n"),
                     ("undated_price", "2028,XELJANZ; XELJANZ XR,TOFACITINIB,00069-1001,00069-1001-02,,,,,$100.00,$1.000000,,,,,11/23/2026,x,x\n"),
                     ("two_ipays_same", "2028,ELIQUIS; ELIQUIS SPRINKLE,APIXABAN,00003-0894,00003-0894-41,,,01/01/2026,12/31/2026,$231.00,$4.145072,,,,,11/23/2026,x,x\n")):
    d = seed_build(f"build_mfp_{label}", mfp_csv="".join(mfp_lines) + extra)
    r = run(build_drugs.build)
    out[f"build_mfp_{label}"] = {"code": r["code"], "err": r["err"], "wrote": build_drugs.OUT.exists()}

# ---------------------------------------------------------------- check_refresh


def tiny_doc(values, rejected=0, as_of="2026-11-04", first=0):
    return {
        "sources": {"nadac": {"source_file": "n.csv", "as_of_date": as_of}},
        "counts": {"rejected": rejected},
        "rows": [{"ndc": f"{first + i:011d}", "name": f"DRUG {first + i}", "nadac": {"value": v}} for i, v in enumerate(values)],
    }


def refresh_docs(old_doc, new_doc, extra=()):
    old_path, new_path = WORK / "old.json", WORK / "new.json"
    old_path.write_text(json.dumps(old_doc), encoding="utf-8")
    new_path.write_text(json.dumps(new_doc), encoding="utf-8")
    r = run(check_refresh.main, ["--new", str(new_path), "--previous", str(old_path), *extra])
    return {"code": r["code"], "out": r["out"]}


def refresh_check(old_values, new_values, rejected=0, extra=()):
    old_path, new_path = WORK / "old.json", WORK / "new.json"
    old_path.write_text(json.dumps(tiny_doc(old_values)), encoding="utf-8")
    new_path.write_text(json.dumps(tiny_doc(new_values, rejected)), encoding="utf-8")
    r = run(check_refresh.main, ["--new", str(new_path), "--previous", str(old_path), *extra])
    return {"code": r["code"], "out": r["out"]}


BASE = [1.0] * 1000
times = lambda n, f: [x * f for x in BASE[:n]] + BASE[n:]
out["refresh_same"] = refresh_check(BASE, BASE)
out["refresh_20_movers"] = refresh_check(BASE, times(20, 100))
out["refresh_21_movers"] = refresh_check(BASE, times(21, 100))
out["refresh_21_movers_down"] = refresh_check(BASE, times(21, 0.01))
out["refresh_21_movers_accepted"] = refresh_check(BASE, times(21, 100), extra=["--accept-movers"])
out["refresh_21_at_4x"] = refresh_check(BASE, times(21, 4.9))
out["refresh_21_at_5x"] = refresh_check(BASE, times(21, 5))
out["refresh_21_at_fifth"] = refresh_check(BASE, times(21, 0.2))
out["refresh_rows_970"] = refresh_check(BASE, BASE[:970])
out["refresh_rows_969"] = refresh_check(BASE, BASE[:969])
out["refresh_rejects_5"] = refresh_check(BASE, BASE, rejected=5)
out["refresh_rejects_6"] = refresh_check(BASE, BASE, rejected=6)
out["refresh_median_up"] = refresh_check(BASE, [1.11] * 1000)
out["refresh_median_edge"] = refresh_check(BASE, [1.1] * 1000)
out["refresh_median_down"] = refresh_check(BASE, [0.89] * 1000)
out["refresh_unit_shift"] = refresh_check(BASE, [100.0] * 1000)
out["refresh_nothing_shared"] = {"problems": check_refresh.problems(check_refresh.compare(tiny_doc([]), tiny_doc([1.0])))}
summary_path = WORK / "summary.md"
refresh_check(BASE, times(21, 100), extra=["--summary", str(summary_path)])
out["refresh_summary_file"] = summary_path.read_text(encoding="utf-8")
out["refresh_movers_top"] = check_refresh.compare(tiny_doc([1.0, 1.0, 1.0]), tiny_doc([1.0, 3.0, 0.1]))["top"][0]["ndc"]

# R05: what the four checks above let through.
replaced = lambda n: {**tiny_doc(BASE[: 1000 - n]), "rows": tiny_doc(BASE[: 1000 - n])["rows"] + tiny_doc([1.0] * n, first=5000)["rows"]}
out["refresh_shared_900"] = refresh_docs(tiny_doc(BASE), replaced(100))
out["refresh_shared_899"] = refresh_docs(tiny_doc(BASE), replaced(101))
out["refresh_990_replaced"] = refresh_docs(tiny_doc(BASE), {**replaced(990), "rows": replaced(990)["rows"][:10] + [{**r, "nadac": {"value": 500.0}} for r in replaced(990)["rows"][10:]]})
out["refresh_older_week"] = refresh_docs(tiny_doc(BASE), tiny_doc(BASE, as_of="2026-10-28"))
out["refresh_no_week"] = refresh_docs(tiny_doc(BASE), {**tiny_doc(BASE), "sources": {"nadac": {"source_file": "n.csv"}}})
out["refresh_empty_week"] = refresh_docs(tiny_doc(BASE), tiny_doc(BASE, as_of=""))
out["refresh_no_counts"] = refresh_docs(tiny_doc(BASE), {k: v for k, v in tiny_doc(BASE).items() if k != "counts"})
out["refresh_shift_50"] = refresh_check(BASE, times(50, 1.5))
out["refresh_shift_51"] = refresh_check(BASE, times(51, 1.5))
out["refresh_shift_51_down"] = refresh_check(BASE, times(51, 1 / 1.5))
out["refresh_shift_51_under"] = refresh_check(BASE, times(51, 1.49))
out["refresh_shift_51_accepted"] = refresh_check(BASE, times(51, 1.5), extra=["--accept-movers"])
out["refresh_499_at_4x"] = refresh_check(BASE, times(499, 4.9))

# R13: a value that is not a positive number is a reason, in the summary, never a traceback.
bad_value = lambda v: {**tiny_doc(BASE), "rows": [{"ndc": "00000000000", "name": "DRUG 0", "nadac": {"value": v}}] + tiny_doc(BASE)["rows"][1:]}
for label, v in (("zero", 0), ("negative", -1.0), ("null", None), ("text", "n/a"), ("nan", float("nan")), ("infinite", float("inf")), ("true", True)):
    out[f"refresh_value_{label}"] = refresh_docs(tiny_doc(BASE), bad_value(v))
no_nadac = tiny_doc(BASE)
del no_nadac["rows"][0]["nadac"]
out["refresh_value_missing"] = refresh_docs(tiny_doc(BASE), no_nadac)
refresh_docs(bad_value(0), tiny_doc(BASE), extra=["--summary", str(summary_path)])
out["refresh_value_old_summary"] = summary_path.read_text(encoding="utf-8")

# ---------------------------------------------------------------- reverify_spotchecks

NADAC_DS = "fbb83258-11c7-47f5-8b18-5f8e79f7e704"
NEW_FILE = "nadac-national-average-drug-acquisition-cost-11-04-2026.csv"
CHECKS = [
    {"id": "n1", "where": "row", "ndc": "00003089421", "path": "nadac.value", "value": 5.0, "source_file": NADAC_FILE, "verified_via": "old", "verified_on": "2026-10-17", "note": "old"},
    {"id": "n2", "where": "row", "ndc": "00003089421", "path": "nadac.effective_date", "value": "2026-09-23", "source_file": NADAC_FILE, "verified_via": "old", "verified_on": "2026-10-17", "note": "old"},
    {"id": "n3", "where": "row", "ndc": "00003089421", "path": "nadac.per", "value": "EA", "source_file": NADAC_FILE, "verified_via": "old", "verified_on": "2026-10-17", "note": "old"},
    {"id": "gone", "where": "row", "ndc": "90000000099", "path": "nadac.value", "value": 1.0, "source_file": NADAC_FILE, "verified_via": "old", "verified_on": "2026-10-17", "note": "old"},
    {"id": "pd", "where": "part_d_names", "key": "Eliquis|Apixaban", "path": "avg_per_unit.value", "value": 9.5, "source_file": "OLD_PARTD.csv", "verified_via": "old", "verified_on": "2026-10-17", "note": "old"},
    {"id": "pd-current", "where": "part_d_names", "key": "Eliquis|Apixaban", "path": "claims.value", "value": 23500000, "source_file": "PARTD.csv", "verified_via": "old", "verified_on": "2026-10-17", "note": "old"},
    {"id": "join", "where": "row", "ndc": "00003089421", "path": "part_d.key", "value": "Eliquis|Apixaban", "source_file": "OLD_PARTD.csv", "verified_via": "old", "verified_on": "2026-10-17", "note": "old"},
    {"id": "limit", "where": "part_b_codes", "key": "J2405", "path": "payment_limit.value", "value": 0.084, "source_file": "old-limits.zip", "verified_via": "old", "verified_on": "2026-10-17", "note": "old"},
    {"id": "xwalk", "where": "row", "ndc": "00409000925", "path": "part_b.package_size.value", "value": 2, "source_file": "old-xwalk.zip", "verified_via": "old", "verified_on": "2026-10-17", "note": "old"},
]
RDOC = {
    "sources": {
        "nadac": {"source_file": NEW_FILE, "as_of_date": "2026-11-04", "source_url": f"https://data.medicaid.gov/dataset/{NADAC_DS}", "title": "NADAC 2026"},
        "partd": {"source_file": "PARTD.csv", "period": "2024-01-01/2024-12-31", "data_year": 2024},
        "asp_limits": {"source_file": "limits.zip"},
        "asp_crosswalk": {"source_file": "xwalk.zip"},
        "mfp": {"source_file": "mfp.zip"},
        "medicaid_fees": {"source_file": "fees.pdf"},
    },
    "part_d_names": {"Eliquis|Apixaban": {"avg_per_unit": {"value": 9.6370356894, "source_file": "PARTD.csv"}, "claims": {"value": 23500000, "source_file": "PARTD.csv"}}},
    "part_b_codes": {"J2405": {"payment_limit": {"value": 0.084, "source_file": "limits.zip"}}},
    "rows": [
        {"ndc": "00003089421", "name": "ELIQUIS 5 MG TABLET", "nadac": {"value": 5.52144, "effective_date": "2026-10-21", "per": "EA", "source_file": NEW_FILE}, "part_d": {"key": "Eliquis|Apixaban"}},
        {"ndc": "00409000925", "name": "ONDANSETRON", "nadac": {"value": 0.17718, "effective_date": "2026-10-21", "per": "ML", "source_file": NEW_FILE}, "part_b": {"package_size": {"value": 2}}},
    ],
}
NADAC_ROW = {"ndc_description": "ELIQUIS 5 MG TABLET", "ndc": "00003089421", "nadac_per_unit": "5.52144", "effective_date": "2026-10-21", "pricing_unit": "EA", "explanation_code": "1", "as_of_date": "2026-11-04"}
PARTD_ROW = {"Brnd_Name": "Eliquis", "Gnrc_Name": "Apixaban", "Mftr_Name": "Overall", "Avg_Spnd_Per_Dsg_Unt_Wghtd_2024": "9.6370356894", "Tot_Clms_2024": "23500000"}
PARTD_API = "https://data.cms.gov/data-api/v1/dataset/da5ff50b-e5da-42de-b68b-6cfac1f64f35/data"
# The 2024 dataset's first distribution has an API-shaped accessURL but is not the API (R10).
CATALOG = {"dataset": [{"title": "Medicare Part D Spending by Drug : 2023-01-01", "distribution": [
    {"format": "API", "accessURL": "https://data.cms.gov/data-api/v1/dataset/aaaaaaaa-e5da-42de-b68b-6cfac1f64f35/data", "temporal": temporal(2023)}]},
    {"title": "Medicare Part D Spending by Drug : 2024-01-01", "distribution": [
        {"format": "CSV", "accessURL": "https://data.cms.gov/data-api/v1/dataset/bbbbbbbb-e5da-42de-b68b-6cfac1f64f35/data", "temporal": temporal(2024)},
        {"format": "CSV", "downloadURL": PARTD_CSV_2024, "temporal": temporal(2024)},
        {"format": "API", "accessURL": PARTD_API, "temporal": temporal(2024)}]}]}
asked = []


reverify_spotchecks.API_WAIT_SECONDS = 0


def reverify_run(nadac_row=NADAC_ROW, partd_row=PARTD_ROW, nadac_error=None, extra=(), checks=CHECKS, partd_busy=0, nadac_rows=None, nadac_busy=0, partd_pages=None, doc=None):
    data, chk = WORK / "rdoc.json", WORK / "spot.json"
    data.write_text(json.dumps(doc or RDOC), encoding="utf-8")
    chk.write_text(json.dumps(checks, indent=2) + "\n", encoding="utf-8")
    before = chk.read_text(encoding="utf-8")
    asked.clear()
    busy = [partd_busy]
    nbusy = [nadac_busy]

    def get_json(url, timeout=120, limit=None):
        asked.append(url)
        if url == reverify_spotchecks.CMS_CATALOG:
            return CATALOG
        if url.startswith(PARTD_API):
            if busy[0] > 0:
                busy[0] -= 1
                raise FetchError(f"HTTP 503 Service Unavailable from {url}")
            if partd_pages is not None:
                n = int(url.rsplit("offset=", 1)[1]) // reverify_spotchecks.PARTD_PAGE
                return partd_pages[n] if n < len(partd_pages) else []
            if not partd_row:
                return []
            # The tool reads pages and picks the row for this brand, generic and "Overall".
            other = {"Avg_Spnd_Per_Dsg_Unt_Wghtd_2024": "1.0", "Tot_Clms_2024": "1"}
            return [partd_row, {**partd_row, **other, "Mftr_Name": "A Manufacturer"}, {**partd_row, **other, "Gnrc_Name": "Another"}]
        if nadac_error:
            raise nadac_error
        if nbusy[0] > 0:
            nbusy[0] -= 1
            raise FetchError(f"HTTP 503 Service Unavailable from {url}")
        if "90000000099" in url:
            return {"results": []}
        return {"results": nadac_rows if nadac_rows is not None else [nadac_row]}

    real = cachelib.get_json
    cachelib.get_json = get_json
    try:
        r = run(reverify_spotchecks.main, ["--data", str(data), "--checks", str(chk), *extra])
    finally:
        cachelib.get_json = real
    after = chk.read_text(encoding="utf-8")
    return {"code": r["code"], "out": r["out"], "err": r["err"], "written": after != before, "checks": {e["id"]: e for e in json.loads(after)}, "asked": list(asked)}


set_today("2026-11-06")
out["reverify_ok"] = reverify_run()
out["reverify_dry_run"] = reverify_run(extra=["--dry-run"])
out["reverify_nadac_disagrees"] = reverify_run(nadac_row={**NADAC_ROW, "nadac_per_unit": "5.52000"})
out["reverify_partd_disagrees"] = reverify_run(partd_row={**PARTD_ROW, "Avg_Spnd_Per_Dsg_Unt_Wghtd_2024": "9.7"})
out["reverify_api_down"] = reverify_run(nadac_error=urllib.error.URLError(OSError("down")))
out["reverify_api_refuses"] = reverify_run(nadac_error=FetchError("HTTP 503 Backend fetch failed from x"))
out["reverify_api_shape"] = reverify_run(nadac_error=KeyError("results"))
out["reverify_partd_busy_once"] = reverify_run(partd_busy=1)
out["reverify_partd_busy_always"] = reverify_run(partd_busy=99)
out["reverify_all"] = reverify_run(extra=["--all"], checks=[{**c, "source_file": NEW_FILE, "value": 5.52144} for c in CHECKS[:1]] + [CHECKS[5]])
out["reverify_current_untouched"] = reverify_run(checks=[{**CHECKS[0], "source_file": NEW_FILE, "value": 5.52144}])

# R10, R11, R12.
older = {**NADAC_ROW, "nadac_per_unit": "5.00000", "effective_date": "2026-09-30"}
out["reverify_newest_second"] = reverify_run(nadac_rows=[older, NADAC_ROW], checks=CHECKS[:1])
out["reverify_same_decimal"] = reverify_run(nadac_row={**NADAC_ROW, "nadac_per_unit": "5.521440"}, checks=CHECKS[:1])
out["reverify_not_in_data"] = reverify_run(checks=[{**CHECKS[0], "id": "elsewhere", "ndc": "00003089499"}])
out["reverify_nadac_busy_once"] = reverify_run(nadac_busy=1, checks=CHECKS[:1])
r = reverify_run(nadac_error=FetchError("HTTP 404 Not Found from x"), checks=CHECKS[:1])
out["reverify_nadac_404"] = {**r, "nadac_asks": sum(1 for u in r["asked"] if u.startswith(reverify_spotchecks.NADAC_API))}
reverify_spotchecks.PARTD_PAGE = 3
others = [{**PARTD_ROW, "Gnrc_Name": f"Other {i}"} for i in range(3)]
out["reverify_partd_two_pages"] = reverify_run(partd_pages=[others, [PARTD_ROW]], checks=[CHECKS[4]])
reverify_spotchecks.PARTD_PAGE = 5000
out["reverify_current_part_b"] = reverify_run(checks=[{**CHECKS[7], "id": "limit-current", "source_file": "limits.zip"}])
V4_CHECKS = [
    {"id": "mfp-old", "where": "row", "ndc": "00003089421", "path": "mfp.prices.0.unit_price.value", "value": 4.145072, "source_file": "old-mfp.zip", "verified_via": "old", "verified_on": "2026-10-17", "note": "old"},
    {"id": "mfp-without-old", "where": "mfp_without_nadac", "key": "579620007", "path": "prices.0.unit_price.value", "value": 59.130971, "source_file": "old-mfp.zip", "verified_via": "old", "verified_on": "2026-10-17", "note": "old"},
    {"id": "fee-old", "where": "medicaid_dispensing_fees", "key": "Ohio", "path": "fee_low.value", "value": 8.3, "source_file": "old-fees.pdf", "verified_via": "old", "verified_on": "2026-10-17", "note": "old"},
]
out["reverify_v4_sources"] = reverify_run(checks=V4_CHECKS, extra=["--all"])
out["reverify_v4_source_of"] = {e["id"]: reverify_spotchecks.source_of(e) for e in V4_CHECKS}

# N5 (decision 95): a same-year entry is read from NADAC's dataset of Part D's year, at its mid-year week.
SY_FILE = "nadac-national-average-drug-acquisition-cost-12-31-2025.csv"
SY_DOC = copy.deepcopy(RDOC)
SY_DOC["sources"]["nadac_same_year"] = {"source_file": SY_FILE, "as_of_date": "2025-12-31", "mid_year_week": "2025-07-02",
                                        "source_url": "https://data.medicaid.gov/dataset/d2025", "title": "NADAC 2025"}
SY_DOC["rows"][0]["nadac_same_year"] = {"value": 5.1, "effective_date": "2025-06-18", "per": "EA", "source_file": SY_FILE}
SY_CHECK = {"id": "sy", "where": "row", "ndc": "00003089421", "path": "nadac_same_year.value", "value": 4.9,
            "source_file": "nadac-national-average-drug-acquisition-cost-12-25-2024.csv", "verified_via": "old", "verified_on": "2026-12-09", "note": "old"}
SY_ROW = {**NADAC_ROW, "nadac_per_unit": "5.10000", "effective_date": "2025-06-18", "as_of_date": "2025-07-02"}
out["reverify_same_year"] = reverify_run(nadac_row=SY_ROW, checks=[SY_CHECK], doc=SY_DOC)
out["reverify_same_year_disagrees"] = reverify_run(nadac_row={**SY_ROW, "nadac_per_unit": "5.20000"}, checks=[SY_CHECK], doc=SY_DOC)
out["reverify_same_year_no_source"] = reverify_run(nadac_row=SY_ROW, checks=[SY_CHECK])
out["reverify_same_year_source_of"] = reverify_spotchecks.source_of(SY_CHECK)

# build_drugs refuses a State Drug Utilization Data file that is not four quarters of national rows.
seed_build("build_sdud_three_quarters", sdud_quarters=["2025Q4", "2026Q1", "2026Q2"])
r = run(build_drugs.build)
out["build_sdud_three_quarters"] = {"code": r["code"], "err": r["err"][-300:]}
seed_build("build_sdud_other_state", sdud_csv=text("sdud.csv").replace("FFSU,XX,00409000925", "FFSU,CA,00409000925"))
r = run(build_drugs.build)
out["build_sdud_other_state"] = {"code": r["code"], "err": r["err"][-300:]}

# N5 (decision 95), the year rollover: the same-year file must be of Part D's data year, and the
# manifest's mid-year week must be the file's.
seed_build("build_same_year_other_year", same_year_csv=text("nadac_2024.csv").replace("/2024", "/2025").replace("/2023", "/2024"))
r = run(build_drugs.build)
out["build_same_year_other_year"] = {"code": r["code"], "err": r["err"][-300:], "wrote": build_drugs.OUT.exists()}
seed_build("build_same_year_mid_week", same_year_csv=text("nadac_2024.csv").replace("07/03/2024", "07/10/2024"))
r = run(build_drugs.build)
out["build_same_year_mid_week"] = {"code": r["code"], "err": r["err"][-300:], "wrote": build_drugs.OUT.exists()}

shutil.rmtree(WORK, ignore_errors=True)
print(json.dumps(out))
