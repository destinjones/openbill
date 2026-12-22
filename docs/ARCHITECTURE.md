# Architecture

This is the contract every part of OpenBill builds against. If code and this file disagree,
fix one of them in the same change.

## Pipeline

```
tools/fetch_*.py   network -> tools/cache/<file> + tools/cache/manifest.json (sha256, ETag, dates)
tools/build_drugs.py   tools/cache/ + tools/sources/ -> data/drugs.json
                                                            (offline, deterministic, filed facts only)
build.js           src/ + data/ -> openbill.html, methodology.html, docs/DATA-QUALITY.md
                                                            (offline, deterministic, no timestamps)
```

- **Python reads files; JavaScript applies rules.** Python builders only extract numbers that
  are printed in a source file (state `filed`) and join them on identity keys. Every
  calculation (pack totals, unit conversions, coinsurance, how the two compare, the median
  Medicaid fee and the estimate built on it) is a rule in `src/core/rules.js`, so the page, the
  methodology page and the tests use the same code.
- **One file a person writes.** CMS publishes the state Medicaid dispensing fees only as a PDF
  table, so a person transcribes it into `tools/sources/medicaid_dispensing_fees.csv`, whose
  header names the PDF's file, quarter, posting date, size and sha256. `build_drugs.py` reads the
  CSV only when the cached PDF matches that header, and `fetch_medicaid_fees.py` fails when CMS
  posts another file ([decision 61](DECISIONS.md#61-nadac-plus-the-median-state-medicaid-dispensing-fee-in-place-of-decision-39s-estimate)).
- **One wording module.** Every sentence the card, methodology.html, the drug pages, the preview
  images, the press kit and the clip show is a slot in `src/core/words.js`, filled by `say()`, so
  a label or a caveat is changed in one place
  ([decision 58](DECISIONS.md#58-nadac-is-called-the-average-invoice-price-f1)).
- Builders run offline against `tools/cache/`. With no network, `fetch_*.py` verify the cached
  file's sha256 against the manifest and report on it; `build_drugs.py` never touches the network.
- Nothing generated contains a build time. The same inputs give byte-identical outputs.
- Raw downloads (`tools/cache/`) are never committed. `data/`, `openbill.html`,
  `methodology.html` and `docs/DATA-QUALITY.md` are generated and committed; tests fail if they
  are out of sync with their inputs.

## Commands

| Command | What it does |
|---|---|
| `python tools/fetch_all.py` | fetch every source into `tools/cache/` (skips unchanged files); `--require-online` exits 1 if any source stayed on its cache |
| `python tools/fetch_nadac.py` (and `fetch_fda_ndc.py`, `fetch_partd.py`, `fetch_asp.py`, `fetch_mfp.py`) | fetch one source; `--offline` never touches the network, `--force` re-downloads, `--require-online` exits 5 rather than fall back to the cache |
| `python tools/fetch_sdud.py` | fetch the newest four quarters of State Drug Utilization Data's national rows (State XX) and the rebate program's unit types, both found through the data.medicaid.gov metastore; the same `--offline`, `--force` and `--require-online` ([decision 94](DECISIONS.md#94-owner-call-medicaids-average-fill-n4)) |
| `python tools/fetch_nadac_year.py` | fetch NADAC's yearly file of Part D's data year (read from the manifest, so after `fetch_partd.py`), found through the DKAN API as `fetch_nadac.py` finds the current one; checks every weekly file in it is of that year and one is on or after 1 July, and records the mid-year week; the same `--offline`, `--force` and `--require-online` ([decision 95](DECISIONS.md#95-owner-call-price-over-time-the-same-year-check-and-the-since-january-line-n5)) |
| `python tools/fetch_medicaid_fees.py` | fetch CMS's quarterly state Medicaid reimbursement table (PDF) and check it is the file `tools/sources/medicaid_dispensing_fees.csv` was transcribed from (exit 4 when it is not); `--import FILE` takes a copy downloaded in a browser when medicaid.gov refuses the script, and checks it the same way |
| `python tools/build_drugs.py` | cache and transcription -> `data/drugs.json`; exits non-zero when more than 0.5% of the week's rows are rejected |
| `python tools/check_refresh.py` | new `data/drugs.json` against the previous one; exit 1 on lost rows or NDCs, an older week, rejects, a value that is not a positive number, many big movers, a shifted part or a shifted median |
| `python tools/reverify_spotchecks.py` | re-verify NADAC and Part D spot checks against the government APIs and rewrite them if every value agrees; the negotiated price and fee checks have no API and are re-read by hand ([DATA_SOURCES.md](DATA_SOURCES.md#re-verifying-the-mfp-and-medicaid_fees-spot-checks-by-hand)) |
| `node tools/showcase.mjs` | print the showcase's figures for this data, for the refresh pull request |
| `node --max-old-space-size=6000 tools/sweep_rules.mjs` | count how many products each card rule reaches (FX-01, FX-02, FX-04, FX-05, negotiated prices, FX-11) and every card's comparison form; `--date YYYY-MM-DD`, `--json` |
| `node tools/fold_sweep.mjs` | open every card at 360×780 in one browser page and count the cards whose hero figure, Medicare figure or "Medicare's price is not your price." ends below the first screen; exit 1 if any does (about four minutes; `--engine=webkit`, `--out=rows.json`, `--suffix=&asof=YYYY-MM-DD` to sweep dated links; a fresh page every 150 cards, under WebKit's 200 navigations a page; [decision 86](DECISIONS.md#86-every-cards-first-screen-after-the-sweep-f-c-fx-12s-last-items), [decision 89](DECISIONS.md#89-the-final-stage-3-review-what-each-screen-and-sheet-says-and-where)) |
| `node tools/mutate_pipeline.mjs` | break each Python rule in turn; exit 1 if the tests still pass (not part of `node --test`); `--check`, which `node --test` runs, only holds that each rule's text is still there, once |
| `node build.js` | write `openbill.html`, `methodology.html`, `docs/DATA-QUALITY.md` |
| `node build.js --check` | exit 1 if any generated file is out of date |
| `node --test` | unit, data, spot-check, sync, quality-floor and docs-link tests |
| `npx playwright test` | browser checks in Chromium (360px and desktop, light and dark), Firefox (desktop) and WebKit (360px and desktop) |

Python 3.10+ standard library only; `python` here means Python 3, which is `python3` on most
macOS and Linux systems. Node 20+ with no runtime dependencies; the only dev dependency is
`@playwright/test`.

## Sources (ids used in `data/drugs.json` → `sources`)

| id | Source | Keyed by | Cadence |
|---|---|---|---|
| `nadac` | CMS NADAC, data.medicaid.gov | NDC-11 | weekly |
| `fda_ndc` | FDA NDC Directory (`ndctext.zip`), accessdata.fda.gov | package NDC | daily |
| `partd` | Medicare Part D Spending by Drug (latest data year), data.cms.gov | brand + generic name | annual |
| `asp_limits` | Medicare Part B payment limit file (current quarter), cms.gov | HCPCS | quarterly |
| `asp_crosswalk` | ASP NDC-HCPCS crosswalk (current quarter), cms.gov | NDC-11 → HCPCS | quarterly |
| `mfp` | Medicare Drug Price Negotiation Program: selected drug list and negotiated prices (zip), cms.gov | NDC-9 | when CMS adds, changes or ends a price |
| `medicaid_fees` | Medicaid Prescription Reimbursement Information by State (PDF, by quarter), medicaid.gov; transcribed by hand into `tools/sources/medicaid_dispensing_fees.csv` | jurisdiction | quarterly |
| `sdud` | State Drug Utilization Data, national rows (State XX) of the newest four quarters, data.medicaid.gov | NDC-11 | quarterly |
| `mdrp` | Drug Products in the Medicaid Drug Rebate Program (NDC, year, quarter, unit type), data.medicaid.gov | NDC-11 | quarterly |
| `nadac_same_year` | CMS NADAC, the yearly file of Part D's data year (2024: 52 weekly files), data.medicaid.gov | NDC-11 | annual, with Part D's data year |

`openfda_ndc` (openFDA NDC bulk file, for RxCUI) is optional; if used it is a source like the others.

## Price records

Every number OpenBill shows is a **record** (here the NADAC of ELIQUIS 5 MG TABLET, NDC
00003-0894-21, in the NADAC file of 2026-11-04):

```json
{
  "value": 5.52144,
  "kind": "usd",
  "state": "filed",
  "reason": "Read from the NADAC file, dollars per EA. Explanation code 1: calculated from the most recent monthly survey.",
  "source_name": "CMS NADAC",
  "source_url": "https://data.medicaid.gov/dataset/fbb83258-11c7-47f5-8b18-5f8e79f7e704",
  "source_file": "nadac-national-average-drug-acquisition-cost-11-04-2026.csv",
  "effective_date": "2026-10-21",
  "retrieved_date": "2026-11-08",
  "as_of_date": "2026-11-04",
  "per": "EA"
}
```

| field | required | meaning |
|---|---|---|
| `value` | yes | finite number. `kind: "usd"` values are > 0. A blank or unparseable source cell is **never** written as 0; the record is omitted and the absence is explained instead. |
| `kind` | yes | `usd`, `percent` (20 means 20%), `count` (a whole number of things), `quantity` (a measured amount such as 0.4 mL; `per` names the unit when the source states it — an unreconciled crosswalk package size has none), or `ratio` (how the two compare: the Medicare figure ÷ NADAC) |
| `state` | yes | one of `PRICE_STATES` (below) |
| `reason` | yes | non-empty. Why this state; what the number is. Required in substance for `derived` and `estimated`. |
| `source_name` | yes | short label shown on the card, e.g. `CMS NADAC`, `Medicare Part D`, `OpenBill calculation` |
| `source_url` | yes | `https://` landing page for the dataset, or `methodology.html#<rule-id>` for a calculation |
| `source_file` | yes | exact file name the value was read from; for calculations, input files joined with ` + ` |
| `effective_date` | yes | ISO date the value applies from. For period data (an annual average, a quarterly limit) the **start** of the period, and `period` is always set and always shown next to it. A negotiated price's is its entry's start, which may be after the file's `as_of_date` (the 2027 prices are listed now); a dispensing fee's is the last day of the quarter the table describes. |
| `retrieved_date` | yes | ISO date (UTC) the source file was downloaded |
| `as_of_date` | no | ISO date of the source file itself (NADAC "As of Date", dataset release date) |
| `per` | no | denominator for `usd`: `EA`, `ML`, `GM`, a HCPCS dosage like `5 UNITS`, `unit` or `30-day equivalent supply` (a negotiated price), `prescription` (a dispensing fee); `claim` on a count of claims; the unit of a `quantity` |
| `period` | no | `YYYY-MM-DD/YYYY-MM-DD` for period data |

Optional fields are left out rather than written as `null`. No other fields are allowed on a
record. All dates are UTC calendar dates, and so is the page's "today" for ages: the UTC date of the
viewer's clock, so a time zone never changes an age. Which negotiated price is in force is the one
exception: the card judges it on the viewer's own calendar date ([decision 81](DECISIONS.md#81-the-final-stage-2-review-a-negotiated-price-starts-at-the-readers-midnight)). An age that comes out negative is shown as
0 days. Up to a day below zero is put down to the clock; beyond that the note says the quarter has
not started, or how far the date is after today ([decision 55](DECISIONS.md#55-the-refresh-harness-page-dates-smaller-preview-images-and-ci-hardening)).

### Price states (defined in `src/core/provenance.js`, strongest first)

- `filed` — read from a published government file (NADAC, ASP, a fee schedule). Strongest.
- `published` — from a payer's or provider's own published rate.
- `derived` — worked out from filed figures by a stated rule (for example, quantity × price per unit).
- `estimated` — inferred, with the reason recorded.

A calculated record is `derived` only when every input is `filed`, `published` or `derived`
**and** the inputs are comparable (same product, same period basis, same unit). Otherwise it is
`estimated` and its reason lists each mismatch. Its `effective_date` and `retrieved_date` are the
oldest of its inputs'.

One exception: multiplying a unit price by the quantity the reader picked (60 tablets) is the
reader's own arithmetic, not a rule. A pack total keeps the state and source fields of the unit
price it scales, and its reason shows the multiplication ("60 × $0.01451 per EA, rounded to cents").

## `data/drugs.json` — schema `openbill.drugs/5`

Medicare Part D publishes one figure per drug **name** (all strengths and forms together) and
Part B one payment limit per HCPCS **code**. So those figures live once, in tables keyed the way
CMS keys them, and each row points at them. Facts that really are per NDC (NADAC and its weekly
history, FDA identity, the crosswalk's package numbers) stay on the row, and so does Medicare's
negotiated price, which CMS sets per NDC-9 (labeler and product code) and every NDC-11 of that
code shares. The state dispensing fees are per state plan, not per drug: they are a table no row
points at. `/4` is `/3` plus the negotiated prices, the fee table, the weekly NADAC history, a
reason code on every row without a Part D or Part B figure, CMS's per-maker Part D rows and FDA's
name table ([decision 57](DECISIONS.md#57-the-stage-2-refresh-schema-4-and-freshness-tiers)).
`/5` is `/4` plus `part_d_totals`, Part D's total for a name, which a card and the search show for
the name and never for a product ([decision 92](DECISIONS.md#92-owner-call-what-part-d-spent-under-a-name-n7));
[DATA_SOURCES.md](DATA_SOURCES.md#how-datadrugsjson-stores-the-figures-schema-openbilldrugs5)
gives each field's source and today's counts.

```jsonc
{
  "schema": "openbill.drugs/5",
  "sources": {
    "nadac": {
      "name": "CMS NADAC",                // short label
      "title": "...",                      // official dataset title
      "publisher": "...",
      "license": "https://...",
      "source_url": "https://...",         // human landing page; REQUIRED, never empty
      "download_url": "https://...",
      "source_file": "...",
      "sha256": "...", "bytes": 0,
      "period": null,                      // "YYYY-MM-DD/YYYY-MM-DD" for period data
      "as_of_date": "YYYY-MM-DD",
      "retrieved_date": "YYYY-MM-DD"
      // builders may add source-specific metadata fields here (not on records):
      // nadac.history = { weeks, series_from, series_columns } (the yearly file's As of Dates),
      // partd.maker_columns, partd.totals_columns (/5), mfp.member (the CSV read from the zip), medicaid_fees.quarter_ending,
      // .effective_date and .transcription (the path of the CSV the fees come from), sdud.quarters and
      // sdud.datasets (the yearly datasets read: id, modified, title), mdrp.dataset_id and mdrp.newest_quarter,
      // nadac.history.weekly_columns (decision 95), and nadac_same_year.data_year, .weeks_in_file, .first_week,
      // .last_week, .mid_year_week (the first weekly file on or after 1 July), .ndcs_in_mid_year_week and
      // .stand_in { ndcs, median_pct, p90_pct } (how far one mid-year file is from the year's mean)
    }
    // fda_ndc, partd, asp_limits, asp_crosswalk, mfp, medicaid_fees, sdud, mdrp (decision 94), nadac_same_year (decision 95)
  },
  "counts": { "rows": 0, "...": "builder-defined summary counts" },
  "part_d_names": {                        // keyed "<Brnd_Name>|<Gnrc_Name>" exactly as CMS writes them
    "Eliquis|Apixaban": {
      "brand_name": "Eliquis",
      "generic_name": "Apixaban",
      "avg_per_unit": <record usd, per = the NADAC unit its rows share, period = data year>,  // Avg_Spnd_Per_Dsg_Unt_Wghtd
      "claims": <record count, per = "claim">,                                                // Tot_Clms
      "outlier": false,                    // Outlier_Flag: true | false | null (blank in the file)
      "makers": [["BMS Primarycare", 24061332, 9.6370356894]],  // CMS's per-manufacturer rows, in file order:
                                           // [Mftr_Name, Tot_Clms, Avg_Spnd_Per_Dsg_Unt_Wghtd], values, not records
      "makers_skipped": 0                  // maker rows with no claims or no average in the year
    }
  },
  "part_b_codes": {                        // keyed by HCPCS
    "J0402": {
      "hcpcs": "J0402",
      "hcpcs_dosage": "1 MG",
      "short_description": "Inj, abilify asimtufii, 1 mg",   // null for CPT codes (AMA licence)
      "payment_limit": <record usd, per = hcpcs_dosage, period = quarter>,
      "coinsurance_pct": <record percent>,
      "labelers": ["Otsuka America Pharmaceutical, Inc"]     // distinct labeler names on this code's crosswalk lines, sorted
    }
  },
  "mfp_without_nadac": {                   // negotiated-price NDC-9s no NADAC row has, keyed by the 9 digits
    "504740700": {
      "ndc9": "50474-0700", "selected_drug": "CIMZIA", "ingredient": "CERTOLIZUMAB PEGOL", "ipay": 2028,
      "ndc11s": ["50474070062"],           // the NDC-11s CMS lists under it
      "reason": "the NADAC file has no row with this NDC-9, but has rows with another NDC-9 of the same selected drug",
      "prices": [{ "effective_date": "2028-01-01", "end_date": null, ... }]   // as on a row (below): 1400.230428 per unit, 1375 per 30 days
    }
  },
  "medicaid_dispensing_fees": {            // keyed by the jurisdiction as CMS's table names it
    "Ohio": {
      "jurisdiction": "Ohio",
      "type": "state",                     // state | DC | territory
      "tiered": true,
      "fee_low": <record usd, per = "prescription">,   // 8.30: the lowest standard tier (left out when the table gives no figure)
      "fee_high": <record usd, per = "prescription">,  // 15.47
      "fee_text": "...", "formula": null,  // as printed; Texas gives only a formula
      "nadac_named": "yes",                // yes | no | partial: the plan names NADAC in its ingredient cost basis
      "nadac_basis": "...", "page": "21", "note": "..."
    }
  },
  "fda_names": { "XTANDI": ["enzalutamide"] },  // FDA proprietary name -> the nonproprietary names FDA lists under it
                                           // (prescription records only), for search
  "part_d_totals": {                       // /5: keyed by CMS's Brnd_Name exactly as written; only a name that is an
                                           // FDA proprietary name, on one Overall row of its own and with no starred row beside it
    "Ozempic": {
      "brand_name": "Ozempic", "generic_name": "Semaglutide",
      "outlier": false,                                               // CMS's Outlier_Flag of the data year: true, false, or null where it is blank
      "spending": <record usd, no per, period = data year>,           // Tot_Spndng: 12970296347
      "claims": <record count, per = "claim">,                        // Tot_Clms: 10417182
      "beneficiaries": <record count, per = "beneficiary">,           // Tot_Benes: 1952637 (left out where CMS leaves it blank)
      "per_claim": <record usd, per = "claim">,                       // Avg_Spnd_Per_Clm: 1245.0868524
      "per_beneficiary": <record usd, per = "beneficiary">,           // Avg_Spnd_Per_Bene: 6642.451386 (left out with beneficiaries)
      "years": [[2020, 1455812267.1, 1204138, 269663], [2024, 12970296347, 10417182, 1952637]]
                                           // every data year in the file: [year, Tot_Spndng, Tot_Clms, Tot_Benes],
                                           // values, null where CMS leaves a cell blank (2021 to 2023 elided here)
    }
  },
  "rows": [ /* one per NDC in the newest NADAC week, sorted by name then ndc, one per line */ ]
}
```

The top-level keys are in that order. A fee is the state plan's professional dispensing fee for a
Medicaid fee-for-service fill, effective the last day of the quarter the table describes
(2026-09-30) with the table's posting date (2026-10-22) as `as_of_date`.

### Row

Real example values (ELIQUIS 5 MG TABLET in the 2026-11-04 NADAC file):

```jsonc
{
  "ndc": "00003089421",              // NDC-11, the identity key. Unique.
  "name": "ELIQUIS 5 MG TABLET",     // NADAC description; the product grouping key
  "unit": "EA",                      // NADAC pricing unit: EA | ML | GM
  "otc": false,
  "rate_class": "B",                 // G | B | B-ANDA | B-BIO
  "explanation_codes": ["1"],
  "carried_forward": false,          // explanation code 4 (decision 76)
  "identity": null | {               // exact NDC join to the FDA NDC Directory
    "source": "fda_ndc",
    "package_ndc": "0003-0894-21",   // as FDA writes it; normalizeNdc() of it === row.ndc
    "proprietary_name": "ELIQUIS",
    "nonproprietary_name": "apixaban",
    "dosage_form": "TABLET, FILM COATED",
    "route": "ORAL",
    "strength": "5 mg/1",
    "labeler": "E.R. Squibb & Sons, L.L.C.",
    "package_description": "60 TABLET, FILM COATED in 1 BOTTLE, PLASTIC (0003-0894-21)",
    "pharm_classes": ["Factor Xa Inhibitor [EPC]", "Factor Xa Inhibitors [MoA]"]  // optional (Drug pages, below)
    // "rxcui": optional and reserved (DECISIONS.md, decision 14); not built yet. It would come
    // from the optional `openfda_ndc` source, and its join rule must be written here first.
  },
  "nadac": <record usd, per = unit>,           // value 5.52144, effective_date 2026-10-21
  "generic_nadac": <record usd>,               // optional: brand rows whose NADAC row lists a generic NADAC
  "nadac_history": {                           // optional: this NDC across the weekly files the yearly NADAC file stacks
    "from": "2026-01-07",                      // the first week it is priced in its current unit
    "low": <record usd, per = unit>,           // 5.52106: the lowest NADAC filed, as_of_date the week it was filed (2026-08-19)
    "high": <record usd, per = unit>           // 9.69551: the highest (filed 2026-01-07); the earliest week on a tie
    // "series": [[0, 1, 0.01412], ...]        // only on the NDCs of a description whose weekly lower median could
                                               // move 3× or more: [first week index, last week index, per unit]
                                               // over sources.nadac.history.weeks
    "weekly": [[0, 1, 0.26341, "2025-12-17"], ...]  // every row (decision 95): every weekly file it is priced in, in its
                                               // current unit, as runs [first week index, last week index, per unit,
                                               // effective date]; a run is weeks in a row with the same value and date.
                                               // The static pages' chart and table, and the since-January line
  },
  "nadac_same_year": <record usd, per = unit>, // optional, /5 (decision 95): this NDC's NADAC in the mid-year weekly file
                                               // of NADAC's file of Part D's data year, in today's unit; as_of_date is that
                                               // week (2024-07-03), effective_date the rate's own (TRESIBA FLEXTOUCH 100:
                                               // 32.53955 per ML)
  "part_d": null | {
    "key": "Eliquis|Apixaban",                 // into part_d_names
    "basis": "brand" | "generic",              // how CMS names the matched row: a trade name, or the generic name itself
    "route_from": "fda_product",               // optional: only when this row's join to a * name depends on a route taken
                                               // from FDA's product record (identity is null; see the multi-route rule below)
    "route": "ORAL",                           // only with route_from: that record's ROUTENAME, as FDA writes it
    "product_ndc": "50268-662",                // only with route_from: that record's PRODUCTNDC, as FDA writes it (5-3 here, not 50268-0662)
    "inner_of": ["50268-662-15"]               // only with route_from: FDA packages of that product whose PACKAGEDESCRIPTION prints
                                               // this NDC in parentheses as a unit inside them, sorted; [] when none does
  },
  "part_d_unmatched": { "code": "..." },       // only when part_d is null: the join's reason code, with `name` (the
                                               // Brnd_Name it is about), `units` (behind mixed_units) or `start` (FDA's
                                               // start-marketing date, behind not_in_data_year) where they apply
  "part_b": null | {
    "hcpcs": "J0402",                          // into part_b_codes
    "bill_units_per_package": <record count>,  // crosswalk BILLUNITSPKG, billable units in the whole 11-digit NDC
    "package_size": <record quantity, per = package_unit when reconciled>,
    "package_qty": <record count>,
    "package_unit": "ML" | "EA" | "GM" | null  // crosswalk package unit reconciled to row.unit, or null if it cannot be
  },
  "part_b_unmatched": "not_in_crosswalk",      // only when part_b is null: or "ambiguous_crosswalk"
  "mfp": {                                     // optional: CMS's negotiated price file lists this row's NDC-9
    "ndc9": "00003-0894",                      // as CMS writes it
    "selected_drug": "ELIQUIS; ELIQUIS SPRINKLE",
    "ingredient": "APIXABAN",
    "ipay": 2026,                              // initial price applicability year: 2026, 2027 or 2028
    "ndc11_listed": true,                      // CMS lists this NDC-11 itself, not only its NDC-9
    "prices": [                                // every entry that does not end before it starts, by start date
      { "effective_date": "2026-01-01", "end_date": "2026-12-31",
        "unit_price": <record usd, per = "unit">,                        // 4.145072
        "price_30day": <record usd, per = "30-day equivalent supply"> }, // 231
      { "effective_date": "2027-01-01", "end_date": null, ... }          // 4.257193 and 237.25
    ]                                          // an IPAY 2028 entry has both prices from 2028-01-01 (CMS file of 2026-11-25);
                                               // a row CMS gave no date and no price (21 Xeljanz and Xolair rows) is left out
  },
  "medicaid_use": {                            // optional, /5 (decision 94): this NDC has rows in State Drug Utilization Data's
                                               // national (State XX) rows of the four quarters, fee for service and managed care
    "units": <record quantity, per = the one unit type, period = the four quarters>,  // Units Reimbursed, summed: 57304165.293
    "prescriptions": <record count, per = "prescription">,                            // Number of Prescriptions, summed: 2897461
    "reimbursed": <record usd, no per>,        // Total Amount Reimbursed, summed: 124310490.51 (a check on the units, never shown)
                                               // each of the three left out when it is 0 (every row suppressed)
    "fee_for_service": [16436769.044, 813231],  // the fee-for-service (FFSU) rows' units and prescriptions, values; left out when they have none
    "unit_types": ["GM"],                      // the rebate program's Unit Types for this NDC in those quarters, sorted; [] when it lists none
    "suppressed_rows": 0                       // rows CMS suppressed (under 11 prescriptions); they add nothing
  }                                            // (values: ALBUTEROL HFA 90 MCG INHALER, 66993001968, 2025-07-01/2026-06-30)
}
```

`null` means "looked, found nothing". Each `null` is explained in `counts` and in the
methodology, and from schema `/4` on the row itself (`part_d_unmatched`, `part_b_unmatched`); the
page says "We don't know yet" and gives the reason rather than showing a zero. Which negotiated
price applies on a day is for `src/core` (`mfpStatus()`), not the builder.

`linkRows(doc)` in `src/core/pack.js` returns the rows with `part_d` and `part_b` expanded to
the full objects the rules read:
`part_d = { key, basis, brand_name, generic_name, avg_per_unit, claims, outlier, makers,
makers_skipped }` (with the row's own `route_from`, `route`, `product_ndc` and `inner_of` after
`basis` when it has them) and `part_b = { hcpcs, hcpcs_dosage, short_description, payment_limit,
coinsurance_pct, labelers, bill_units_per_package, package_size, package_qty, package_unit }`.
Every other field of the row (`nadac_history`, `mfp`, the `*_unmatched` codes) is passed through
as it is. The tables are shared, so linked rows must be treated as read-only.

A Part D name that CMS marks with `*` combines routes whose unit prices may differ. A row joins
such a name only when its FDA route is known and shared by every row joined to that name; a row
whose route is unknown or in the minority does not join it, and `counts.part_d_unmatched`
records why. A row's route is its FDA identity's. A row the FDA NDC Directory does not list as a
package of its own (identity `null`) takes the route of the FDA product record of its 9-digit product code
(labeler + product), and only of the record the Part D name join already accepted for it
(`product_code_fda()` in `tools/build_drugs.py`: the code has one distinct product record, and a
listed sibling NDC of the same NADAC description and code, FDA's trade name at the start of the
description, or FDA's name and a strength printed in it guards against a code that now belongs
to a different product). Such a row that joins records it: `part_d.route_from = "fda_product"`,
`part_d.route`, `part_d.product_ndc` and `part_d.inner_of`; the identity stays `null`, and the
name's reason says how many of its NDCs took their route this way. A row with neither route is
`multi_route_no_identity`. The rows with an FDA identity choose the route; a row whose route came
from the product record follows that choice and never votes in it (it is often a second package
of a product whose listed package already votes): it is kept only when its route includes every
component of the kept route, is `multi_route_minority` otherwise, and `multi_route_tie` when the
identity rows tie. Only when no row joined to the name has an identity route do the
product-record rows choose among themselves, by the same rule.
`counts.part_d_route_from_product_code` gives `{ rows, joined, not_joined }`: the rows whose route
came from the product record, how many of them kept the join because of it, and why the others
did not. Routes are compared by component (FDA's `INTRAMUSCULAR; INTRAVENOUS` shares
`INTRAMUSCULAR` with `INTRAMUSCULAR; SUBCUTANEOUS`), in FDA's own words; the component covering
the most of the choosing rows keeps them, and when two components cover as many rows but not the
same rows, no row joins (`multi_route_tie`). A row on the kept route still takes CMS's one average for the
name, which includes the other routes' spending; the figure's reason and the card say so.

## `src/core/` — DOM-free, unit-tested

ES modules. Conventions (the bundler in `build.js` relies on them):

- Imports are single-line named imports from relative paths: `import { a, b } from './x.js';`
- Exports are `export function name`, `export async function name`, `export const name` or
  `export class Name`. No default exports, no `export { ... }` lists, no re-exports.
- No DOM, no `window`, no `document`, no network, no `Date.now()` without an injected clock.

| module | exports (minimum) |
|---|---|
| `provenance.js` | `PRICE_STATES`, `STATE_INFO`, `RECORD_FIELDS`, `KINDS`, `isPriceState`, `validateRecord(rec) → string[]`, `makeRecord(fields)`, `weakestState(states)`, `deriveRecord({ value, kind, per, rule, inputs, comparable, caveats })` |
| `money.js` | `formatMoney(dollars)` → `$1,234.57`; `formatUnitPrice(dollars)` → source precision, ≥ 2 decimals (`$0.01451`, `$5.52114`); `multiplyMoney(unit, qty)`; `formatMultiple(ratio)` → `4.9×`, `11.5×`, `167×`, `0.92×`; `formatMultipleWithin(ratio, low, high)` (more digits only for a ratio strictly inside the bounds that would otherwise show as a bound or beyond); `formatPercent`, `formatCount`; `sumDecimal(values)` (an exact sum as a decimal string, for a list's total) |
| `ndc.js` | `isNdc11`, `normalizeNdc(input) → ndc11 \| null`, `ndcCandidates(input) → ndc11[]`, `ndcProductCodes(input)`, `readNdc(query)` (a package, its possible readings and whether it is a guess, or a labeler and product code), `formatNdc(ndc11)` → `00378-7185-05`, `formatNdcCode(code)`, `looksLikeNdc(query)` |
| `dates.js` | `isIsoDate`, `daysBetween(a, b)`, `isoDate(dateObj)` (UTC), `localIsoDate(dateObj)` (the device's own date, for the negotiated price: [decision 81](DECISIONS.md#81-the-final-stage-2-review-a-negotiated-price-starts-at-the-readers-midnight)) |
| `sources.js` | `SOURCE_INFO` (label, cadence, `stale_after_days`, `out_of_date_after_days` for NADAC, `age_from`, what it measures), `NADAC_STALE_AFTER_DAYS` (14), `NADAC_OUT_OF_DATE_AFTER_DAYS` (60), `NADAC_EXPLANATION_CODES`, `NADAC_DATASETS` (each year's NADAC dataset id on data.medicaid.gov) and `PARTD_API_DATASETS` (Part D Spending by Drug's data.cms.gov API id, by data year), for "Use this number"'s links |
| `words.js` | `SLOTS` (every sentence and label the page, methodology.html, the static pages, the press kit and the clip show, by key), `say(key, vars)` (a slot filled; throws on a missing value), `fill`, `choices` (a slot's ` \| ` alternatives), `tableRows`, `strongParts`, `plainText`, `NOT_YOUR_PRICE` ("Medicare's price is not your price."), `PAID_PRIVACY`, `EXTREME_HEADLINE`, `HONESTY` (verbatim wording), `unitWords`, `qtyWords`, `dayWords`, `quarterText` |
| `rules.js` | `RULES` (id, title, formula, description; feeds methodology.html; `list-total` is a list's sum, decision 88), `EXTREME_HIGH` (20), `EXTREME_LOW` (0.2), `isExtremeSpread(rec)`, `formatSpreadMultiple(ratio)`, `multipleWords(ratio)`, `inputDates(inputs)`, `labelerKey(name)`, `distinctLabelers(labelers)`, `partDNameContext(rows)`, `nameWideTests(rows)`, `nameWide(row, ctx)`, `NAME_WIDE_PRODUCT_FACTOR` (3), `NAME_WIDE_MAKER_FACTOR` (1.5), `FEW_CLAIMS` (100), `timeGap(rows, sources)`, `TIME_GAP_FACTOR` (3), `NAME_OUTLIER_FACTOR` and `nameOutlier(row, ctx)` (kept for Sources and method; no longer a caveat), `mfpStatus(row, date)`, `medicaidFeeMedian(fees)`, `medicaidFormula(pack, fees, { placeholder })`, `MEDICAID_FEE_TYPES`, `parsePaid(text)`, `paidComparison(paid, summary)`, `paidLadder(paid, summary, generic)` and `LADDER_ORDER` (told a price: the card's figures for its quantity lowest first, with the reader's number among them; [decision 85](DECISIONS.md#85-told-a-price-your-number-among-the-cards-figures-and-what-to-ask-at-the-counter-n2)), `multipleBaseRate(summaries, card)` and `BASE_RATE_BELOW` (0.95; the press kit's base rate), `DEFAULT_EA_QUANTITY` (30), `DEFAULT_EA_OTHER_QUANTITY` (1), `QUANTITY_CHIPS`, `eaForm(rows)`, `packageAmount(description)`, `packageCount(description)`, `WHOLESALE_MIN_UNITS` (10), `packageStart(description)`, `defaultQuantity(product) → { qty, unit, reason, chips, form, start, placeholder, … }`, `unitTotal(record, qty)`, `partBPerNadacUnit(row)`, `partBCoinsurance(row)`, `referencePrice(row, { date, sources })`, `spread(nadacRec, refRec, opts)`, `describeSpread(ratio)`, `freshness(record, sourceInfo, todayIso)`, `summarizeProduct(rows, qty, { partDContext, date, fees, set, sources })`, `startingPrice(rows)` and `startingGeneric(rows)` (a search result's lines), `genericOnFile(rows, qty, { vars, words, placeholder })` (the corresponding generic CMS files on a brand's rows), `medicaidFillInputs(rows)`, `medicaidFill(rows, { oralSolid })`, `fillInputRecords(rec)`, `formatFillAmount(value, unit)`, `MDRP_UNIT_FOR`, `FILL_MIN_PRESCRIPTIONS` (11), `FILL_AGREE_SHARE` (0.9), `FILL_FLOOR_SHARE` (0.5), `FILL_CEILING_PACKAGES` (10), `FILL_CEILING_UNITS`, `FILL_DOLLARS_BELOW` (4), `FILL_DOLLARS_ABOVE` (20) and `FILL_FEE_ALLOWANCE` (22.17) (Medicaid's average fill, [decision 94](DECISIONS.md#94-owner-call-medicaids-average-fill-n4)), `sameYearNadac(rows, sources, unitWord)`, `sameYearLeads(lo, hi, same)`, `SAME_YEAR_LEAD_FACTOR` (1.25), `SAME_YEAR_FORMS`, `sinceJanuaryFirst(rows, sources)`, `productWeeklyMove(rows, nWeeks)` and `SINCE_JANUARY_FACTOR` (1.25) (price over time, [decision 95](DECISIONS.md#95-owner-call-price-over-time-the-same-year-check-and-the-since-january-line-n5)), `genericGap(brandRec, genericRec)`, `unitWordFor(s, unit)`, `unitRangeWords(s, range, dp)` and `unitGroupsWords(s, groups)` (per-unit prices in the card's words: the one copy the card, My list and the drug pages share, [decision 89](DECISIONS.md#89-the-final-stage-3-review-what-each-screen-and-sheet-says-and-where)) |
| `search.js` | `normalizeQuery`, `groupProducts(rows)`, `searchTables(doc)` (FDA's names and the negotiated-price drugs NADAC has no row for), `buildIndex(products, { aliases, negotiated, nadacAsOf })` (and `buildIndexSteps`, the same as a generator that pauses every 500 items, which the page runs a slice at a time), `search(index, query, { limit })`, `enterChoice(results)` (what Enter may open, or null to stay on the list), `suggest(index, query, { limit })`, `editDistance` |
| `related.js` | drug pages' links and the card's generic row: `cmpNatural(a, b)`, `epcName`, `epcClasses(product)`, `classIndex(products)`, `nonproprietaryNames(product)`, `siblings(product, products)`, `partDClaims`, `SIBLING_LIMIT` (24), `CLASS_STANDING_MIN` (3), `classStanding(product, classProducts)`, `related(product, products, index, n)`, `exactGenericSiblings(product, siblings)` (the products FDA and NADAC's names make an exact generic of a brand), `cardGeneric(product, siblings, summary, qty)` (the row at the card's quantity: per unit at Medicaid's average fill, decision 94), `genericOption(product, siblings, qty, opts)` (the generic row: `null`, `none`, `filed` or `linked`; [decision 84](DECISIONS.md#84-a-brands-generic-on-file-under-its-name-n1)) |
| `counter.js` | what to ask at the counter, on the card and the drug pages alike: `counterQuestions(summary, generic, { insulin })` (the questions in their fixed order, each `{ key, text }`), `askAtCounter(summary, generic, { insulin })` (`{ heading, context, questions, not_advice, copy }`; `copy` is the text "Copy these questions" puts on the clipboard, with no argument that could carry the reader's amount), `nadacFileDate(summary)` ([decision 85](DECISIONS.md#85-told-a-price-your-number-among-the-cards-figures-and-what-to-ask-at-the-counter-n2)) |
| `cite.js` | "Use this number", on the card and the drug pages alike: `citeNumber(summary, { build_id, page_url })` (`{ summary, intro, quote: { lines, text }, can, cannot, link: { url, note }, footnote, apa, bibtex, checks }`: the card's figures as sentences with state and dates, what they show and do not, a dated link, three citations and the government records to check), `asofView(summary, asof)` (what a dated link's `&asof=` says: `same`, `differs` or `bad`), `datedLink(summary)`, `CANNOT_KEYS`, `bibtexEscape`, `bibtexKey`, `queryValue` (RFC 3986), `nadacQueryUrl(dataset, ndc, asOf)`, `fdaNdcUrl(packageNdc)`, `partDRowUrl(dataset, brand, generic)` ([decision 87](DECISIONS.md#87-use-this-number-a-quote-that-survives-scrutiny-n8)) |
| `hash.js` | `parseHash(hash, { isName })` → `{ kind: 'default' \| 'card' \| 'anchor' \| 'bad' \| 'list' \| 'add', ... }`, the one reader of the address after `#` (`list`: the `#list=` value as written, for `parseList()`; `add`: a name and amount from a drug page's "Add to my list"); `hashFor(name, qty, paid, ndc, asof)`, `HASH_KEYS` (with `list` and `add`), `QUERY_MAX_CHARS`, `cleanName`, `clipText`, `nameKey`, `caselessNames` |
| `list.js` | "My list" ([decision 88](DECISIONS.md#88-my-list-one-list-one-sheet-to-bring-n3)): `LIST_MAX_ROWS` (20), `LIST_MAX_CHARS` (6,000), `listPart`, `listHash(entries)` (`#list=<name>*<qty>~<name>*<qty>`, percent-encoded, `* ~ ! ' ( )` too), `listLink`, `parseList(raw)` (bounded: characters, rows, a name's length, an amount's length, and the length `listHash()` writes the rows kept back at, so a link read whole is written back whole; says what it left out, with no count of a part it never read, [decision 89](DECISIONS.md#89-the-final-stage-3-review-what-each-screen-and-sheet-says-and-where)), `listNotes(parsed)`, `resolveList(entries, find)`, `addToList`, `removeFromList`, `listTotal(packs)` (RULES `list-total`: NADAC totals only, through `deriveRecord`), `listView(entries, { find, summarize, asOf, today })` (every row, figure, state, date and line the screen and the sheet show; a row at its card's stand-in amount keeps its figures, carries `standin`, and is left out of the sum), `listCount(m)`, `listText(view)` |
| `pack.js` | `packDrugs(doc) → compact` (format `openbill.pack/3`: columns, interned strings, and `TRANSFORMS`, which write once what an item repeats: the package NDC's dashes, a quoted string as a mark, a repeated value as `true`), `unpackDrugs(compact) → doc`, `createUnpacker(compact)`, the same a slice at a time and a chunk at a time (the items are in chunks of `CHUNK_ITEMS`, 2,000), `packedText(compact)` (the JSON text with one chunk a line) and `packedTextReader()` (reads that text as it arrives, a line at a time) — lossless: `unpackDrugs(packDrugs(doc))` deep-equals `doc`; `linkRows(doc) → rows` with `part_d`/`part_b` expanded from the tables |
| `report.js` | `issueUrl({ template, title, fields })` → prefilled GitHub issue-form URL |
| `help.js` | `HELP_ROUTES`, `HELP_PAGES`, `HELP_FIGURES` (the help-paying routes: each figure a published price record with the sentence it was read from), `HELP_RETRIEVED`, `HELP_HOSTS`, `isHelpHost(url)`, `isInsulin(product, names)` (FDA class `Insulin [EPC]` or `Insulin Analog [EPC]`, exactly; or, with no FDA class, an FDA name in `insulinNames(products)`), `helpView(today)`, `insulinView(today)` ([decision 79](DECISIONS.md#79-help-paying-official-routes-only-read-on-government-pages-n6)) |
| `esc.js` | `esc(value)` — HTML-escapes `& < > " '` and backtick; everything rendered goes through it |
| `sha256.js` | `sha256Hex(bytes)` → 64 lowercase hex digits; the page's check of the inline data where `crypto.subtle` is unavailable |
| `config.js` | `REPO_URL = 'https://github.com/destinjones/openbill'`, `APP_NAME = 'OpenBill'`, `SITE_URL`, `CITATION` (CITATION.cff's title, authors, version, release date and DOI, held equal to it by `tests/citation.test.js`) |

### Rules the page applies

- **Names** ([decisions 58](DECISIONS.md#58-nadac-is-called-the-average-invoice-price-f1) and
  [62](DECISIONS.md#62-one-name-per-medicare-figure-and-every-part-b-comparison-estimated-fx-06)):
  NADAC is "Average invoice price (NADAC)"; the Medicare figures are "Medicare negotiated price,
  {year}", "Medicare Part D gross cost, {data year}" and "Medicare Part B payment limit"; their
  comparison is "How the two compare"; the estimate is "NADAC + median Medicaid fee". Each is one
  slot in `words.js`, and `NOT_YOUR_PRICE` ("Medicare's price is not your price.") is on every
  screen that shows a Medicare figure.
- **Reference price** (rule `reference-price`; decisions [18](DECISIONS.md#18-reference-price-part-d-first-then-part-b-both-in-the-panel)
  and [60](DECISIONS.md#60-medicare-negotiated-prices-by-ndc-9-with-no-multiple-f3)): for each
  NDC, the first of these that it has:
  1. Medicare's negotiated price, when an entry for the row's own NDC-9 is in force on the day
     (`mfpStatus()`: the viewer's own calendar date on the card, decision 81, the NADAC file's
     date on the static pages). An entry applies from its `effective_date` through its `end_date`; with no end date
     it stays open.
  2. Part D's data-year gross cost for the matched name, when its unit equals the row's unit and
     CMS does not flag it as an outlier (a blank flag counts as not flagged, and the reason says
     so). NADAC measures retail pharmacies, and Part D is the Medicare program that covers drugs
     dispensed by pharmacies, so it comes before Part B.
  3. Part B's current-quarter payment limit, joined by exact NDC through the crosswalk and
     converted to the NADAC unit, when the package unit is reconciled and the product is not a
     pen under a pump-insulin code.

  A card shows the negotiated price only when every NDC of the product has one in force;
  otherwise Part D when any NDC has a usable Part D figure; otherwise Part B. Sources and method
  keeps every other usable figure (`alternates`): a negotiated-price card still shows Part D's
  there, and a Part B figure carries its coverage setting in its reason (Part B pays for a
  pharmacy drug only in specific settings).
- **No Medicare figure** (FX-11, [decision 68](DECISIONS.md#68-part-d-join-changes-and-a-reason-on-every-row-without-a-medicare-figure-fx-11)):
  under "We don't know yet" the card gives one reason line, turned from the row's own code
  (`part_d_unmatched`, `part_b_unmatched`, CMS's outlier flag, a Part D figure in another unit).
  Part D's reason leads, except for a pen under a pump-insulin code. With NDCs of different
  reasons the card says the one most of them share (the first by NDC on a tie), and each NDC's
  details give its own. The general `reason.fallback` line is used only when no line fills, and
  DATA-QUALITY.md counts those cards.
- **How the two compare** (rule `spread`; [decision 59](DECISIONS.md#59-how-the-two-compare-and-who-keeps-the-difference-f2)):
  the Medicare figure per unit ÷ NADAC per unit. `summarizeProduct()` gives the card one form
  (`compare.form`), the first of these that holds:
  1. `none`: there is no Medicare figure.
  2. `mfp`: the figure is a negotiated price. Never a multiple (F3): the card says so, and for an
     NDC whose NADAC is above the negotiated price it says why that shows no loss (the maker's
     refund to the pharmacy comes after the fill, off the invoice NADAC averages).
  3. `placeholder`: the starting quantity is a placeholder (FX-01, below). No multiple, no
     estimate and no paid difference until the reader sets an amount.
  4. `tiny`: the largest pack total is under half a cent (it shows as `<$0.01`). No multiple.
  5. `none`: no NDC of the product has a usable comparison; the reason says why.
  6. `extreme`: any ratio at or above `EXTREME_HIGH` (20) or at or below `EXTREME_LOW` (0.2),
     tested on the unrounded ratio, so 0.2046 does not qualify; near a threshold the card shows it
     as `formatSpreadMultiple()` does, "0.205×", never as the threshold's own "0.20×". The headline
     becomes `EXTREME_HEADLINE` ("These two figures may not measure the same thing"), the multiple
     is shown beside it, and the caveat says the two figures may not describe the same unit or
     product. The number is shown, never hidden, but the card does not lead with a plain sentence
     about it.
  7. `name_wide` (Part D only; FX-05, rule `name-wide-average`,
     [decision 66](DECISIONS.md#66-a-part-d-average-that-does-not-fit-the-names-products-is-not-compared-fx-05)):
     the Part D name fails a name-wide test (below). The hero says "Not compared", the headline
     names the Part D name, both figures are shown, and the multiple is in Sources and method only.
  8. `time_gap` (Part D only; FX-04, rule `time-gap`,
     [decision 65](DECISIONS.md#65-nadac-that-moved-threefold-this-year-is-not-compared-fx-04)):
     the product's NADAC moved `TIME_GAP_FACTOR` (3) times or more across the file's weeks (below). "Not
     compared", in the same way.
  9. `plain`: the multiple ("13.1×"; "a× to b×" across NDCs) and its sentence.

  So the lead caveat goes extreme, then name-wide, then time gap, then plain, as the wording spec
  orders them. Because the extreme form is decided first, an extreme gap under a flagged name or
  on a product whose NADAC moved keeps its multiple and the extreme headline: with the quantity
  set, 69 of the 97 extreme Part D cards in the 2026-11-04 data are under a flagged name, and 3
  more moved threefold.

  After the lead, in order: for Part D, the line that its data year and NADAC's year differ
  (`compare.partd.years`) and, under `FEW_CLAIMS` (100) claims, how few (owner call 7: the
  multiple stays); for Part B, what the limit is built from (`compare.partb.basis`) and, for a
  code that more than one company bills, how many (`compare.partb.shared`). Then, for a ratio of
  1.05 or more, that no public file says who keeps the difference (`compare.f2`, with the rebates
  line for Part D); below that, `compare.below`.
- **Every comparison is `estimated`.** Part D: one average for every strength and form under the
  name, a different year, and CMS's gross-cost basis before rebates (quoted from the Part D
  record's reason). Part B too, one labeler or many
  ([decision 62](DECISIONS.md#62-one-name-per-medicare-figure-and-every-part-b-comparison-estimated-fx-06)):
  the limit is built from makers' sales prices after discounts NADAC leaves out, plus 6%. Labelers
  are counted as companies for the shared-code line: `distinctLabelers()` folds case, punctuation
  and a trailing corporate suffix (Inc, LLC, Ltd …), and the reason quotes every spelling.
- **Name-wide tests** (`nameWideTests()`, owner call 1): over the rows whose own Part D figure is
  usable, a product's median is the lower median of its rows' NADAC per unit, and a name is
  flagged when (a) `flip`: one product's ratio to the name's average is 1.05 or more and another's
  is under 0.95; (b) `apart`: the highest product median ÷ the lowest is
  `NAME_WIDE_PRODUCT_FACTOR` (3) or more; or (d) `maker`: the name's average ÷ the average of the
  maker at which claims, makers sorted by average, first reach half (from `makers`) is
  `NAME_WIDE_MAKER_FACTOR` (1.5) or more. The card names the first that holds, in that order. The
  ratios are unrounded. A row joined to a `*` name by the multi-route rule is tested the same way
  ([decision 36](DECISIONS.md#36-the-owner-keeps-multi-route-part-d-averages-on-majority-route-rows) still
  binds). `nameOutlier()`, the old one-sided test at 20 times, still feeds Sources and method
  (`spread.name_outliers`) and no longer leads a caveat. A `partDNameContext()` keeps each name's
  rows, and `nameWide()` works out that name's test the first time a card asks for it, with the
  same result as `nameWideTests()` over all rows
  ([decision 78](DECISIONS.md#78-owner-call-a-load-budget-for-the-page)).
- **Time gap** (`timeGap()`, owner call 4): from `row.nadac_history`, any NDC whose highest weekly
  NADAC of the file's year ÷ its lowest is `TIME_GAP_FACTOR` (3) or more, or the product's weekly lower
  median, over the NDCs that carry a `series`, moving that much. The card gives the lowest and
  highest and the Part D data year.
- **Same year** (rule `same-year`, `sameYearNadac()` and `sameYearOf()`, [decision 95](DECISIONS.md#95-owner-call-price-over-time-the-same-year-check-and-the-since-january-line-n5)): on a Part D card
  in the plain, extreme or time-gap form, Part D's average per unit for its data year over the
  product's NADAC in the mid-year weekly file of that year (of the NDCs priced there in today's
  unit, the lower middle by value, ties by NDC), an `estimated` ratio through `deriveRecord()`. The
  card says "Same year: 2024 Part D $32.08457 per mL over NADAC $32.53955 per mL in the file of
  2024-07-03 = 0.99 times", its chip and "Medicare's price is not your price." in one paragraph,
  under the comparison's first line; with no figure, "We don't know yet" and why (`none`,
  `mixed_units`, `several`, `other_year`, `too_small`). Its caveats give how far one mid-year file is
  from the year's mean (`sources.nadac_same_year.stand_in`). On a plain card with one multiple,
  "Most of this gap is time." leads when the two multiples are more than `SAME_YEAR_LEAD_FACTOR`
  (1.25) times apart and the same-year one is nearer 1 than the square root of the card's
  (`sameYearLeads()`). Never on a negotiated-price, name-wide, held or Part B card.
- **Since January** (rule `since-january`, `sinceJanuaryFirst()`, `productWeeklyMove()`): when the
  product's weekly NADAC (the lower middle of its NDCs' values in each weekly file) moved
  `SINCE_JANUARY_FACTOR` (1.25) times or more in the NADAC file's year, and its NDCs in the year's first weekly
  file all had one value there, the card gives that value and today's for the amount shown, both
  `filed`: "Since 2026-01-07: $487.79 to $135.50 for 1 package (15 mL)". It says no cause, and that
  the NDCs under a product can change from one weekly file to the next. A static drug page of such a
  product draws every week of the year (an inline SVG step chart with presentation attributes only,
  under the site's CSP) and lists it in a table, one row per weekly file.
- A calculated record carries `period` only when every input shares it. Next to any calculated
  figure the card shows each input's own date or period (e.g. "NADAC eff. 2026-10-21 · Part D
  2024-01-01 to 2024-12-31"), never the oldest date alone.
- **Pack totals:** quantity × unit price, rounded half-up to cents; keeps the unit price's state
  (see above). A non-zero total under half a cent shows as `<$0.01`.
- **Starting quantity** (`defaultQuantity()`, decisions [48](DECISIONS.md#48-starting-quantity-by-dosage-form-preview-images-stay-png),
  [49](DECISIONS.md#49-starting-quantity-case-packs-tablets-and-films-under-the-tongue-fda-listing-outliers),
  [63](DECISIONS.md#63-a-placeholder-quantity-shows-no-multiple-no-estimate-and-no-paid-difference-fx-01)
  and [64](DECISIONS.md#64-a-product-starts-at-fdas-package-count-when-it-is-under-30-fx-02)):
  priced per EA, 30 for an oral solid and 1 for anything else. An NDC the FDA NDC Directory lists
  is an oral solid when its dosage form starts `TABLET`, `CAPSULE`, `LOZENGE` or `TROCHE` with
  route `ORAL` alone, or starts `TABLET` or `FILM` with route `SUBLINGUAL` or `BUCCAL` (alone,
  together or with `ORAL`). A product is an oral solid when every listed NDC is one, or when more
  than half of them are and its NADAC name has a tablet or capsule word (the reason then names
  each outlier listing). With no FDA listing, a NADAC description with an oral solid's word
  (`TABLET`, `CAP`, `CAPLET`, `SOFTGEL`, `ODT` …) and no other form or route word, or whose only
  such word is `SL`, `SUBLINGUAL` or `BUCCAL` next to a tablet or film word (`eaForm()`). When
  neither decides, 1, and the reason says so. An oral solid whose FDA-listed NDCs all give one
  count in a package (`packageCount()`) under 30 starts at that count, with chips count / 30 / 60 /
  90 (FX-02); otherwise the card offers 30 / 60 / 90 for an oral solid and 1 / 2 / 3 for anything
  else per EA, names the unit only where FDA's form is the unit itself ("1 patch"), else "1 unit
  (EA)", and shows the reason, which names FDA's form, under the quantity whenever it is not a
  plain month of a swallowed oral solid (`eaForm().plain`). Priced per ML or GM: one package when
  every FDA package description of the product gives the same amount, which is then its one chip;
  else 1. An NDC whose outermost package level is a `CASE`, or a `CARTON`, `BOX`, `PACKAGE` or
  `TRAY` of at least `WHOLESALE_MIN_UNITS` identical bottles, tubes, vials, jars or ampules,
  counts one inner unit instead (`packageStart()`: "40 CARTON in 1 CASE / 1 BOTTLE in 1 CARTON /
  60 g in 1 BOTTLE" is 60 g), unless that leaves the NDCs disagreeing, when the whole packages
  decide.
  A start of 1 that rests on no package reading (anything per EA that is not an oral solid, a
  product per ML or GM without one agreed amount, NDCs priced in different units) is a
  **placeholder** (FX-01): the card says it does not know how much one package holds and asks for
  the amount on the label, and shows no multiple, no estimate and no paid difference until the
  reader sets one. A placeholder whose product has **Medicaid's average fill** starts at that fill
  instead (`start: 'fill'`, below), held in the same way.
- **Medicaid's average fill** (rule `medicaid-fill`, `medicaidFill()`,
  [decision 94](DECISIONS.md#94-owner-call-medicaids-average-fill-n4)): units reimbursed ÷
  prescriptions, each summed over the product's NDCs in State Drug Utilization Data's national rows
  of the newest four quarters (`medicaidFillInputs()`), a `derived` record through `deriveRecord()`
  that keeps the exact quotient. An NDC counts when its one rebate program unit type maps to NADAC's
  unit (`MDRP_UNIT_FOR`: TAB, CAP, TDP, SUP and EA are each, ML and GM themselves); there is no fill
  when the NDCs that disagree carry more than a tenth of the prescriptions (`FILL_AGREE_SHARE`),
  under 11 prescriptions, under 0.1 of the unit, under half of FDA's smallest package in NADAC's
  unit (not for oral solids; per EA the smallest is 1), over 10 times FDA's largest or over
  `FILL_CEILING_UNITS` (1,000 each, 5,000 mL, 1,000 g), or when the amount reimbursed is under a
  quarter of NADAC's price for the same units or, less $22.17 a prescription
  (`FILL_FEE_ALLOWANCE`), over 20 times it, or when fee-for-service and managed care are over
  `FILL_TYPE_FACTOR` (3) times apart in units a prescription, each with over a tenth of the
  prescriptions ([decision 99](DECISIONS.md#99-the-final-stage-4-review-whose-total-it-is-one-fill-for-one-kind-of-count-and-a-year-that-turns)). Each refusal is a Missing with a `code` and a reason;
  with no fill the card says "We don't know yet" and why. A card that starts at it shows the chip
  "11.6 g, average Medicaid fill" (one decimal), the line "This is Medicaid's average fill, not your
  prescription. Check your label.", the fill with its `derived` chip and sources, its two totals
  set smaller, and its generic per unit; nothing is compared until the reader taps a chip or types
  an amount. An oral solid keeps 30 / 60 / 90 and shows "Medicaid's average fill for this product:
  52.0 tablets" on a line of its own. A static drug page keeps its start and gives a second total at
  the fill.
- **Coinsurance:** payment limit × the coinsurance percentage printed in the Part B file.
- **A brand's generic on file** (rule `generic-gap`; [decision 84](DECISIONS.md#84-a-brands-generic-on-file-under-its-name-n1)):
  a row under a brand card's title. `genericOnFile()` reads `row.generic_nadac`, NADAC's column
  Corresponding Generic Drug NADAC Per Unit (filed, with its own effective date), and gives its
  total for the card's quantity (`unitTotal()`, so it stays filed), a range when the rows list more
  than one value; a product with any `G` or `B-BIO` row gets no row. `genericOption()` links it to
  a product only when one is an exact generic sibling (`exactGenericSiblings()`: every NDC `G`;
  FDA's dosage forms, routes and strengths agree; NADAC's names agree on release, device and
  numbers) priced per the same unit whose own NADAC prices span every filed value (class A, the
  one with the most NDCs, then by `cmpNatural()`); otherwise it gives the figure unlinked (class B)
  or says the file lists none (class C). The multiple is the brand's lowest NADAC over the highest
  filed value (`genericGap()`, `derived`), never on a placeholder quantity; a brand whose highest
  NADAC is below the lowest filed value says so instead. The row never calls the generic the same
  medicine, and the card says "Ask your pharmacist or prescriber; do not switch on your own."
- **NADAC + the median Medicaid fee** (F4, rule `medicaid-fee-estimate`) and **what you were
  charged** (rule `what-you-paid`): [below](#nadac--the-median-medicaid-fee-estimated).
- **Freshness** (`freshness()`, [decision 57](DECISIONS.md#57-the-stage-2-refresh-schema-4-and-freshness-tiers)):
  a source is `stale` when its age passes `SOURCE_INFO[...].stale_after_days`, and NADAC is also
  `out of date` past `out_of_date_after_days`, with a line that says not to rely on the price.
  Age is counted from the file's own date for NADAC (stale after 14 days, out of date after 60),
  the FDA NDC Directory (30), the negotiated price file (92) and the fee table (183); from the
  start of a Part B quarter (100); and from the end of the Part D data year (913). A negotiated
  price that has ended with none after it is out of date: a newer CMS file is needed. A stale
  source is labelled on the card; it is never hidden or zeroed. The masthead names the file
  ("NADAC file of 2026-11-04"), never the week the reader is in.

### Honesty wording (in `HONESTY` in `src/core/words.js`, shown on the page and the methodology page verbatim)

- A price is a **range to expect**, never a quote.
- **Medicare's price is not your price.** Say so on every screen that shows it.
- State which dataset and which effective date produced every figure.
- If a source is stale or a file is empty, show that rather than a zero.
- Disclaimer footer: not medical advice, no warranty, other people's data can be wrong.

## `build.js` — the bundler and generator

- A tiny module bundler: reads `src/app/app.js` and every module it imports (transitively),
  orders them topologically, strips `import` lines and `export` keywords, wraps each module in
  its own function scope that returns its exports, and wires imports by destructuring. No
  third-party tooling. A module in `PRUNED` (`src/core/related.js`) keeps only the top-level
  declarations that the names the page imports from it reach (`pruneModule()`): the card's
  siblings and generic row, not the drug pages' class tables
  ([decision 84](DECISIONS.md#84-a-brands-generic-on-file-under-its-name-n1)). A name counts as used after a spread (`...NAME`), never after
  any other dot, and a `const` or `let` of more than one name is refused (`declaresMore()`), since a
  declaration is kept or dropped by its first name ([decision 89](DECISIONS.md#89-the-final-stage-3-review-what-each-screen-and-sheet-says-and-where)).
- Inlines: CSS (`src/app/styles.css`), fonts (`src/app/fonts/*.woff2` as `data:` URIs), the packed
  data, and the bundled script without its comments (`stripComments`; the build runs the result
  against an empty page). The packed JSON (`packedText`, one chunk a line) is ~7.9 MB, so
  build.js's own deterministic DEFLATE encoder (dynamic Huffman codes, decision 78) compresses it,
  and it is base64-encoded inside `<script type="application/json" id="openbill-data">` as
  `{ format: "openbill.inline/1", encoding, json_bytes, sha256, data }`. The data block comes
  after the script, so the script starts before the block arrives: where it can (over a network,
  in Chromium and, in the tests, WebKit), it inflates the base64 that has come and unpacks each chunk it completes while the rest
  downloads, and uses none of it until the whole block's length and sha256 check out; otherwise it
  reads the block whole when the page is parsed. Both use the browser's built-in
  `DecompressionStream("deflate-raw")` (Chrome/Edge 103+, Firefox 113+, Safari 16.4+), and the page
  says plainly if the browser cannot unpack it.
- Every page gets a CSP meta tag built from hashes of its own inline script and style:
  `default-src 'none'; script-src 'sha256-…'; style-src 'sha256-…'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'`.
  So: no inline `style=""` attributes, no inline event handlers, no `eval`.
- Generates `methodology.html` from `src/build/methodology.js` (`renderMethodology(ctx) →
  { title, description, bodyHtml }`, wrapped by build.js in the shared shell) and
  `docs/DATA-QUALITY.md` from `src/build/quality.js` (`renderDataQuality(doc) → markdown`).
- The page's data is `pageDoc(data/drugs.json)`: Part D's totals cut to what the page shows
  ([decision 92](DECISIONS.md#92-owner-call-what-part-d-spent-under-a-name-n7)), and the rows
  without `medicaid_use`; instead the lowest NDC of each product whose card uses Medicaid's average
  fill carries `medicaid_fill`, its two summed records without their reasons (or, for a placeholder
  with data and no fill, `{ missing, code, reason }`), from `pageFills()`
  ([decision 94](DECISIONS.md#94-owner-call-medicaids-average-fill-n4)). The rows lose
  `nadac_same_year` and `nadac_history.weekly` too: the lowest NDC of each product whose card can
  show the same-year check carries `same_year` (`{ value, effective_date, ndcs }`, or `{ ndcs: 0 }`
  for `none`), and of each with a since-January line `since_january`, from `pageTimes()`;
  `sources.nadac_same_year.page_blocks` is `true`, so a product without a block shows no check
  ([decision 95](DECISIONS.md#95-owner-call-price-over-time-the-same-year-check-and-the-since-january-line-n5)).
- Exports `buildAll() → { files: { [path]: content } }` with no side effects on import, so
  `tests/build.test.js` can check the committed files are in sync.

## The page (`src/app/`)

- `index.html` (shell with placeholders), `styles.css`, `app.js` (the only DOM code),
  `fonts/` (IBM Plex Sans + IBM Plex Mono, OFL, latin subset).
- Works from `file://`, offline, with zero network requests. On the website (https, or a local
  server), once the card is ready, `keepForOffline()` registers `sw.js` (`src/site/sw.js`) and then
  names `manifest.webmanifest`. The worker is network-first for the page's three addresses (the
  site's root, `index.html`, `openbill.html`) and keeps one copy of the page, used only when the
  network fails; it touches nothing else ([decision 90](DECISIONS.md#90-stage-3s-open-issues-and-a-copy-of-the-page-for-offline-use)).
- Phone-first: 44px minimum controls, 16px minimum input text, no horizontal scroll from
  360px up, light and dark via `prefers-color-scheme`.
- State lives in the URL hash (`#drug=<name>&qty=<n>`, with `&paid=` and `&ndc=` when the reader
  has them, and `&asof=<NADAC file date>` on a dated link from "Use this number", whose note comes after the figures, [decision 87](DECISIONS.md#87-use-this-number-a-quote-that-survives-scrutiny-n8), [decision 89](DECISIONS.md#89-the-final-stage-3-review-what-each-screen-and-sheet-says-and-where); "Your NDC", the note for `&ndc=`, comes after them too, [decision 90](DECISIONS.md#90-stage-3s-open-issues-and-a-copy-of-the-page-for-offline-use)), so a card is a shareable link.
  "My list" is `#list=<name>*<qty>~<name>*<qty>` and a drug page's "Add to my list" is
  `#add=<name>&qty=<n>`, which becomes a `#list=` address ([decision 88](DECISIONS.md#88-my-list-one-list-one-sheet-to-bring-n3)): no account, no
  storage, and the list screen's title is "My list: OpenBill", never a medicine's name. `src/core/hash.js` reads it: names match in any case,
  a bare `#NAME` opens a card, and a plain fragment such as `#main` or `#utm_source=reddit` leaves
  the card alone ([decision 53](DECISIONS.md#53-the-address-the-live-regions-and-the-time-before-the-data-arrives)).
- The state chip and the provenance line (source, file, effective date, retrieved date) are
  on the card, always visible, for every figure read from a file: the NADAC figure and the
  Medicare figure beside them, and the generic's figure under a brand's name with its chip there and
  its provenance line at the top of the notes (`genericNotesHtml`, decision 84). On a class A row (a
  link to the generic's card) the do-not-switch line is in the row, under the link; `placeGenericAsk()`
  moves it to the top of the notes on a card where it would push "Medicare's price is not your
  price." below the first screen ([decision 89](DECISIONS.md#89-the-final-stage-3-review-what-each-screen-and-sheet-says-and-where)), and again when the width or the
  orientation changes (`watchAskPlace()`, [decision 90](DECISIONS.md#90-stage-3s-open-issues-and-a-copy-of-the-page-for-offline-use)). A calculated
  figure (the comparison, the F4 estimate, the generic multiple) shows its chip and each
  input's own date or period (`calcText`, `f4SourceText` in app.js). A search result and the
  paid line show a chip only; their dates are on the card (FX-12, W18). The provenance panel
  (reason, explanation codes, NDCs, the formula) opens from the card.
- Every card has "Wrong? Tell us", a prefilled `wrong-price.yml` issue.
- After the quantity, a closed "Other strengths, forms and brands" lists `siblings()` as links to
  their cards (`othersHtml()`); a link keeps a quantity the reader set when the other product is
  priced in the same unit, never the amount typed, and the card it opens keeps that quantity as the
  reader's own ([decision 86](DECISIONS.md#86-every-cards-first-screen-after-the-sweep-f-c-fx-12s-last-items), [decision 89](DECISIONS.md#89-the-final-stage-3-review-what-each-screen-and-sheet-says-and-where)).
- "My list" ([decision 88](DECISIONS.md#88-my-list-one-list-one-sheet-to-bring-n3)): after "Other strengths", a 44 px "Add to my list"
  (`addFromCard()`) opens the list screen with the card's medicine at the card's amount (no amount
  for a stand-in; an amount in a row, typed or in the link, is the reader's own, [decision 90](DECISIONS.md#90-stage-3s-open-issues-and-a-copy-of-the-page-for-offline-use)), as a new
  history entry, so Back returns to the card. "My list (n)" (`#my-list`) sits beside the search
  box, in the flow, while the list holds anything. The list screen (`renderList()`, from
  `listView()`) has an add box with its own search (`runListSearch()`), a row per medicine (its
  card link, an amount checked like a card's quantity, the average invoice price total and
  Medicare's figure, each with its chip and date, and Remove), one "Medicare's price is not your
  price.", the sum, "Copy link", "Copy text" (`copyText()`) and "Print". Changes on the list screen
  replace the address (`replaceState`). On paper (`html[data-screen='list']`, `@page list-sheet`)
  it is a letter sheet: a table of the medicines with two blank columns, then the sources, the file
  dates, the build id and the honesty lines. Every printed page takes the light scheme's colours,
  whatever the screen's, and a printed card leaves out "Told a price?", "Add to my list" and "Other
  strengths", which do nothing on paper ([decision 89](DECISIONS.md#89-the-final-stage-3-review-what-each-screen-and-sheet-says-and-where)).

## Issue-form field ids (shared by `.github/ISSUE_TEMPLATE/*.yml` and `src/core/report.js`)

GitHub prefills issue forms from the URL only for text fields, so every id below stays an
`input` or `textarea`.

| template | field ids |
|---|---|
| `wrong-price.yml` | `product`, `ndc`, `figure`, `shown_value`, `source_file`, `what_is_wrong`, `evidence`, `build_id` |
| `missing-drug.yml` | `drug_name`, `ndc`, `where_seen`, `notes` |
| `bug.yml` | `what_happened`, `steps`, `device`, `build_id` |

## Tests (`node --test`)

`tests/*.test.js`: core units; `offline.test.js` (`src/site/sw.js` in a stand-in worker scope, and the manifest); `data.test.js` (schema and provenance shape on every record,
NDC join); `spotchecks.test.js` driven by `tests/spotchecks.json` (each entry names the
source file and how it was independently verified; at least ten must apply to the current
data, and a floor per source: 5 NADAC, 5 Part D, 3 Part B limits, 2 crosswalk, 3 negotiated
prices, 3 Medicaid fees, 8 State Drug Utilization Data, 2 rebate program unit types, 3 same-year
NADAC); `time.test.js` (decision 95: the same-year check and the since-January line on the real
data and on fixtures, the page's blocks against the full data, the lead at its boundaries and the
year rollover); `year.test.js` (31 December and 2 January with last year's NADAC file still the
newest: the negotiated price in force, what follows the files, and the static pages); `fill.test.js`
(Medicaid's average fill: every refusal at its boundary, the page's copy, and the four
hand-checked products on the real data); `pipeline.test.js`
(every fetcher and `build_drugs.py`, `check_refresh.py` and `reverify_spotchecks.py` on the tiny
files in `tests/fixtures/pipeline/`, with the network stubbed); `workflows.test.js` (Actions pinned
by SHA, required check names, the deploy gate, the CSP strings in `SECURITY.md`, and the weekly
refresh's triggers, permissions, steps, branch and fallback, read with `tests/yaml.js` and its push
and propose scripts run with `git` and `gh` stubbed; [decision 98](DECISIONS.md#98-owner-call-a-weekly-refresh-that-proposes-a-pull-request-and-never-merges));
`jsonld.test.js` and `discovery.test.js` (the schema.org check and the discovery files of
[decision 97](DECISIONS.md#97-static-pages-discovery-titles-structured-data-and-dates-fx-17)); `png.test.js` (the
preview cards' encoder against an independent reader); `build.test.js` (generated files in sync); `quality.test.js` (seven floors: at least 70% of
rows `filed`, an https URL on every source, a source URL on every record, no usd record at or
below 0, no multiple on a placeholder quantity, a data year on every Part D comparison, and a
reason line on every card with no Medicare figure); `words.test.js` (every slot's shape, its fact
ids and its length cap on the spec's samples, no banned phrase, and the Medicare line on every
slot that shows a Medicare figure); `readme.test.js` (the README's showcase figures and its slots); `docs-links.test.js` (every relative link and anchor
resolves; links into the website when `OPENBILL_SITE_DIR` is set; external links when
`OPENBILL_CHECK_EXTERNAL=1`); `site.test.js` and `press.test.js`
(the static pages and the press kit against the core); `gif.test.js` (the clip's encoder against
an independent decoder, `tests/gifdecode.js`). Browser checks live in
`tests/browser/*.spec.js` (Playwright), not picked up by `node --test`.

## Phase 2 and stage 2: the Medicaid fee estimate, "what you were charged", and the drug pages

### NADAC + the median Medicaid fee (`estimated`)

No free, reusable source of retail cash prices exists: the terms of the discount-card and
pharmacy sites forbid storing, scraping or harvesting their prices. So OpenBill copies, stores and
shows no one's cash price. Phase 2 modelled one pharmacy's published pricing on top of NADAC
(decision 39); stage 2 replaced that model with a figure built from government files only
([decision 61](DECISIONS.md#61-nadac-plus-the-median-state-medicaid-dispensing-fee-in-place-of-decision-39s-estimate)):

```
pack     = qty × NADAC per unit, rounded half-up to the cent
estimate = pack + the median state Medicaid professional dispensing fee, once per fill
```

in integer cents, as the card prints it. Aripiprazole 10 mg × 30 on the 2026-12-02 data:
$3.71 + $10.50 = $14.21.

- `medicaidFeeMedian(doc.medicaid_dispensing_fees)`: the median of `fee_low` (each plan's lowest
  standard tier) over the entries whose `type` is in `MEDICAID_FEE_TYPES` (`state`, `DC`) and that
  give a dollar figure. Texas gives only a formula and drops out; Guam and Puerto Rico are
  territories and are left out by type. On CMS's table for the quarter ending September 2026: 53
  entries, 50 used (49 states and DC), median $10.50, the fee Kansas, South Carolina and South
  Dakota set. The median is a `derived` record; a fee is what a state plan pays a pharmacy for a
  Medicaid fee-for-service fill, not anyone's cash price.
- `medicaidFormula(pack, fees, { placeholder })` gives the record: `kind: "usd"`,
  `state: "estimated"`, `source_name: "OpenBill calculation"`,
  `source_url: "methodology.html#medicaid-fee-estimate"`, the NADAC file and the fee table's PDF
  joined with ` + ` as `source_file`, and a reason that says it is an estimate for one fill, not a
  cash price and not a quote.
- The card labels it "NADAC + median Medicaid fee" and shows the formula. Nothing is compared
  with it as a multiple. On a placeholder quantity it is held ("We need the amount on your label
  to make this estimate."), and the fee is still given in Sources and method (owner call 12).

### "What were you charged?" (the reader's own number)

An optional input on the card, "What were you quoted or charged?", which "Told a price?" under the
title jumps to. The reader types an amount, and `paidLadder()` lists it among the card's own
figures for the same quantity, lowest first: the generic's average invoice price on a brand with
one, this product's, the NADAC + median Medicaid fee estimate and the Medicare figure, each with
its state, and the amount tagged "your number". One sentence gives its difference in dollars from
the average invoice price, worked out from unrounded totals: "For 30 tablets, $12.00 is $8.29 more
than this product's average invoice price." There is no multiple and no difference from the fee
estimate or a Medicare figure (owner call 6;
[decision 85](DECISIONS.md#85-told-a-price-your-number-among-the-cards-figures-and-what-to-ask-at-the-counter-n2)).
Under it, on every card, "What to ask" lists `askAtCounter()`'s questions with "Copy these
questions" and, where the browser has it, "Share these questions". On an unchanged start of 30 the card asks whether that is how many the reader got;
on a placeholder quantity the rows and the difference are held until the reader sets the amount; and the card
always adds, right under the rows and again in "What to ask", that insurance, coupons and discounts
change what people pay, so the difference is a question to ask the pharmacy, not proof of a mistake
([decision 89](DECISIONS.md#89-the-final-stage-3-review-what-each-screen-and-sheet-says-and-where)). OpenBill never sends or saves the amount; it
may ride in the URL hash (`&paid=12.00`) so a reader can share their own card, which also means the
browser's history keeps it (`PAID_PRIVACY` in `src/core/words.js` says so on the card and on
methodology.html, and `qty.privacy` says the same of the quantity, `&qty=`). `parsePaid()` refuses any text over `PAID_MAX_CHARS` (32) characters, or with
more than six whole-dollar digits, before any arithmetic; input must be a positive amount up to
`PAID_MAX_USD` ($100,000), else the card says why.

### Drug pages (built on deploy, not committed)

`tools/site.mjs` (run by `.github/workflows/pages.yml`) writes the site into `_site/`:

| path | what |
|---|---|
| `index.html`, `openbill.html`, `methodology.html`, `data/drugs.json` | as before |
| `drug/<slug>/index.html` | one static page per product, numbers in the HTML source |
| `class/<slug>/index.html` | one page per FDA pharmacologic class (EPC) listing its products |
| `class/index.html` | every class with its count of products (`renderClassIndexPage()`, [decision 97](DECISIONS.md#97-static-pages-discovery-titles-structured-data-and-dates-fx-17)) |
| `drugs/<letter>/index.html` | A–Z index of products |
| `drugs/index.html` | every letter with its count of products (`renderAzIndexPage()`); the app's, methodology's and every static page's A–Z link |
| `og/<slug>.png` | 1200×630 preview card per product, rendered with Playwright as a PNG (JPEG was tried and was 14.4% larger; [decision 48](DECISIONS.md#48-starting-quantity-by-dosage-form-preview-images-stay-png)), then written with a palette of up to 255 colours by `tools/png.mjs` ([decision 55](DECISIONS.md#55-the-refresh-harness-page-dates-smaller-preview-images-and-ci-hardening)) |
| `og/site.png` | the site's preview card (the showcase product); `openbill.html` and `methodology.html` point at it |
| `press/index.html` | the press kit: the showcase's figures, the build's counts and source dates, a paragraph to paste, the DOIs, contact, the honesty lines ([Press kit and reveal clip](#press-kit-and-reveal-clip)) |
| `press/*.png`, `press/*.gif` | its pictures: the wordmark, the three card screenshots, the reveal clips and a still; skipped by `--no-og` |
| `help/index.html` | help paying for a drug: the official routes of `src/core/help.js` with their figures, states and sources (`src/build/helppage.js`; [decision 79](DECISIONS.md#79-help-paying-official-routes-only-read-on-government-pages-n6)) |
| `assets/site.css`, `assets/fonts/*.woff2` | shared by the static pages (same origin) |
| `sw.js`, `manifest.webmanifest` | the page's offline helper (`src/site/sw.js`, as it is) and its web app manifest (`webManifest()`), which the page registers and names on the website only ([decision 90](DECISIONS.md#90-stage-3s-open-issues-and-a-copy-of-the-page-for-offline-use)) |
| `sitemap.xml` | every page; `lastmod` from the data's last commit and `PAGES_REWRITTEN` ([decision 55](DECISIONS.md#55-the-refresh-harness-page-dates-smaller-preview-images-and-ci-hardening)) |
| `robots.txt`, `google<token>.html`, `BingSiteAuth.xml` | only when the site is at its host's root, and only for a token in `VERIFICATION` (`src/build/discovery.js`); neither, today ([decision 97](DECISIONS.md#97-static-pages-discovery-titles-structured-data-and-dates-fx-17)) |

- `slugify(name)` in `src/core/slug.js`: lowercase ASCII, `&` → `and`, any other run of
  non-alphanumerics → `-`, trimmed. `siteSlugs(names)` gives product pages their slugs: a name
  whose slug no other name shares keeps it; names that share one (today "MICONAZOLE 7 CREAM" /
  "MICONAZOLE-7 CREAM" and "TIOCONAZOLE 1 6.5% OINTMENT" / "TIOCONAZOLE-1 6.5% OINTMENT") each get
  `-` plus the first 8 hex digits of the SHA-256 of their exact name, so none is picked to keep
  the plain URL; a clash after that fails the build. The app's "Shareable page" link uses the
  same function. Class slugs use `uniqueSlugs()`, which fails on any collision
  ([decision 46](DECISIONS.md#46-product-names-that-share-a-slug-each-get-a-suffix-from-their-own-name)).
- `404.html` (absolute links, `noindex`) is written too. Class pages with fewer than 3 products
  are published but left out of `sitemap.xml`; a data page's `lastmod` is the later of the last commit
  touching `data/drugs.json` and `PAGES_REWRITTEN` in `src/build/drugpage.js`, which a person moves when
  a change rewrites what the pages say across the site; "Data changed" is that commit alone. `tools/site.mjs` empties a non-empty `--out` only when it holds the
  `.openbill-site` marker it writes, and never one holding `.git`.
- Static pages have **no JavaScript**: CSP `default-src 'none'; style-src 'self'; font-src 'self';
  img-src 'self' data:; base-uri 'none'; form-action 'none'`. They link to the app card
  (`../../#drug=…`) for the interactive version. The app stays one self-contained page.
- Each drug page: unique `<title>` and meta description built from its own numbers; canonical
  URL; `og:*` and `twitter:*` tags with its own `og/<slug>.png` (`og:image:type` `image/png`); the
  title, description and preview alt text quote the pack total at the starting quantity; a brand's
  generic row under the `h1`, a plain link for class A ([decision 84](DECISIONS.md#84-a-brands-generic-on-file-under-its-name-n1));
  the card's figures with state chips and source lines in the HTML, then the same figures lowest
  first without a reader's row, and "Check a price you were told", a link to the app card at the
  same quantity, and "Add to my list", a link to the app's list screen with this medicine at the
  page's amount (`#add=<name>&qty=<n>`, `addHash()`; [decision 88](DECISIONS.md#88-my-list-one-list-one-sheet-to-bring-n3)); "What to ask" right after the card (`askAtCounter()`, the card's list); "Use this
  number", closed, after it (`citeNumber()`, as plain text and links, the claims "You cannot say"
  without their reasons, which methodology.html gives: [decision 87](DECISIONS.md#87-use-this-number-a-quote-that-survives-scrutiny-n8)); prose
  generated from its data (what it is, its average invoice price, what Medicare's files show, the
  NADAC + median Medicaid fee estimate); a table of its other strengths, forms and
  brands (`siblings()`, up to `SIBLING_LIMIT` rows) with each one's NADAC and Medicare figures per
  unit, states and source lines; where its NADAC price sits in each FDA class (`classStanding()`,
  the middle a real filed record); for more than 6 NDCs, a labeler table and the dates its prices
  took effect; questions only where the page does not already answer them; links to its class
  page and up to 5 related products in the same class. What every page shares (what NADAC and
  Medicare measure, how the two compare, negotiated prices, the Medicaid fee estimate, the
  starting quantity, the honesty rules) is
  a link into methodology.html (`LINKED_ANCHORS`), not a repeated paragraph
  ([decision 52](DECISIONS.md#52-drug-pages-link-the-explanations-they-share-and-add-their-own-comparisons)).
  After `</main>`, a print-only sheet (`sheetHtml()`): one row of the list's printed table with
  its two blank columns, "Cash price they quote" and "My plan's copay", the note that OpenBill never
  asks for them, and the build line. On paper (`@media print` in `src/site/site.css`, for a body
  holding the sheet) the page shows its title, the sheet and the footer's sources and honesty
  lines, on one letter page; it is outside `<main>`, so decision 52's measure does not count it.
  `node tools/uniqueness.mjs` measures how much of each page is its own text
  (`src/build/uniqueness.js`); `tests/site.test.js` holds every page to a floor.
- JSON-LD (`@graph`, `pageLd()`): a `WebPage` (the page's title and meta description, canonical
  `url` and `@id`, `isPartOf` the `WebSite`, its `breadcrumb`, `dateModified` = the sitemap's
  `lastmod`) whose `mainEntity` is the `Drug` and whose `mentions` are the `DrugCost` entries, each
  with a `costOrigin` naming its file and the date it was retrieved (and a reimbursement cap with a
  schema.org URL as its `costCategory`); the `BreadcrumbList`; the `Drug`, which has no `cost` property in schema.org; and
  `FAQPage`, when the page has questions, answered from the page's own data. Not
  `Offer`/`PriceSpecification`, which would claim something is for sale. Class pages are a
  `CollectionPage` whose `mainEntity` is a `DrugClass`; letter and index pages are
  `CollectionPage`s. Every number in JSON-LD equals the one in the HTML, and `ldProblems()` in
  `tests/schemaorg.js` holds every graph to schema.org's types and properties
  ([decision 97](DECISIONS.md#97-static-pages-discovery-titles-structured-data-and-dates-fx-17)).
- `identity.pharm_classes`: FDA's `PHARM_CLASSES` from `product.txt` for the row's exact package
  match, split into entries at each `, ` that follows an entry's closing `]` (a few names contain
  `, `, e.g. `Anti-Inflammatory Agents, Non-Steroidal [CS]`), each entry kept once in FDA's order
  (e.g. `["Factor Xa Inhibitor [EPC]", "Factor Xa Inhibitors [MoA]"]` for ELIQUIS 0003-0894-21);
  left out (never null or `[]`) when FDA gives none or its product records disagree; never taken
  from another package of the product code. Classes use the `[EPC]` entries. Counts:
  `identity_with_pharm_classes`, `epc_classes`, `identity_pharm_classes_ambiguous`.
- A project site's `robots.txt` is the domain owner's (`destinjones.github.io/robots.txt`), so
  none is generated here; `node tools/site.mjs --robots` prints the one that host could serve,
  and the sitemap is submitted directly. A site at a host's root gets `robots.txt` from
  `robotsTxt()` ([decision 97](DECISIONS.md#97-static-pages-discovery-titles-structured-data-and-dates-fx-17)).
- A drug page's "On this page" row (`jumpNav()`) follows "What to ask": its sections, then
  "Search all drugs". Every static page's footer links `drugs/` and `class/`, and says when the data
  changed and when the page was updated. Printed, a static page hides its skip link, breadcrumbs,
  letters, that row and the footer's links.

### Showcase

The default card, README, screenshots and the site's preview card use
**ARIPIPRAZOLE 10 MG TABLET at 30**. On the NADAC file of 2026-12-02 the average invoice price
(NADAC) is $3.71 (30 × $0.12366, eff. 2026-11-18, over 31 NDCs); Medicare Part D gross cost,
2024, is $46.50 (30 × $1.5499353611, the 2024 average for generic aripiprazole); how the two
compare: 12.5×, `estimated`; NADAC + median Medicaid fee $14.21 ($3.71 + $10.50). Chosen as a
widely used generic with a large, non-extreme gap whose Part D row excludes ODT and injectable
forms (checked in the raw Part D file); its name passes the name-wide tests and its NADAC did not
move threefold, so the card shows the multiple. `node tools/showcase.mjs` prints these figures
for a refresh, and `tests/readme.test.js` holds the README to them.

### Press kit and reveal clip

`press/index.html` (`src/build/presspage.js`) is written on every build, `--no-og` or not, and
listed in the sitemap ([decision 51](DECISIONS.md#51-launch-assets-a-press-kit-and-a-reveal-clip-built-on-every-deploy)).
It has no script, the site CSP and `assets/site.css`, and links one folder up (`../`). Its numbers
are the showcase's `drugFacts()` and the model's counts; its DOIs come from `CITATION.cff`
(`citationDois()`). `revealFacts()` stops the build for a showcase without a pack total, a
Medicare figure, or a comparison the card shows as a multiple that is not extreme.

The image step of `tools/site.mjs` also renders `pressMediaFiles()` into `press/`:

| file | what |
|---|---|
| `openbill-wordmark.png`, `openbill-wordmark-on-dark.png` | the stamp, dark and light ink, transparent, 960×320 |
| `card-360.png`, `card-360-dark.png`, `card-desktop.png` | `tools/shots.mjs` on the deployed `openbill.html` (it must open on the showcase) |
| `openbill-reveal.gif`, `openbill-reveal.png` | the reveal clip, 1200×675, and a still of its last frame |
| `openbill-reveal-9x16.gif` | the reveal clip, 540×960 |

The reveal clip (`tools/record.mjs`) is 6.00 s at 12.5 frames a second and loops. Its frames
are `revealTimeline()` states rendered by `renderRevealHtml()` (`src/build/reveal.js`,
`src/site/reveal.css`) in Chromium with JavaScript off and every request refused, then encoded
by `tools/gif.mjs` (median-cut palette, changed-rectangle frames, LZW; no dependency). "How the
two compare" counts up from 1.0× and settles on core's value with its chip and sentence. The GIF comment names the
figures and the sha256 of `data/drugs.json`. A clip over 3 MB stops the build. The README
embeds the deployed `press/openbill-reveal.gif`.
