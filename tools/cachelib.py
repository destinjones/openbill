"""Shared download cache for the tools/fetch_*.py scripts. Standard library only.

Every source lives in tools/cache/ with one entry in tools/cache/manifest.json, keyed by source
id (nadac, fda_ndc, partd, asp_limits, asp_crosswalk, mfp, medicaid_fees, sdud, mdrp). An entry
records:

  landing_url, download_url, file, sha256, bytes, etag, last_modified,
  retrieved_at, retrieved_date, checked_at,
  title, publisher, license, period, as_of_date      (+ any source-specific metadata)

Rules every fetcher follows through this module:
  * Unchanged on the server (same URL and the same ETag / Last-Modified as recorded) means the
    file is not downloaded again. A file assembled from several datastore queries (ensure_assembled:
    the State Drug Utilization Data quarters, the rebate program's unit types), whose server sends
    neither header, is unchanged when the datasets' own modified dates and the parts are as
    recorded (the entry's "fingerprint").
  * Every run verifies the cached bytes against the recorded sha256 and refuses to go on if
    they differ.
  * --offline never touches the network; a network failure (no connection, DNS, a timeout)
    falls back to the cache and says NOT REFRESHED; with --require-online that fallback also
    exits non-zero (EXIT_NOT_REFRESHED). An HTTP error status, a refused URL or file name, or a
    local disk error is a failure, never a silent fallback.
  * --force downloads again even if the server says nothing changed.
  * A new download is validated while it is still a .part file. A file that fails leaves the
    old cached copy and the manifest exactly as they were.
  * A response of an unexpected shape (a missing field, HTML where JSON was promised) is a
    FetchError naming what was read, not a traceback.
  * Only https:// URLs to the hosts in ALLOWED_HOSTS are fetched, redirects included, and
    every download, page and zip member has a size cap.

Downloaded files are untrusted data: this module only stores and hashes them.
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import email.utils
import hashlib
import json
import os
import re
import socket
import sys
import urllib.error
import urllib.parse
import urllib.request
import zipfile
import zlib
from pathlib import Path

CACHE = Path(__file__).resolve().parent / "cache"
MANIFEST = CACHE / "manifest.json"
USER_AGENT = "OpenBill/0.1 (open-source price transparency; offline builder)"

# Network failures that mean "use the cache instead". An HTTP error status (404, 500 ...) is not
# one of them: the server answered, and its answer is not the source we expect (FetchError,
# exit 4). Nor is a local OSError (a bad file name, a full disk): that propagates as a failure.
NETWORK_ERRORS = (urllib.error.URLError, TimeoutError, ConnectionError, socket.timeout, socket.gaierror)

# Every request, and every redirect, must be https:// to one of these hosts. The URLs come from
# pages and catalogs OpenBill does not control, so nothing else is fetched: no file://, data:,
# ftp://, plain http://, or another host.
ALLOWED_HOSTS = frozenset({
    "data.medicaid.gov",
    "download.medicaid.gov",
    "www.medicaid.gov",
    "data.cms.gov",
    "www.cms.gov",
    "www.fda.gov",
    "www.accessdata.fda.gov",
})

# Size caps. A download stops, and is discarded, past its cap; pages and JSON are read up to
# PAGE_LIMIT; a zip member is never decompressed past ZIP_MEMBER_LIMIT or at a ratio above
# ZIP_MAX_RATIO (a zip bomb). Real sizes on 2026-10-17: NADAC 107 MB, the FDA zip 11 MB (its
# members about 70 MB), Part D 5 MB, the ASP zips under 1 MB, the data.cms.gov catalog 18 MB; on
# 2026-11-08 the negotiated-price zip 44 KB and the Medicaid reimbursement PDF 0.5 MB.
DOWNLOAD_LIMITS = {
    "nadac": 1 << 30,
    # The NADAC yearly file of Part D's data year (N5): 130 MB for 2024 on 2026-12-09.
    "nadac_same_year": 1 << 30,
    "fda_ndc": 256 << 20,
    "partd": 256 << 20,
    "asp_limits": 64 << 20,
    "asp_crosswalk": 64 << 20,
    "mfp": 16 << 20,
    "medicaid_fees": 32 << 20,
    # Assembled files (ensure_assembled): the cap is per part and for the whole file. On 2026-12-09
    # a quarter of national State Drug Utilization Data rows was 7 MB and the rebate program's NDC
    # unit types from 2025 on 23 MB.
    "sdud": 256 << 20,
    "mdrp": 256 << 20,
}
DEFAULT_DOWNLOAD_LIMIT = 1 << 30
# An Accept header for a source whose server wants one. The User-Agent is always USER_AGENT: a
# fetcher never presents itself as a browser, and never sends anyone's e-mail address.
DOWNLOAD_ACCEPT = {
    "medicaid_fees": "application/pdf,*/*;q=0.8",
}
# What to do next when a source's server refuses a request (HTTP 401 or 403), keyed by source id; a
# fetcher sets its own. It is printed with the failure, which stays a failure (exit 4).
REFUSED_HINTS: dict[str, str] = {}
PAGE_LIMIT = 128 << 20
ZIP_MEMBER_LIMIT = 1 << 30
ZIP_MAX_RATIO = 200

# A cache file name: plain ASCII letters, digits, '.', '_' and '-', starting with a letter or
# digit, ending in .csv, .zip or .pdf. Also refused: the manifest, partial downloads, Windows device
# names, and a name another source already uses (safe_cache_name).
SAFE_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,150}\.(?:csv|zip|pdf)$")
WINDOWS_DEVICES = frozenset({"con", "prn", "aux", "nul", *(f"com{i}" for i in range(10)), *(f"lpt{i}" for i in range(10))})

# Fields every manifest entry carries (build_drugs.py relies on them).
ENTRY_FIELDS = (
    "landing_url", "download_url", "file", "sha256", "bytes", "etag", "last_modified",
    "retrieved_at", "retrieved_date", "checked_at",
    "title", "publisher", "license", "period", "as_of_date",
)


# Exit code of a fetcher run with --require-online that could only use its cached copy.
EXIT_NOT_REFRESHED = 5
# Source keys that fell back to the cache in this process because the network failed.
FELL_BACK: set[str] = set()

# What a resolver or a validator raises when a response or file is not the shape it expected.
# (json.JSONDecodeError and UnicodeDecodeError are ValueErrors; network errors are OSErrors.) A zip
# member whose compressed stream is broken raises zlib.error, or EOFError when it ends too soon.
SHAPE_ERRORS = (KeyError, AttributeError, TypeError, IndexError, ValueError, csv.Error, zipfile.BadZipFile, zlib.error, EOFError)

_last_url: str | None = None


class FetchError(Exception):
    """The source is not what we expect. Stop rather than guess."""


class HashMismatch(FetchError):
    pass


# ---------------------------------------------------------------- network

def check_url(url: str) -> str:
    """url, if it is https:// to an allowed host with no credentials or other port; else FetchError."""
    try:
        u = urllib.parse.urlsplit(str(url))
        port = u.port
    except ValueError as e:
        raise FetchError(f"refusing malformed URL {url!r}: {e}") from None
    host = (u.hostname or "").lower()
    if u.scheme != "https" or host not in ALLOWED_HOSTS or u.username or u.password or port not in (None, 443):
        raise FetchError(f"refusing URL {url!r}: only https:// to {', '.join(sorted(ALLOWED_HOSTS))} is fetched")
    return url


class _CheckedRedirects(urllib.request.HTTPRedirectHandler):
    """Follow a redirect only to another allowed https:// URL: never a downgrade or another host."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check_url(urllib.parse.urljoin(req.full_url, newurl))
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _opener() -> urllib.request.OpenerDirector:
    # Only the http(s) handlers, so a file://, ftp:// or data: URL cannot be opened even if a
    # check above were ever bypassed.
    o = urllib.request.OpenerDirector()
    for h in (urllib.request.ProxyHandler(), urllib.request.UnknownHandler(), urllib.request.HTTPHandler(),
              urllib.request.HTTPDefaultErrorHandler(), _CheckedRedirects(), urllib.request.HTTPErrorProcessor(),
              urllib.request.HTTPSHandler()):
        o.add_handler(h)
    return o


_OPENER = _opener()


def http(url: str, method: str = "GET", headers: dict | None = None, timeout: int = 60):
    """Open url. The URL, every redirect and the final URL must pass check_url. An HTTP error
    status raises FetchError naming it; only a failure to reach the server is a network error."""
    global _last_url
    # Last, so no caller's headers can replace it: a fetcher never presents itself as anything else.
    req = urllib.request.Request(check_url(url), method=method, headers={**(headers or {}), "User-Agent": USER_AGENT})
    _last_url = url
    try:
        r = _OPENER.open(req, timeout=timeout)
    except urllib.error.HTTPError as e:
        e.close()
        raise FetchError(f"HTTP {e.code} {e.reason} from {url}") from None
    try:
        check_url(r.geturl())
    except FetchError:
        r.close()
        raise
    return r


def _read_capped(r, limit: int, url: str) -> bytes:
    length = r.headers.get("Content-Length")
    if length is not None and length.strip().isdigit() and int(length) > limit:
        raise FetchError(f"{url} is {int(length):,} bytes, over the {limit:,}-byte limit")
    data = r.read(limit + 1)
    if len(data) > limit:
        raise FetchError(f"{url} is over the {limit:,}-byte limit")
    return data


def get_bytes(url: str, timeout: int = 120, accept: str | None = None, limit: int = PAGE_LIMIT) -> bytes:
    with http(url, headers={"Accept": accept} if accept else None, timeout=timeout) as r:
        return _read_capped(r, limit, url)


def get_json(url: str, timeout: int = 120, limit: int = PAGE_LIMIT):
    return json.loads(get_bytes(url, timeout=timeout, accept="application/json", limit=limit).decode("utf-8"))


def get_text(url: str, timeout: int = 60, limit: int = PAGE_LIMIT, accept: str | None = None) -> str:
    with http(url, headers={"Accept": accept} if accept else None, timeout=timeout) as r:
        charset = r.headers.get_content_charset() or "utf-8"
        data = _read_capped(r, limit, url)
    try:
        return data.decode(charset, errors="replace")
    except LookupError:
        raise FetchError(f"{url}: unknown charset {charset!r}") from None


def server_headers(url: str, accept: str | None = None) -> dict:
    """ETag and Last-Modified for url, by HEAD (falling back to a GET we don't read)."""
    headers = {"Accept": accept} if accept else None
    try:
        with http(url, method="HEAD", headers=headers) as r:
            return {"etag": r.headers.get("ETag"), "last_modified": r.headers.get("Last-Modified")}
    except FetchError as e:
        if not re.match(r"HTTP (403|405|501) ", str(e)):
            raise
    with http(url, headers=headers) as r:  # some servers refuse HEAD; close without reading the body
        return {"etag": r.headers.get("ETag"), "last_modified": r.headers.get("Last-Modified")}


def served_file_name(url: str) -> str | None:
    """The file name the server gives url in its Content-Disposition header, or None when it gives
    none, by HEAD (falling back to a GET we don't read). The caller checks the name's shape."""
    try:
        with http(url, method="HEAD") as r:
            return r.headers.get_filename()
    except FetchError as e:
        if not re.match(r"HTTP (403|405|501) ", str(e)):
            raise
    with http(url) as r:  # some servers refuse HEAD; close without reading the body
        return r.headers.get_filename()


# ---------------------------------------------------------------- files

def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_manifest() -> dict:
    if MANIFEST.exists():
        return json.loads(MANIFEST.read_text(encoding="utf-8"))
    return {}


def save_entry(key: str, entry: dict) -> None:
    """Write one source's entry, re-reading the manifest so other sources' entries survive."""
    CACHE.mkdir(parents=True, exist_ok=True)
    manifest = load_manifest()
    manifest[key] = dict(sorted(entry.items()))
    tmp = MANIFEST.with_name(MANIFEST.name + ".part")
    with tmp.open("w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(manifest, indent=2, sort_keys=True) + "\n")
    os.replace(tmp, MANIFEST)


def _inside_cache(name: str) -> bool:
    return bool(SAFE_NAME_RE.match(str(name))) and (CACHE / name).resolve().parent == CACHE.resolve()


def safe_cache_name(key: str, name: str) -> str:
    """name, if it is a safe file name inside tools/cache for source `key`; else FetchError.

    Refused: anything but plain ASCII letters, digits, '.', '_' and '-' ending in .csv, .zip or .pdf
    (so no path separator, drive letter such as 'D:evil.csv' or NTFS stream such as
    'x.csv:stream'); the manifest; a partial download; a Windows device name (CON, NUL, COM1 ...);
    and a name another source already uses.
    """
    if not isinstance(name, str) or not SAFE_NAME_RE.match(name):
        raise FetchError(f"{key}: refusing unsafe cache file name {name!r}")
    low = name.lower()
    if low == MANIFEST.name.lower() or low.endswith(".part") or low.split(".", 1)[0] in WINDOWS_DEVICES:
        raise FetchError(f"{key}: refusing reserved cache file name {name!r}")
    for other, e in load_manifest().items():
        if other != key and isinstance(e, dict) and str(e.get("file", "")).lower() == low:
            raise FetchError(f"{key}: cache file name {name!r} already belongs to source {other!r}")
    if not _inside_cache(name):
        raise FetchError(f"{key}: cache file name {name!r} resolves outside {CACHE}")
    return name


def cached_path(entry: dict) -> Path:
    if not _inside_cache(entry["file"]):
        raise HashMismatch(f"the manifest names an unsafe cache file {entry['file']!r}")
    return CACHE / entry["file"]


def check_zip(path: Path) -> None:
    """Refuse a zip whose members would decompress past ZIP_MEMBER_LIMIT or at a ratio above
    ZIP_MAX_RATIO. Reads only the zip's directory; nothing is decompressed."""
    try:
        with zipfile.ZipFile(path) as z:
            for info in z.infolist():
                _check_zip_info(info, path.name)
    except zipfile.BadZipFile as e:
        raise FetchError(f"{path.name}: not a readable zip ({e})") from None


def _check_zip_info(info: zipfile.ZipInfo, where: str) -> None:
    if info.file_size > ZIP_MEMBER_LIMIT:
        raise FetchError(f"{where}: member {info.filename!r} declares {info.file_size:,} bytes, over the {ZIP_MEMBER_LIMIT:,}-byte limit")
    if info.file_size > (1 << 20) and info.file_size > ZIP_MAX_RATIO * max(info.compress_size, 1):
        raise FetchError(f"{where}: member {info.filename!r} would expand {info.file_size / max(info.compress_size, 1):,.0f} times, over {ZIP_MAX_RATIO}")


def read_zip_member(z: zipfile.ZipFile, member: str) -> bytes:
    """z.read(member), after checking its declared size and ratio, and never reading past
    ZIP_MEMBER_LIMIT whatever it declares (a zip bomb is refused)."""
    info = z.getinfo(member)
    _check_zip_info(info, "zip")
    with z.open(info) as f:
        data = f.read(ZIP_MEMBER_LIMIT + 1)
    if len(data) > ZIP_MEMBER_LIMIT:
        raise FetchError(f"zip member {member!r} is over the {ZIP_MEMBER_LIMIT:,}-byte limit")
    return data


def verify(entry: dict) -> Path:
    """The cached file for entry, after checking size and sha256. Raises HashMismatch."""
    path = cached_path(entry)
    if not path.exists():
        raise HashMismatch(f"cached file missing: {path.name}")
    size = path.stat().st_size
    if size != entry["bytes"]:
        raise HashMismatch(f"{path.name}: {size} bytes on disk, manifest says {entry['bytes']}")
    got = sha256_file(path)
    if got != entry["sha256"]:
        raise HashMismatch(f"{path.name}: sha256 {got}, manifest says {entry['sha256']}")
    return path


def utc_now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0)


def http_date_to_iso(value: str | None) -> str | None:
    """'Fri, 16 Oct 2026 08:15:39 GMT' -> '2026-10-16' (None if absent or unparseable)."""
    if not value:
        return None
    try:
        return email.utils.parsedate_to_datetime(value).date().isoformat()
    except (TypeError, ValueError):
        return None


def _download(url: str, dest: Path, limit: int = DEFAULT_DOWNLOAD_LIMIT, validate=None, accept: str | None = None) -> tuple[str, int, dict]:
    """Download url to dest, through dest.part. validate(part path), if given, runs on the complete
    download before it replaces anything, so a file that fails it leaves dest as it was."""
    part = dest.with_name(dest.name + ".part")
    h = hashlib.sha256()
    size = 0
    try:
        with http(url, headers={"Accept": accept} if accept else None, timeout=600) as r:
            expected = r.headers.get("Content-Length")
            if expected is not None and (not expected.strip().isdigit() or int(expected) > limit):
                raise FetchError(f"{url}: Content-Length {expected!r} is not a size within the {limit:,}-byte limit")
            headers = {"etag": r.headers.get("ETag"), "last_modified": r.headers.get("Last-Modified")}
            with part.open("wb") as f:
                for chunk in iter(lambda: r.read(1 << 20), b""):
                    size += len(chunk)
                    if size > limit:
                        raise FetchError(f"{url}: the download passed the {limit:,}-byte limit, so it was stopped")
                    f.write(chunk)
                    h.update(chunk)
                    if size % (32 << 20) < len(chunk):
                        print(f"  ... {size / 1e6:,.0f} MB", flush=True)
        if expected is not None and int(expected) != size:
            raise FetchError(f"truncated download: got {size} bytes, server said {expected}")
        if size == 0:
            raise FetchError("server returned an empty file")
        if dest.suffix.lower() == ".zip":
            check_zip(part)
        if validate is not None:
            validate(part)
    except BaseException:
        part.unlink(missing_ok=True)
        raise
    os.replace(part, dest)
    return h.hexdigest(), size, headers


def _unchanged(old: dict, now_headers: dict) -> bool:
    """Same ETag and Last-Modified as recorded, and the server sent at least one of them."""
    if not (now_headers.get("etag") or now_headers.get("last_modified")):
        return False  # nothing to compare against; we cannot tell, so download
    return now_headers.get("etag") == old.get("etag") and now_headers.get("last_modified") == old.get("last_modified")


def ensure(key: str, meta: dict, force: bool = False, validate=None) -> tuple[dict, str]:
    """Bring source `key` up to date with meta (must hold download_url and file).

    Returns (manifest entry, what happened). Saves the entry. Raises on network errors so the
    caller can fall back to the cache, and FetchError on a refused URL or file name.

    validate(path, meta), if given, checks a new download before it is kept: if it raises, the
    manifest and the last good cached file are untouched (nothing is saved or superseded).
    """
    for need in ("download_url", "file", "landing_url"):
        if not meta.get(need):
            raise FetchError(f"{key}: metadata is missing {need}")
    CACHE.mkdir(parents=True, exist_ok=True)
    safe_cache_name(key, meta["file"])
    check_url(meta["download_url"])
    old = load_manifest().get(key)
    now = utc_now().isoformat()

    same_url = old is not None and old.get("download_url") == meta["download_url"] and old.get("file") == meta["file"]
    if same_url and not force:
        # A cached file that no longer matches its recorded hash is never silently replaced:
        # the run stops, and --force is the explicit way to fetch it again.
        verify(old)
        if _unchanged(old, server_headers(meta["download_url"], DOWNLOAD_ACCEPT.get(key))):
            entry = {**old, **meta, "checked_at": now}
            save_entry(key, entry)
            return entry, "unchanged on server; cached copy verified, not re-downloaded"

    print(f"Downloading {meta['download_url']}", flush=True)

    def check_new_file(part: Path) -> None:
        if validate is None:
            return
        try:
            validate(part, meta)
        except FetchError as e:
            raise FetchError(f"{e}. The new file was not kept; the cached copy and the manifest are as they were.") from None
        except SHAPE_ERRORS as e:
            raise FetchError(f"{meta['file']} is not readable as expected ({type(e).__name__}: {e}). The new file was not kept; the cached copy and the manifest are as they were.") from None

    digest, size, headers = _download(meta["download_url"], CACHE / meta["file"], DOWNLOAD_LIMITS.get(key, DEFAULT_DOWNLOAD_LIMIT),
                                      check_new_file, DOWNLOAD_ACCEPT.get(key))
    if old and digest == old.get("sha256"):
        happened = "re-downloaded; bytes identical to the cached copy"
        retrieved_at = old["retrieved_at"]
    else:
        happened = "new file downloaded"
        retrieved_at = now
    entry = {
        **meta,
        **headers,
        "sha256": digest,
        "bytes": size,
        "retrieved_at": retrieved_at,
        "retrieved_date": retrieved_at[:10],
        "checked_at": now,
    }
    for f in ENTRY_FIELDS:
        entry.setdefault(f, None)
    save_entry(key, entry)
    if old and old.get("file") and old["file"] != meta["file"]:
        _drop_superseded(old["file"])
    return entry, happened


def ensure_assembled(key: str, meta: dict, assemble, force: bool = False, validate=None) -> tuple[dict, str]:
    """Bring source `key` up to date with one file assembled from several downloads.

    meta holds landing_url, file, download_url (the first part's URL), "parts" (a list of
    {"url", "label"}) and "fingerprint", a string that changes whenever the server's data may have
    (the datasets' modified dates and the parts). The datastore's downloads carry neither an ETag
    nor a Last-Modified that means anything, so the fingerprint stands in for them: the same file
    name, the same fingerprint and a cached copy that verifies mean nothing is downloaded.

    assemble([(part, bytes), ...]) -> bytes builds the file from the downloaded parts and raises
    FetchError on a part that is not what it should be. validate(path, meta), as for ensure(),
    checks the assembled file before it replaces anything. Returns (entry, what happened).
    """
    for need in ("download_url", "file", "landing_url", "parts", "fingerprint"):
        if not meta.get(need):
            raise FetchError(f"{key}: metadata is missing {need}")
    CACHE.mkdir(parents=True, exist_ok=True)
    safe_cache_name(key, meta["file"])
    for part in meta["parts"]:
        check_url(part["url"])
    old = load_manifest().get(key)
    now = utc_now().isoformat()
    if old is not None and not force and old.get("file") == meta["file"] and old.get("fingerprint") == meta["fingerprint"]:
        verify(old)
        entry = {**old, **meta, "checked_at": now}
        save_entry(key, entry)
        return entry, "unchanged on server (the datasets' modified dates and the parts are as recorded); cached copy verified, not re-downloaded"

    limit = DOWNLOAD_LIMITS.get(key, DEFAULT_DOWNLOAD_LIMIT)
    got = []
    for part in meta["parts"]:
        print(f"Downloading {part['label']}: {part['url']}", flush=True)
        got.append((part, get_bytes(part["url"], timeout=600, accept="text/csv", limit=limit)))
    try:
        data = assemble(got)
    except SHAPE_ERRORS as e:
        raise FetchError(f"{meta['file']}: a part is not readable as expected ({type(e).__name__}: {e}). Nothing was kept; the cached copy and the manifest are as they were.") from None
    if not isinstance(data, bytes) or not data:
        raise FetchError(f"{meta['file']}: the assembled file is empty")
    if len(data) > limit:
        raise FetchError(f"{meta['file']}: the assembled file passed the {limit:,}-byte limit")
    dest = CACHE / meta["file"]
    part_path = dest.with_name(dest.name + ".part")
    try:
        part_path.write_bytes(data)
        if validate is not None:
            try:
                validate(part_path, meta)
            except FetchError as e:
                raise FetchError(f"{e}. The new file was not kept; the cached copy and the manifest are as they were.") from None
            except SHAPE_ERRORS as e:
                raise FetchError(f"{meta['file']} is not readable as expected ({type(e).__name__}: {e}). The new file was not kept; the cached copy and the manifest are as they were.") from None
    except BaseException:
        part_path.unlink(missing_ok=True)
        raise
    os.replace(part_path, dest)
    digest = hashlib.sha256(data).hexdigest()
    if old and digest == old.get("sha256"):
        happened = "re-downloaded; bytes identical to the cached copy"
        retrieved_at = old["retrieved_at"]
    else:
        happened = "new file assembled from the downloaded parts"
        retrieved_at = now
    entry = {
        **meta,
        "etag": None,
        "last_modified": None,
        "sha256": digest,
        "bytes": len(data),
        "retrieved_at": retrieved_at,
        "retrieved_date": retrieved_at[:10],
        "checked_at": now,
    }
    for f in ENTRY_FIELDS:
        entry.setdefault(f, None)
    save_entry(key, entry)
    if old and old.get("file") and old["file"] != meta["file"]:
        _drop_superseded(old["file"])
    return entry, happened


def _drop_superseded(name: str) -> None:
    """Remove a cached file no manifest entry points at any more."""
    if any(e.get("file") == name for e in load_manifest().values()):
        return
    if not _inside_cache(name) or name.lower() == MANIFEST.name.lower():
        return
    p = CACHE / name
    if p.exists():
        p.unlink()
        print(f"  removed superseded cache file {name}")


def update_entry(key: str, **fields) -> dict:
    """Add fields (e.g. as_of_date read from the file itself) to an existing entry."""
    entry = {**load_manifest()[key], **fields}
    save_entry(key, entry)
    return entry


# ---------------------------------------------------------------- CLI glue

def arg_parser(description: str) -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(description=description)
    ap.add_argument("--force", action="store_true", help="re-download even if the server says unchanged")
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--offline", action="store_true", help="use the cache only; never touch the network")
    mode.add_argument("--require-online", action="store_true",
                      help=f"exit {EXIT_NOT_REFRESHED} instead of 0 if the network failed and only the cached copy could be used")
    return ap


def finish(code: int, args: argparse.Namespace) -> int:
    """A fetcher's exit code: `code`, or EXIT_NOT_REFRESHED when it succeeded on a fallback to the
    cache and --require-online was given. A fallback always says NOT REFRESHED."""
    if code == 0 and FELL_BACK:
        print(f"NOT REFRESHED: {', '.join(sorted(FELL_BACK))}: the network failed, so this run only verified the cached copy.", file=sys.stderr)
        if args.require_online:
            return EXIT_NOT_REFRESHED
    return code


def _resolved(resolve):
    """resolve(), with a response of an unexpected shape turned into a FetchError."""
    try:
        return resolve()
    except SHAPE_ERRORS as e:
        raise FetchError(f"the source's response is not the shape expected ({type(e).__name__}: {e}); last URL read: {_last_url or 'none'}") from None


def run_source(key: str, label: str, resolve, offline: bool, force: bool, validate=None, assemble=None) -> tuple[dict | None, str, int]:
    """Common fetch flow: resolve metadata online, ensure the file, or fall back to the cache.

    resolve() -> meta dict (network). validate(path, meta) checks a new download before it is
    kept (see ensure). With assemble, the file is built from meta["parts"] (ensure_assembled).
    Returns (entry, happened, exit code). Exit codes: 0 ok, 2 nothing cached
    and no network, 3 hash mismatch, 4 source not as expected (an HTTP error status, a refused
    URL, file name or size, a response or new file of the wrong shape, or a local file error).
    A fallback to the cache is exit 0 here and is recorded in FELL_BACK; see finish().
    """
    entry, happened = None, None
    if not offline:
        try:
            meta = _resolved(resolve)
            entry, happened = ensure_assembled(key, meta, assemble, force, validate) if assemble else ensure(key, meta, force, validate)
        except HashMismatch as e:
            print(f"{label}: HASH CHECK FAILED: {e}. Refusing to proceed; re-run with --force to fetch it again.", file=sys.stderr)
            return None, "", 3
        except FetchError as e:
            hint = REFUSED_HINTS.get(key) if re.match(r"HTTP 40[13] ", str(e)) else None
            print(f"{label}: FAILED: {e}" + (f". {hint}" if hint else ""), file=sys.stderr)
            return None, "", 4
        except NETWORK_ERRORS as e:
            print(f"{label}: network unavailable ({e}); falling back to the cache. NOT REFRESHED.", file=sys.stderr)
            FELL_BACK.add(key)
        except OSError as e:
            print(f"{label}: FAILED: local file error: {e}", file=sys.stderr)
            return None, "", 4
    if entry is None:
        entry = load_manifest().get(key)
        if entry is None:
            print(f"{label}: no cached copy and no network. Run once online first.", file=sys.stderr)
            return None, "", 2
        happened = "network failed; using cached copy (NOT REFRESHED)" if key in FELL_BACK else "offline; using cached copy"
    try:
        verify(entry)
    except HashMismatch as e:
        print(f"{label}: HASH CHECK FAILED: {e}. Refusing to proceed; re-run online with --force.", file=sys.stderr)
        return None, "", 3
    return entry, happened, 0
