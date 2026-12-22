# Data sources

Every number in `data/drugs.json` comes from one of the files below, read by
`tools/build_drugs.py` from `tools/cache/` after its sha256 has been checked against
`tools/cache/manifest.json`. Fetch them with `python tools/fetch_all.py` (skips anything unchanged
on the server; `--offline` never touches the network; `--force` downloads again).

The source ids (`nadac`, `fda_ndc`, `partd`, `asp_limits`, `asp_crosswalk`, `mfp`,
`medicaid_fees`, `sdud`, `mdrp`, `nadac_same_year`) are the keys of `sources` in `data/drugs.json` and of the
manifest. Dates below are those of the files in the current build (NADAC as of 2026-12-02),
retrieved 2026-12-03 (`nadac`, `fda_ndc`, `mfp`), 2026-12-09 (`sdud`, `mdrp`, `nadac_same_year`), 2026-11-08
(`medicaid_fees`) and 2026-10-18 (`partd`, `asp_limits`, `asp_crosswalk`). `retrieved_date` is the UTC date of the download. One source is not read by a
script at all: the state dispensing fees are transcribed by hand into
`tools/sources/medicaid_dispensing_fees.csv`, and the PDF is cached only to prove the
transcription is of that file.

| id | what it is | publisher | current file | as of / period | rows used |
|---|---|---|---|---|---|
| `nadac` | NADAC weekly reference prices | CMS, via data.medicaid.gov | `nadac-national-average-drug-acquisition-cost-12-02-2026.csv` (125.6 MB) | as of 2026-12-02 (newest of 48 weekly files) | 30,157 current NDCs |
| `fda_ndc` | FDA NDC Directory | FDA, CDER | `ndctext.zip` (10.9 MB; `product.txt`, `package.txt`) | Last-Modified 2026-12-02 | 117,103 products, 219,886 packages |
| `partd` | Medicare Part D Spending by Drug | CMS, Office of Enterprise Data and Analytics | `DSD_PTD_RY26_P04_V10_DY24_BGM.csv` (5.3 MB) | data year 2024 (2024-01-01/2024-12-31); catalog modified 2026-06-25 | 3,625 "Overall" rows |
| `asp_limits` | Medicare Part B payment limit file | CMS | `october-2026-medicare-part-b-payment-limit-files-final.zip` | quarter 2026-10-01/2026-12-31; posted 2026-09-17 | 918 HCPCS codes |
| `asp_crosswalk` | ASP NDC-HCPCS crosswalk | CMS | `october-2026-ndc-hcpcs-crosswalk-final.zip` | quarter 2026-10-01/2026-12-31; posted 2026-09-17 | 7,403 NDC lines |
| `mfp` | Medicare negotiated prices ("maximum fair prices") | CMS, Medicare Drug Price Negotiation Program | `selected-drug-list-mfp-data-file-20261125.zip` (60.3 KB; served as `cms_negotiation_program_selected_drug_list_and_maximum_fair_price_data_file_20261125.zip`) | file of 2026-11-25; prices from 2026-01-01, 2027-01-01 and 2028-01-01 | 736 rows, 200 NDC-9s with a row that applies, 39 selected drugs |
| `medicaid_fees` | State Medicaid dispensing fees (hand transcription) | CMS, medicaid.gov | `medicaid-prescription-reimbursement-quarter-ending-sep-2026.pdf` (536.0 KB, 32 pages) | quarter ending September 2026; posted 2026-10-22 | 53 entries (50 states, DC, Guam, Puerto Rico) |
| `sdud` | State Drug Utilization Data, national rows (State XX) | CMS, via data.medicaid.gov | `sdud-national-2025q3-2026q2.csv` (27.7 MB, assembled from the 2025 and 2026 datasets) | 2025 Q3 to 2026 Q2 (2025-07-01/2026-06-30); datasets modified 2026-11-24 | 319,800 national rows (81,832 suppressed), 50,908 NDCs; 27,793 NADAC rows |
| `mdrp` | Drug Products in the Medicaid Drug Rebate Program: NDC, year, quarter, unit type | CMS, via data.medicaid.gov | `mdrp-unit-types-2025q1-2026q3.csv` (7.5 MB) | 2025 Q1 to 2026 Q3; dataset modified 2026-11-09 | 331,263 rows, 54,183 NDCs; read for the four SDUD quarters |
| `nadac_same_year` | NADAC's own file of Part D's data year, every weekly file of 2024 | CMS, via data.medicaid.gov | `nadac-national-average-drug-acquisition-cost-12-25-2024.csv` (129.7 MB) | 52 weekly files, 2024-01-03 to 2024-12-25; read at the mid-year file of 2024-07-03 | 29,323 NDCs in that file; 22,660 current rows priced there in today's unit |

Join results in the current build: identity 27,178 of 30,157 rows (90.1%); Part D 20,024 rows
(66.4%) pointing at 1,558 Part D names (19,937 rows and 1,554 names before the cut-name join of
decision 91; 19,232 rows before the join changes of 2026-11); Part D totals for 2,004 names, 2,292
cards showing one (decisions 92 and 99); Part B 1,428 rows (4.7%) pointing at 138 HCPCS codes, 1,343 of those rows with the package unit
reconciled to the NADAC unit; negotiated prices on 186 rows (120 descriptions), the prices of 117
of the file's 200 NDC-9s with a row that applies, with the other 83 listed in `mfp_without_nadac`; Medicaid use
on 27,793 rows (24,100 with prescriptions), from which 981 cards start at Medicaid's average fill and
3,284 oral tablet and capsule cards show it on a line (decisions 94 and 99); NADAC in the mid-year file of 2024 on
22,660 rows, from which 1,986 cards show the same-year check and 307 say why there is none, and every
row's weekly NADAC of the file's year, from which 1,005 cards show a since-January line ([decision 95](DECISIONS.md#95-owner-call-price-over-time-the-same-year-check-and-the-since-january-line-n5)). `counts` in `data/drugs.json` breaks every null down by reason.

Counts inside the `nadac`, `fda_ndc`, `partd`, `asp_limits` and `asp_crosswalk` sections below
that say "today" or name a build date were measured on the build they name (most on that of
2026-10-14 to 2026-10-18; "today" in the schema section below is the 2026-12-02 build), and the
rules they illustrate are unchanged; the current build's own
counts are always the ones in `counts`.

## How `data/drugs.json` stores the figures (schema `openbill.drugs/5`)

The contract is [ARCHITECTURE.md](ARCHITECTURE.md) (section "`data/drugs.json` — schema
`openbill.drugs/5`"). Schema `openbill.drugs/5` (stage 4) is `/4` plus `part_d_totals`, Part D's
total for a name ([decision 92](DECISIONS.md#92-owner-call-what-part-d-spent-under-a-name-n7), below); the join of names CMS cut at 30 characters
([decision 91](DECISIONS.md#91-part-d-names-cms-cut-at-30-characters)) adds no field. Schema `openbill.drugs/4` is `/3` plus the negotiated prices and the state
dispensing fees, and, from the stage 2 data work, the weekly NADAC history, the join's own reason
on every row without a Part D or Part B figure, CMS's per-maker Part D rows, FDA's name table and
the top Part D names (the points marked "new in `/4`" below). The contract gives their shape;
these points give where each comes from and today's counts, and `tests/data.test.js` holds the
file to both. In short:

- **Per NDC, on the row:** the NADAC record (and the corresponding generic NADAC where the NADAC
  row lists one), the FDA identity (with `pharm_classes`, FDA's pharmacologic classes for the
  product, where FDA gives any), and the crosswalk's package figures for that NDC
  (`part_b.bill_units_per_package`, `package_size`, `package_qty`, `package_unit`).
- **Per NDC, on the row: `medicaid_use` (added to `/5` by [decision 94](DECISIONS.md#94-owner-call-medicaids-average-fill-n4), with no schema bump).**
  An NDC with any row in State Drug Utilization Data's four quarters carries `{ units?,
  prescriptions?, reimbursed?, fee_for_service?, unit_types, suppressed_rows }`: `units` (kind `quantity`, `per` the
  NDC's one rebate program unit type, or no `per` when the quarters give it two), `prescriptions`
  (kind `count`, per `prescription`) and `reimbursed` (kind `usd`, no `per`), each summed over the
  NDC's unsuppressed national rows of the four quarters, fee for service and managed care, and each
  left out when it is 0; `fee_for_service`, `[units, prescriptions]` of the fee-for-service rows
  alone, left out when they have none (22,831 rows have it, [decision 99](DECISIONS.md#99-the-final-stage-4-review-whose-total-it-is-one-fill-for-one-kind-of-count-and-a-year-that-turns)); `unit_types`, the unit types the rebate program file gives the NDC in those
  quarters (`[]` when it lists none); and how many of its rows CMS suppressed. Each record's
  `effective_date` is the period's start and `period` is set. Today 27,793 rows: 24,100 with
  prescriptions, 3,693 with every row suppressed, 24,092 with an amount reimbursed; one unit type
  on 27,736, none on 42, two on 15. Whether the unit is NADAC's, and the fill, are for `src/core`
  (`medicaidFill()`). Details in [`sdud`](#sdud--state-drug-utilization-data-national-rows) below.
- **Per Part D name, in `part_d_names`:** CMS publishes one Part D figure per brand name +
  generic name, so it is written once, keyed `"<Brnd_Name>|<Gnrc_Name>"` with CMS's exact strings
  (e.g. `Eliquis|Apixaban`), holding `brand_name`, `generic_name`, `avg_per_unit`, `claims`,
  `outlier` (`true` for flag 1, `false` for 0, `null` where the flag is blank in the file), and
  `makers` and `makers_skipped` (new in `/4`, below). A row
  carries `part_d = { key, basis }`, plus `route_from: "fda_product"`, `route`, `product_ndc`
  (FDA's `PRODUCTNDC` as FDA writes it) and `inner_of` (the FDA packages of that product whose
  description prints the NDC inside them) when its join to a name marked `*` depends on a route
  taken from FDA's product record (rule 6 below). There is one entry per Part D "Overall" row
  that at least one
  NDC joined: 1,558 today (1,554 before the cut-name join of decision 91; 1,456 in the 2026-11-04
  build before the join changes of 2026-11, below). Every NDC that points at an entry is priced by
  NADAC in the same unit, and `avg_per_unit.per` is that unit (1,158 entries per EA, 295 per ML,
  105 per GM).
- **Per HCPCS code, in `part_b_codes`:** CMS publishes one payment limit per code, so it is
  written once per code some row joins (138 today), holding `hcpcs`, `hcpcs_dosage`,
  `short_description` (null for CPT codes), `payment_limit`, `coinsurance_pct` and `labelers`.
  A row carries `part_b = { hcpcs, ... }` with its own package figures.
- **Dates of period data.** A Part D or Part B record's `effective_date` is the **start** of its
  period and `period` is always set: Part D data year 2024 records are effective 2024-01-01 with
  period `2024-01-01/2024-12-31`; the October 2026 Part B records (limit file and crosswalk) are
  effective 2026-10-01 with period `2026-10-01/2026-12-31`. NADAC records keep the NADAC row's own
  Effective Date and have no period.
- **Records.** Every number is a record with the fields in the contract's record table and no
  others; optional fields (`as_of_date`, `per`, `period`) are left out rather than written as
  null. `package_size` is kind `quantity`, with `per` set to the package unit only when that unit
  is reconciled to the NADAC unit (below); the 85 unreconciled sizes have no `per`, because the
  crosswalk does not state the unit. Every record in the file is `filed` (110,035 records in the
  2026-12-02 build at `/5`: the 100,132 of `/4`, the 9,895 of `part_d_totals` and the 8
  `avg_per_unit` and `claims` records of the 4 names the cut-name join adds net. At `/4`, each
  shared table record counted once: 60,314 of them are the weekly history's
  lows and highs, 900 the negotiated prices (616 on rows, 284 in `mfp_without_nadac`) and 104 the
  state fees. In the 2026-11-04 build, 99,610: 38,562 `/3` records, 642 that came with the
  negotiated prices and fees, 60,204 history lows and highs and 202 `avg_per_unit` and `claims` records of
  the 101 Part D names the join changes reach).
- **Per NDC-9, on the row: `mfp` (new in `/4`).** A row whose NDC-9 (the first 9 digits of its
  NDC-11) is in CMS's negotiated price file carries `mfp = { ndc9, selected_drug, ingredient,
  ipay, ndc11_listed, prices }`: `ndc9` as CMS writes it (`00003-0894`), the selected drug and
  ingredient as CMS spells them, `ipay` (the initial price applicability year: 2026, 2027 or
  2028; the first, when CMS lists the NDC-9 under two, as it does Tradjenta's for its
  renegotiated price), `ndc11_listed` (whether CMS lists the row's own NDC-11, not only its NDC-9),
  and every price entry of that NDC-9 that does not end before it starts, ordered by start date.
  Each entry is `{ effective_date, end_date, unit_price?, price_30day? }`; `end_date` is `null`
  when the file gives none. An entry with a start date and neither price would be one CMS has
  listed before setting the price, and is written so, never as 0; the file of 2026-11-25 has
  none (every IPAY 2028 drug still in the program has its prices). The two prices are records of
  kind `usd`, `per` `unit` and `per` `30-day equivalent supply`, with `effective_date` the entry's
  start and `as_of_date` the file's date (2026-11-25); the per-unit price's reason names the IPAY
  of its own row. These are the only records in the file whose `effective_date` may be later than
  the source's as-of date: the 2027 and 2028 prices are listed now. Which entry applies on a given
  day is for `src/core`, not the builder. Details in [`mfp`](#mfp--medicare-negotiated-prices) below.
- **Per NDC-9 no NADAC row has, in `mfp_without_nadac` (new in `/4`).** Keyed by the 9 digits
  (`579620007`), holding `ndc9`, `selected_drug`, `ingredient`, `ipay`, `ndc11s` (the NDC-11s CMS
  lists under it), `reason` (one of two texts: the NADAC file has no row with this NDC-9 but has
  rows with another NDC-9 of the same drug, or has no row of this drug at all) and `prices` as on
  a row. 83 entries today.
- **Per jurisdiction, in `medicaid_dispensing_fees` (new in `/4`).** Keyed by the jurisdiction as
  CMS names it (`Ohio`, `District of Columbia`, `Guam`), holding `jurisdiction`, `type` (`state`,
  `DC` or `territory`), `tiered`, `fee_low` and `fee_high` (records of kind `usd`, `per`
  `prescription`, effective 2026-09-30, the end of the quarter the table describes, with
  `as_of_date` 2026-10-22, the day CMS posted it; both left out where the table gives no figure),
  `fee_text`, `formula`, `nadac_named`, `nadac_basis`, `page` and `note`, as transcribed. Not
  joined to rows: the table is per state plan, not per drug. Details in
  [`medicaid_fees`](#medicaid_fees--state-medicaid-dispensing-fees-hand-transcription) below.
- **Per NDC, on the row: `nadac_history` (new in `/4`).** `{ from, low, high, series? }` from the
  weekly files the yearly NADAC file stacks: `from` is the first week the NDC is priced in its
  current unit, `low` and `high` are NADAC records (kind `usd`, `per` the row's unit) of the lowest
  and highest `NADAC Per Unit` filed for it in those weeks (the earliest week on a tie), each with
  `as_of_date` the week it was filed in and `effective_date` the rate's own date. `series` is there
  only on the NDCs of a NADAC description whose weekly lower median could move 3x or more: runs
  `[first week index, last week index, NADAC per unit]` over `sources.nadac.history.weeks`.
  Details in [`nadac`](#nadac--national-average-drug-acquisition-cost) below.
- **Per NDC, on the row: `part_d_unmatched` and `part_b_unmatched` (new in `/4`).** A row with no
  Part D figure carries `part_d_unmatched = { code, name?, units?, start? }`: `code` is one of the
  reason codes in [`partd`](#partd--medicare-part-d-spending-by-drug) below, `name` the Part D
  `Brnd_Name` the code is about when there is one (5,357 rows), `units` the NADAC unit counts behind
  `mixed_units` (`{"EA": 4, "ML": 1}`), and `start` FDA's start-marketing date behind
  `not_in_data_year`. A row with no Part B figure carries `part_b_unmatched`: `not_in_crosswalk`
  (28,711 rows) or `ambiguous_crosswalk` (18). `src/core` turns each code into the reader's
  sentence. Before, the rows carried no reason, and the page gave 2,579 of its 2,681 cards with no
  Part D figure one shared 448-character paragraph.
- **Per Part D name: `makers` and `makers_skipped` (new in `/4`).** CMS's per-manufacturer rows
  under the name, in the file's order, each `[Mftr_Name, Tot_Clms, Avg_Spnd_Per_Dsg_Unt_Wghtd]` for
  the data year, as numbers (`sources.partd.maker_columns` names the columns). A maker row with no
  claims or no average in the year is left out and counted in `makers_skipped` (0 today). 6,234
  maker rows over the 1,558 names; 717 names have more than one maker. They are values, not
  records: they come from the same file and year as the name's `avg_per_unit` record, whose
  provenance they share.
- **FDA's names, in `fda_names` (new in `/4`).** FDA's proprietary names (upper case, spaces
  folded) → the distinct nonproprietary names FDA lists under each, for the product file's
  `HUMAN PRESCRIPTION DRUG` records whose proprietary name is not their nonproprietary name: 4,048
  names, 181 of them with more than one (`OZEMPIC` → `oral semaglutide`, `semaglutide`). Search
  can then name the generic of a brand, including drugs NADAC has no row for at all (`XTANDI` →
  `enzalutamide`). FDA's own fields only, no other list. OTC records are left out: with them the
  table had 32,482 names and added about 1 MB to the page.
- **Per Part D name, in `part_d_totals` (new in `/5`).** Part D's total for a name
  ([decision 92](DECISIONS.md#92-owner-call-what-part-d-spent-under-a-name-n7)), keyed by CMS's `Brnd_Name` exactly as written (`Ozempic`). An
  entry is built only for a name that is, letter for letter (spacing and case aside), an FDA
  proprietary name: a key of `fda_names`, or the proprietary name of a prescription NDC in the NADAC
  file. The name must have exactly one Overall row with a positive `Tot_Spndng` in the data year, and
  no second Overall row under the same name with a star after it.
  It holds:
  - `brand_name` and `generic_name`, as CMS writes them;
  - five `filed` records for the data year: `spending` (`Tot_Spndng`, usd, no `per`), `claims`
    (`Tot_Clms`, per `claim`), `beneficiaries` (`Tot_Benes`, per `beneficiary`), `per_claim`
    (`Avg_Spnd_Per_Clm`, usd per `claim`) and `per_beneficiary` (`Avg_Spnd_Per_Bene`, usd per
    `beneficiary`). Where CMS leaves the beneficiaries blank (105 names), both beneficiary records
    are left out, never written as zero. Their reasons name the column with its year
    (`Tot_Spndng_2024`).
  - `years`: `[year, Tot_Spndng, Tot_Clms, Tot_Benes]` for each of the file's five data years,
    2020 to 2024, as values, with `null` where CMS leaves the cell blank. 506 names have a blank
    somewhere, most often an early year before the drug was sold.
  - `outlier`: CMS's `Outlier_Flag` of the data year on that row, `true`, `false` or `null` where the
    flag is blank ([decision 99](DECISIONS.md#99-the-final-stage-4-review-whose-total-it-is-one-fill-for-one-kind-of-count-and-a-year-that-turns)). The flag is about the average
    per unit; the card and the search say it next to the total.

  2,004 names today, 386 of them generic names, which CMS files as the `Brnd_Name`. 30 names with
  several Overall rows are left out (`counts.part_d_totals.several_rows`; Cipro, Dilantin, Geodon,
  Orencia and Zyvox among them), since their total would be OpenBill's sum, and so are 17 that CMS
  files both plain and starred (`starred_row`; Imitrex and Solu-Medrol among them), since neither row
  is every form of the name. The page carries the 1,503 entries a card or the search shows, each with `spending` only (`pageDoc()` in `build.js`).
  The static drug pages read the whole table.
- **Counts (new in `/4`).** `counts.part_d_join_changes` (each join change of 2026-11 alone, and
  all of them: rows and names gained and lost, and `rows_before` / `rows_after` on `all`),
  `counts.part_d_top` (the 100 Part D names with the most claims and the 100 with the most
  spending, each `[key, Tot_Clms, Tot_Spndng, NADAC rows joined, {code: NADAC rows refused}]`),
  `counts.nadac_history` (rows with a history, rows and descriptions with the series, rows whose
  own high is 3x their low or more), `counts.fda_names` and, new in `/5`, `counts.part_d_totals`
  (`{ names, several_rows, starred_row }`, 2,004, 30 and 17); `counts.part_d_unmatched` and
  `counts.part_b_unmatched` tally the rows' codes.
- **Sources (new fields in `/4`).** `sources.mfp.member` names the CSV member read from the zip,
  and `sources.mfp.served_name` the name the server gave the zip when its address carries no date
  (below);
  `sources.medicaid_fees` adds `quarter_ending`, `effective_date` and `transcription` (the path of
  the CSV the figures come from); `sources.nadac.history` is `{ weeks, series_from, series_columns }`
  (the 48 As of Dates of the yearly file, 2026-01-07 to 2026-12-02; 3; the series' column names)
  and `sources.partd.maker_columns` names the columns of `makers`. New in `/5`,
  `sources.partd.totals_columns` names those of `part_d_totals[k].years` (`data year`,
  `Tot_Spndng`, `Tot_Clms`, `Tot_Benes`). The top-level keys are, in order, `schema`, `sources`,
  `counts`, `part_d_names`, `part_b_codes`, `mfp_without_nadac`, `medicaid_dispensing_fees`,
  `fda_names`, `part_d_totals`, `rows`.
- **Size.** 138.5 MB (138,503,869 bytes) for the 2026-12-02 build with decision 95's
  `nadac_same_year` and weekly runs, 20.2 MB more than after decision 94 (118,313,897 bytes).
  Inlined in the page the data is 1,294,128 bytes (970,595 bytes of deflate; 8,786,048 bytes of
  packed JSON), 26,508 more than after decision 94: the page carries each product's two N5
  results, not the rows' new fields (decision 96). Before them, 81.9 MB (81,878,963 bytes) for the 2026-12-02 build at `/5`, almost all of the
  6,346,911 more bytes being `part_d_totals`. Inlined in the page, with the totals cut to what the
  page shows, the data is 1,210,204 bytes (907,653 bytes of deflate; 7,998,057 bytes of packed
  JSON); the totals add about 17 KB gzipped (decision 93). At `/4`: 75.5 MB (75,532,052 bytes)
  for the 2026-12-02 build. The measurements that follow are of the 2026-11-04 week: 75.5 MB (75,521,015 bytes) with the stage 2 data; 38.7 MB
  (38,653,626 bytes) before it, and 38.1 MB (38,075,195 bytes) for that week in
  `/3`, without the negotiated prices and fees. Inlined in the page (packed, deflated, base64) the
  data is 1,945,908 bytes, 1,438,056 before the stage 2 data (the page's limit is 5 MiB); for the
  2026-12-02 build, with the `openbill.pack/3` packing in chunks of 2,000 items and the
  dynamic-Huffman encoder of decision 78, it is 1,187,877 bytes (890,780 bytes of deflate). Each new
  field, measured by leaving it out: `nadac_history` 226.4 KB (of which `series` 22.3 KB),
  `makers` 135.8 KB, `fda_names` 98.8 KB, `part_d_unmatched` 11.7 KB, `counts.part_d_top` 9.4 KB,
  `part_b_unmatched` 0.5 KB, the other new counts 0.3 KB and the new source fields 0.4 KB; all of
  them together 483.7 KB, and the rows and names the join changes add make up the rest. The
  2026-10-14 build was 38.0 MB (37,962,645 bytes) with `identity.pharm_classes` (35.2 MB,
  35,157,249 bytes, without it), down from 60.2 MB when every row repeated its Part D and Part B
  figures.

---

## `nadac` — National Average Drug Acquisition Cost

- **What it is.** CMS's weekly survey-based estimate of retail community pharmacies' cost to
  acquire a drug, per pricing unit (EA, ML or GM), for each NDC. The yearly dataset stacks every
  weekly file of the year; the `As of Date` column tells the weeks apart. The rows use only the
  newest week; `row.nadac_history` reads every week of the year (below).
- **Publisher.** Centers for Medicare & Medicaid Services, published on data.medicaid.gov.
- **Landing page.** https://data.medicaid.gov/dataset/fbb83258-11c7-47f5-8b18-5f8e79f7e704
  (dataset "NADAC (National Average Drug Acquisition Cost) 2026").
- **Download URL pattern.** Resolved each run through the DKAN API
  (`https://data.medicaid.gov/api/1/search?fulltext=NADAC...`, newest-year title, its single CSV
  distribution). The file name is not fixed: the 2026-10-14 file was
  `nadac-national-average-drug-acquisition-cost-20261014.csv`, and the current one is
  `https://download.medicaid.gov/data/nadac-national-average-drug-acquisition-cost-12-02-2026.csv`.
  The fetcher takes whatever URL the API gives and never builds one.
- **Cadence.** Weekly. The builder warns when the newest week is more than 14 days older than
  the retrieval date.
- **Licence and terms.** The dataset's own metadata (Overview tab, "License" field, read
  2026-10-17) gives `https://www.usa.gov/publicdomain/label/1.0/`, a US public-domain label; that
  URL now redirects to USA.gov's page on copyright and government works
  (https://www.usa.gov/government-copyright), which notes that federal government works are not
  subject to copyright in the US but that not everything on a federal website is a government
  work, that federal material must not be used to imply endorsement, and that agency logos need
  permission. Public access level: public.
- **Fields used.** `NDC`, `NDC Description`, `NADAC Per Unit`, `Effective Date`, `Pricing Unit`,
  `OTC`, `Explanation Code`, `Classification for Rate Setting`, `Corresponding Generic Drug NADAC
  Per Unit`, `Corresponding Generic Drug Effective Date`, `As of Date`. `fetch_nadac.py` stops if
  the header changes.
- **How it is joined.** It is the spine: one `data/drugs.json` row per NDC in the newest week.
- **Explanation codes.** The wording in every NADAC reason follows the dataset's own data
  dictionary (https://data.medicaid.gov/api/1/metastore/schemas/data-dictionary/items/de58d5ec-4515-494e-ae3f-620200f72989,
  field `explanation_code`, read 2026-10-17) for codes 3 to 6: 3 adjusted for published pricing
  or after a help-desk inquiry; 4 carried forward from the previous file; 5 calculated based on
  package size; 6 the CMS S/I/N drug category was not applied when grouping. Codes 1 and 2 are
  worded as CMS's current methodology gives them (the stage 2 wording spec's `panel.code1` and
  `panel.code2`): 1 calculated from the most recent monthly survey; 2 not currently used, though
  the file still carries it, so it is shown as filed. The data dictionary's older meaning of code
  2 ("within 2%, carried forward") is from an out-of-date methodology; the 2% rule was removed
  from 2024-04-17 ([decision 76](DECISIONS.md#76-nadac-explanation-code-2-is-shown-as-filed-not-as-carried-forward)).
- **Known caveats.** Only explanation code 4 means the price was carried forward from the
  previous file (815 rows in the 2026-12-02 build, 795 in that of 2026-11-04;
  `carried_forward: true`). Before decision 76 the builder counted code 2 as well (851 rows in
  the 2026-11-04 build, 955 in that of 2026-10-14); the 56 code-2 rows of the 2026-11-04 file
  (19 in that of 2026-12-02) are now shown as filed. NADAC is an acquisition cost, not
  what a patient pays.
- **Weekly history (`row.nadac_history`).** The cached yearly file holds 48 As of Dates, 2026-01-07
  to 2026-12-02 (`sources.nadac.history.weeks`). For each row's NDC the builder reads every week
  in which NADAC prices it in its current unit (within one week the row with the latest Effective
  Date counts, the first in the file on a tie, as for the rows) and keeps the first week, the
  lowest and the highest filed value, each with the week it was filed in and its own Effective
  Date. A weekly file can list a rate effective a few days after its own As of Date (26 history
  records in the 2026-12-02 build, 28 in that of 2026-11-04, such as rates effective 2026-07-10 in
  the 2026-07-08 week); they are kept as filed, and
  `tests/data.test.js` holds history records only to the newest week. Every row has a history
  (30,157 in the 2026-12-02 build); 27,351 start in the first week; 180 rows' own high is 3x their
  low or more
  (`counts.nadac_history`, TRESIBA FLEXTOUCH 100 UNIT/ML: $32.51903 per mL in the 2026-01-07 week,
  $9.02986 from 2026-05-20).
  The time-gap test also looks at the weekly lower median of a NADAC description's NDCs, which can
  move 3x only when the description has two or more priced NDCs and its highest weekly value is 3x
  its lowest; only the NDCs of those descriptions carry the weekly values themselves (`series`,
  runs of equal values as `[first week index, last week index, value]`): 833 rows in 81
  descriptions, 8,683 runs (798 rows in 76 descriptions, 7,681 runs, in the 2026-11-04 build).
  With them the 34 descriptions of the stage 2 measurement can be reproduced: 31 by one NDC's own
  low and high, 3 more only by the weekly lower median. On the 2026-12-02 build the test finds 39
  descriptions: 36 by one NDC's own low and high, 3 only by the weekly lower median.
- **Every week of every row (`row.nadac_history.weekly`, [decision 95](DECISIONS.md#95-owner-call-price-over-time-the-same-year-check-and-the-since-january-line-n5)).** Every row also keeps every
  weekly file it is priced in, in its current unit, as runs of weeks in a row with the same value
  and effective date: `[first week index, last week index, per unit, effective date]` over
  `sources.nadac.history.weeks` (`sources.nadac.history.weekly_columns` names the four). 30,157
  rows, 333,551 runs; 344 rows have one run all year. TRESIBA FLEXTOUCH 100 UNIT/ML's 00169266015
  has nine: $32.51903 in the 2026-01-07 file (effective 2025-12-17), then $9.04582 from the
  2026-01-14 file (effective 2026-01-01), and seven smaller changes to $9.03322. The static drug
  pages draw them, and the since-January line reads the year's first file from them. The page's
  own data does not carry them (`build.js` `pageDoc()`).

## `fda_ndc` — FDA NDC Directory

- **What it is.** FDA's list of finished drug products labelers have listed, keyed by NDC:
  proprietary and nonproprietary name, dosage form, route, strength, labeler and the package
  description. OpenBill uses it as `row.identity`.
- **Publisher.** U.S. Food and Drug Administration, Center for Drug Evaluation and Research.
- **Landing page.** https://www.fda.gov/drugs/drug-approvals-and-databases/national-drug-code-directory
  (field definitions: https://www.fda.gov/drugs/drug-approvals-and-databases/ndc-product-file-definitions
  and https://www.fda.gov/drugs/drug-approvals-and-databases/ndc-package-file-definitions).
- **Download URL.** https://www.accessdata.fda.gov/cder/ndctext.zip (fixed; the fetcher checks
  the landing page still links it).
- **Cadence.** Daily (the zip's Last-Modified changes every day, so it is downloaded again each
  day; 10.9 MB).
- **Licence and terms.** FDA website policies (https://www.fda.gov/about-fda/about-website/website-policies,
  section "Linking to or Copying Information on the FDA Website", read 2026-10-17): unless
  otherwise noted, FDA website content is not copyrighted, is in the public domain and may be
  republished without permission; credit is appreciated but not required, and FDA recommends that
  copies state the date copied and link back to the source. The directory pages add that listing
  in the directory does not mean FDA approval, that FDA has not verified labeler-submitted data,
  and that it does not mean Medicare or Medicaid coverage.
- **File format.** Tab-delimited, CRLF line ends, Windows-1252 (`product.txt` is not valid
  UTF-8; cp1252 decodes every byte). Members are read in memory, never extracted.
- **Fields used.** `PRODUCTID`, `PRODUCTNDC`, `NDCPACKAGECODE`, `PACKAGEDESCRIPTION`,
  `STARTMARKETINGDATE` (package file), `PROPRIETARYNAME` + `PROPRIETARYNAMESUFFIX` (FDA says the
  suffix completes the name), `NONPROPRIETARYNAME`, `SUBSTANCENAME`, `DOSAGEFORMNAME`, `ROUTENAME`,
  `ACTIVE_NUMERATOR_STRENGTH` + `ACTIVE_INGRED_UNIT`, `LABELERNAME`, `PRODUCTTYPENAME`,
  `PHARM_CLASSES`. `STARTMARKETINGDATE` and `SUBSTANCENAME` serve only the Part D join (changes of
  2026-11, in [`partd`](#partd--medicare-part-d-spending-by-drug)); the proprietary and
  nonproprietary names also make `fda_names` (above).
- **`PHARM_CLASSES` → `identity.pharm_classes`.** The pharmacologic classes FDA's product file
  reports for the product's active substances, each entry a name and its class type in brackets:
  `[EPC]` (Established Pharmacologic Class; the drug site's class pages use these), `[MoA]`
  (mechanism of action), `[PE]` (physiologic effect), `[CS]` (chemical structure), plus `[EXT]`
  and an older `[Chemical/Ingredient]` on a few products, kept as FDA writes them. The cell joins
  entries with `, `, but some class names hold `, ` themselves (`Anti-Inflammatory Agents,
  Non-Steroidal [CS]`, `Vaccines, Live, Unattenuated [CS]`: 29 such names in the file of 2026-10-16),
  so the builder splits only at a `, ` that follows an entry's closing `]`, and refuses to build if
  any piece is not `name [TYPE]`. FDA repeats an entry once per active ingredient that carries it
  (mixed amphetamine salts list `Central Nervous System Stimulant [EPC]` four times); each entry is
  kept once, at its first place, otherwise in FDA's order. The field is left out (never `null` or
  `[]`) when the cell is blank (42,278 of 116,607 products). It comes from the product record of the
  row's exact package match; if FDA ever listed one package under product records whose
  `PHARM_CLASSES` differ, none would be written (`counts.identity_pharm_classes_ambiguous`, 0
  today). Build of 2026-10-18: 24,902 of the 27,083 identity rows carry classes, 329 distinct
  `[EPC]` classes (`counts.identity_with_pharm_classes`, `counts.epc_classes`); 816 rows carry
  classes but no `[EPC]` entry. A plain split on `, ` would have given a different list on 1,688
  rows. Rows with no identity carry no classes: a class is never borrowed from another package of
  the product code.
- **How it is joined.** Exact NDC-11. FDA writes package NDCs hyphenated 4-4-2, 5-3-2 or 5-4-1;
  the short segment is left-padded with a zero to get 5-4-2, then hyphens are dropped. 4 package
  codes appear twice in `package.txt`; an NDC whose rows give different identities would be left
  null (none today). 27,178 of 30,157 NADAC rows (90.1%) match in the 2026-12-02 build (27,105 of
  30,102, 90.0%, in that of 2026-11-04; 27,083 of 30,031, 90.2%, in that of 2026-10-14).
- **Known caveats.** Labeler-reported data, not verified by FDA. Discontinued products leave the
  directory, so some NDCs pharmacies still stock have no identity (`identity: null`).
- **Considered and not used: `ndc_excluded.zip`** (https://www.accessdata.fda.gov/cder/ndc_excluded.zip,
  same landing page, same publisher). It holds listings FDA removed from the directory (flags D
  discontinued by the firm, I inactivated by FDA, E deficient submission, U certification expired).
  Measured 2026-10-17: it would raise the exact NDC match from 27,086 to 27,969 rows (90.2% to
  93.1%; 27,086 NADAC NDCs are in `package.txt`, and 27,083 of them have a product record and
  so an identity), 734 of the additions flag D and 151 flag I. But its product records carry
  only the proprietary name, labeler and marketing category; nonproprietary name, dosage form,
  route and strength are blank, and 62 of the added packages have no product record at all. Not
  material enough for identities that partial.
- **Considered and not used: openFDA NDC bulk file** (`https://download.open.fda.gov/drug/ndc/drug-ndc-0001-of-0001.json.zip`,
  listed in https://api.fda.gov/download.json). It does not give RxCUI cleanly per product: the
  `openfda.rxcui` list is attached per SPL document, so products of different strengths in one
  SPL share the same list (e.g. terazosin 2 mg and 5 mg both list two RxCUIs), and 57,816 of
  138,319 products have none. openFDA terms: https://open.fda.gov/terms/, licence
  https://open.fda.gov/license/.

## `partd` — Medicare Part D Spending by Drug

- **What it is.** Annual spending on drugs dispensed to Medicare Part D enrollees, one row per
  brand name + generic name and one per manufacturer under it (`Mftr_Name == "Overall"` rows
  aggregate manufacturers), with five data years side by side. OpenBill reads the newest year's
  `Avg_Spnd_Per_Dsg_Unt_Wghtd_YYYY` (average spending per dosage unit, claim-weighted),
  `Tot_Clms_YYYY`, `Tot_Spndng_YYYY` and `Outlier_Flag_YYYY` from the Overall rows, and the same
  year's claims and average from each manufacturer row (`part_d_names[k].makers`). For
  `part_d_totals` it reads the newest year's `Tot_Spndng`, `Tot_Clms`, `Tot_Benes`,
  `Avg_Spnd_Per_Clm` and `Avg_Spnd_Per_Bene`, and `Tot_Spndng`, `Tot_Clms` and `Tot_Benes` for
  all five years, from the Overall rows.
- **Publisher.** CMS, Office of Enterprise Data and Analytics (OEDA).
- **Landing page.** https://data.cms.gov/summary-statistics-on-use-and-payments/medicare-medicaid-spending-by-drug/medicare-part-d-spending-by-drug
- **Download URL pattern.** Resolved each run from the data.cms.gov DCAT catalog
  (https://data.cms.gov/data.json): the dataset whose title starts "Medicare Part D Spending by
  Drug" (never the Quarterly dataset, which has no per-dosage-unit figure), its newest temporal
  period, that period's single CSV distribution. Today:
  `https://data.cms.gov/sites/default/files/2026-06/98218f98-166c-4723-8438-c344a4ef96a6/DSD_PTD_RY26_P04_V10_DY24_BGM.csv`.
- **Official documents (read for the wording of every Part D reason).**
  - Methodology: https://data.cms.gov/sites/default/files/2026-06/d7e0a571-9d08-40ec-8278-1b2300f59424/DSD_PTD_RY26_20260603_Methodology_WDDSE_508.pdf
  - Data dictionary: https://data.cms.gov/sites/default/files/2026-06/Medicare%20Part%20D%20Spending%20by%20Drug%20Data%20Dictionary%2020260603_508.pdf
  - What they say, in summary:
    - Spending is the **gross drug cost**: ingredient cost, dispensing fees, sales tax and
      applicable vaccine administration fees, including what the Part D plan and the beneficiary
      paid. It does **not** reflect manufacturer rebates or other price concessions (CMS is
      prohibited from disclosing them).
    - Claims from prescription drug event data were linked by NDC to a commercial drug database
      and **aggregated across all strengths, dosage forms and routes** to the brand name and
      generic name. The average spending per dosage unit is weighted by claims across strength,
      form, route and manufacturer levels.
    - A **dosage unit** is the drug in the form it is marketed, e.g. the number of tablets, grams,
      milliliters or other units; the dictionary calls it the lowest dispensable amount. CMS does
      not state the unit per drug.
    - OTC drugs and drugs with fewer than 11 claims in the most recent year are excluded.
    - `*` after a brand name means the average reflects multiple routes of administration, which
      individually may have different unit prices.
    - `Outlier_Flag = 1` means the drug's average spending per dosage unit is substantially
      affected by outlier records (IQR-based test, difference over 10% and $1); users should be
      cautious.
    - Part D covers the roughly 81% of Medicare beneficiaries enrolled in Part D.
- **Cadence.** Annual (the 2024 data year was published June 2026).
- **Licence and terms.** The catalog's distribution `license` field is
  `https://www.usa.gov/government-works` (redirects to https://www.usa.gov/government-copyright ;
  US government works are not copyrighted in the US; no implied endorsement; no agency logos
  without permission). The landing page lists the privacy level as a free public use file, and
  the methodology says direct identifiers have been removed under the Privacy Act and HIPAA.
- **How it is joined (by name, precision over recall).** Implemented in `PartD.match` and
  `star_route_split` in `tools/build_drugs.py`:
  0. FDA data used for matching. A row with an exact package match in the FDA NDC Directory is
     matched with that product record (its `identity`). A row without one (2,948 rows, often an
     inner package such as one pouch of a carton) is matched with the FDA product record of its
     9-digit product code (labeler + product, the first 9 digits of the NDC-11) when exactly one
     distinct product record has that code and either NADAC lists another NDC of the same code
     under the same description that FDA does list, or FDA's proprietary name is a trade name
     that begins the description word by word, or the record's name and one of its strengths
     (mg, g, mcg; a percentage read as mg per mL) are printed in the description. So every
     package of one product faces the same FDA checks (route, release form, salt, OTC
     monograph): before this, 47 products had a Part D figure only on NDCs FDA does not list,
     while their listed NDCs were refused (the zolpidem 1.75 mg sublingual pouch NDC took
     `Zolpidem Tartrate*` at 0.036x). The product record is used for matching, and its route for
     the multi-route rule (rule 6); `identity` stays the exact package match or null. Today 2,035
     rows are matched this way and 1,385 of them join (`counts.part_d_fda_by_product_code`).
  1. Names are normalised: case, punctuation, salt abbreviations (HCl = hydrochloride, Na/Sod =
     sodium, Bes = besylate ...), combination separators (`/`, `-`, `and`).
  2. Release and formulation markers (ER, XR, XL, SR, DR, CR, LA, EC, CD, 24HR, 12HR, ODT ...)
     are taken from anywhere in the name and must be **identical** on both sides. If FDA's
     dosage form says extended or delayed release and the NADAC description does not (or the
     reverse), or FDA's proprietary name carries a marker the NADAC description lacks, there is
     no match. Two narrow exceptions. A modified-release generic NDC may take an unmarked Part D
     generic row only if no Part D row of that generic carries a release marker, FDA's dosage
     form confirms the release family, and FDA lists no immediate-release prescription product
     of that generic by the same route. A trade name may be taken despite an extended- or
     delayed-release dosage form only if the NADAC description and FDA's proprietary name are the
     same name with no marker, CMS lists exactly one row under it (a trade name, no marker), and
     every prescription product FDA lists under that proprietary name has the same release
     family: the Vivelle-Dot, Minivelle, Dotti, Lyllana, Exelon, Secuado, Xelstrym, Butrans and
     CombiPatch patches, Invega Trinza and Hafyera, Abilify Asimtufii, Phenytek, Equetro and
     Clarinex-D 12 Hour. The 54 rows this lets join have Part D / NADAC spreads from 0.59x to
     2.39x.
  3. Exact product name first: the NADAC description's name (before the strength) and FDA's
     proprietary name against Part D `Brnd_Name`. Brand rows (rate class B, B-ANDA, B-BIO) and
     OTC rows only ever match this way. The Part D generic name must agree with FDA's
     nonproprietary name (same substances; same salt where both state one; a hydrate that is the
     only qualifier counts as the salt, so timolol hemihydrate is not timolol maleate).
     - **OTC rows** (Part D excludes OTC drugs): never when FDA lists the product under an OTC
       monograph (`otc_monograph`), never against a Part D row named by the generic name, which
       is the prescription product (ibuprofen 400-800 mg, not the 200 mg OTC tablet;
       `otc_generic_name`), and only on the NADAC name itself. What remains is insulin and
       naloxone brands that Part D covers (Humulin, Novolin, Narcan).
     - **Presentations.** Part D lists some presentations under their own names (Novolog vs
       Novolog Flexpen, Tresiba vs Tresiba Flextouch U-200, Taltz Syringe vs Taltz
       Autoinjector). NADAC often writes the presentation after the strength (`NOVOLOG 100
       UNIT/ML FLEXPEN`), so among the matched name and the Part D names that extend it, the one
       with the most words all present in the NADAC description wins (`100 UNIT/ML` counts as
       `U-100`); if a longer name shares a presentation word but none fits whole, no match
       (`ambiguous_presentation`). CMS also lists presentations of one generic name as separate
       rows named by the generic name (`Metformin HCl ER`, `Metformin ER Gastric` and `Metformin
       ER Osmotic`, all with generic name `Metformin HCl`). A row matched to the plain one (no
       words beyond the generic name) moves to the family row whose extra words all appear in
       the description, where a description word may be a 3+ letter prefix of the Part D word or
       an abbreviation keeping its first three letters (`GASTR-TB`, `GASTRC-TB` for Gastric,
       `OSM-TAB` for Osmotic); if the description shares such a word with a family row without
       fitting one, no match. Before this, all 26 gastric-retentive and osmotic metformin ER NDCs
       took `Metformin HCl ER` ($0.0599876952 per tablet); `Metformin ER Gastric` is $12.37069734
       (outlier flag 1) and `Metformin ER Osmotic` $2.2030481282.
     - **Salt families.** Part D can carry one substance under generic names that differ only
       by salt (Buprenorphine = the patches, Buprenorphine HCl* = the sublingual tablets;
       Methylphenidate = the patch, Methylphenidate HCl = the tablets; Naproxen and Naproxen
       Sodium). The NADAC description or FDA's nonproprietary name must state the salt and it
       must fit exactly one of them, unless every other salt form is one FDA lists only for
       other routes (Phenobarbital Sodium is injected, so a phenobarbital tablet takes
       Phenobarbital). Otherwise no match (`ambiguous_salt`).
  4. Generic rows (G) with no exact name: FDA's nonproprietary name (or the NADAC name) against
     Part D rows whose brand name is the generic name itself. A combination NADAC name must
     name as many ingredients as the Part D generic name (FDA lists one omeprazole + sodium
     bicarbonate packet as just "omeprazole"), the row must not contradict a salt FDA states,
     and the salt-family rule above applies. NADAC's `DIS TAB` is read as ODT. When several rows
     of one generic-name family match, the presentation rule above settles it only if the
     description names one of their presentations; otherwise no match (`ambiguous_generic`).
  5. More than one possible Part D row: no match. A Part D name whose joined NDCs NADAC prices in
     more than one unit gives its figure only to NDCs in a unit covering at least 90% of them
     (and says so in the reason); the rest get none (`mixed_units`), because CMS's average then
     mixes tablets with milliliters. The unit mix is counted over every NDC the name join matched.
  6. **Names CMS marks with `*`** (the average reflects several routes of administration, which
     may have different unit prices). The contract (ARCHITECTURE.md): a row joins such a name only
     when its FDA route is known and shared by every row joined to that name. The route is the
     one in the row's FDA identity; a row the FDA NDC Directory does not list as a package of its
     own takes the route of the product-code record that rule 0 accepted for it, with rule 0's
     guards against a code that now belongs to a different product, and never from a looser
     lookup. Rows with neither route get none (`multi_route_no_identity`).
     Every route FDA names for the rows with an identity is counted over the rows whose
     `ROUTENAME` includes it (`INTRAMUSCULAR; INTRAVENOUS` includes INTRAMUSCULAR); the route
     covering the most rows keeps them, so every kept row shares it, and the others get none
     (`multi_route_minority`). If two routes cover equally many rows but not the same rows, no
     route is shared by most of them and no row joins (`multi_route_tie`: the injections and
     tablets under `Medroxyprogesterone Acetate*`, and `Ivermectin*`, `Betaxolol HCl*`,
     `Ondansetron HCl*`). A row whose route came from the product record follows that choice and
     does not vote in it: it joins only if its route includes the whole kept route, and it is
     left out when the identity rows tie. Most such rows are a second package (a blister or pouch
     inside a carton) of a product whose listed package already counts, and letting them vote
     would count one product twice: in this build it would have moved `Estradiol*` from topical
     to transdermal, `Pilocarpine HCl*` from ophthalmic to oral and broken `Ivermectin*`'s tie.
     Only in a name with no identity route at all would the product-record rows decide among
     themselves, by the same rule (no such name today).
     Routes are FDA's own words compared exactly: PARENTERAL is not merged with the injection
     routes, nor INTRAOCULAR with OPHTHALMIC, so a few NDCs of the majority
     product are left out (3 naloxone syringes FDA lists as PARENTERAL; 8 budesonide inhalation
     suspension NDCs that Cipla and Exelan list with route ORAL), and the azelastine eye drops (3
     listed as INTRAOCULAR, 2 as OPHTHALMIC) are a minority to the 5 nasal sprays. Of the 371
     rows with no identity in such names, 263 have a product-code record from rule 0, and its
     route is used (`counts.part_d_route_from_product_code`): 146 of them join, and each records
     `part_d.route_from = "fda_product"`, the route, FDA's product NDC and the FDA packages that
     print it inside them (139 of the 146, such as `50 BLISTER PACK in 1 BOX (50268-662-15) / 1
     TABLET in 1 BLISTER PACK (50268-662-11)`; FDA prints the other 7 nowhere). 145 are in products whose FDA-listed NDCs
     already had the same figure (propranolol, chlorpromazine and levothyroxine tablets, the
     naloxone syringes ...); the other is the only NDC of ANALPRAM HC 2.5%-1% CREAM, whose name
     `Analpram HC*` CMS flags as an outlier, so its card still shows no Part D reference. 55 are
     on another route, 4 are in a tie, and 58 are priced in a unit that is not the name's
     majority unit (rule 5). No row with an FDA identity changes outcome because of these rows.
     Today 501 rows are `multi_route_minority`, 108 `multi_route_no_identity` and 44
     `multi_route_tie`, among them the olanzapine and pantoprazole vials, the diazepam rectal
     gel, the zolmitriptan and ipratropium nasal sprays, the ofloxacin ear drops and oral
     cyclosporine. The kept rows' `avg_per_unit` reason names the route, how many NDCs kept it and
     how many of those took their route from FDA's product record. CMS's average for the name
     is still the average over every route, and a small claim share at a high unit cost can move
     it a long way: diazepam tablets take `Diazepam*` ($0.9408481898 per tablet), which includes
     the rectal gel's claims.
  - `part_d.basis` is `generic` when CMS's brand name is the generic name itself
    (Atorvastatin Calcium), `brand` when it is a trade name (Eliquis). It is a property of the
    Part D row, so every NDC pointing at one name has the same basis (865 names `brand`, 689
    `generic`).
  - Result (2026-12-02 build, with the join changes of 2026-11 and the cut-name join of decision
    91, below): 20,024 rows pointing at 1,558 names in `part_d_names` (19,937 and 1,554 before the
    cut-name join; 19,232 rows before the changes of 2026-11; in the 2026-11-04 build 19,902 rows
    and 1,557 names, 19,199 and 1,456 before them); by rate class B 1,773/2,225, B-ANDA 58/88,
    B-BIO 23/37, G 18,170/27,807; OTC 9/2,604. Outlier flag 1 on 66 names, which 785
    matched rows point at (kept, `outlier: true`); the flag is blank for 1 name
    (`Wescaps|B Complex W-C No.20/Folic Acid`, 1 row; `outlier: null`, and its reason says the
    flag is blank); 2,367 matched rows point at one of the 82 names that carry a `*`, all sharing
    one FDA route, 163 of them by the route of their product-code record (rule 6).
    45 names are joined by NDCs in more than one NADAC unit; their `avg_per_unit` reason states
    the mix, and only the NDCs in the majority unit point at them (rule 5). By join path
    (`counts.part_d_by_join`): 18,346 by name, 1,409 by generic name, 125 by a release marker, 49
    by presentation words and 95 by a cut name. `part_d.basis` is `brand` for 865 names and
    `generic` for 693.
  - **Reason codes (`row.part_d_unmatched.code`).** Every row without a Part D figure carries
    one, with `counts.part_d_unmatched` the tally (2026-12-02 build): `mixed_units` 3,436,
    `no_generic_name` 1,755, `otc_monograph` 1,317, `otc_no_exact_name` 931,
    `multi_route_minority` 612, `ambiguous_name` 507, `generic_name_disagrees` 337,
    `release_form_conflict` 301, `ambiguous_salt` 191, `otc_generic_name` 170, `no_brand_name`
    168, `multi_route_no_identity` 149, `ambiguous_generic` 111, `otc_no_fda_record` 83,
    `multi_route_tie` 32, `presentation_price_gap` 19, `not_in_data_year` 13,
    `ambiguous_presentation` 1 (18 codes in use; `no_value` and `ambiguous_cut_name` are defined
    and unused). The text of each code is `PART_D_UNMATCHED` in
    `tools/build_drugs.py`; the reader's sentence is `src/core`'s.
  - **Part D join changes (2026-11 review).** `JOIN_CHANGES` in `tools/build_drugs.py`. Every
    build applies all of them and also runs the join with each one alone on the earlier rules,
    printing what each gains and loses (`counts.part_d_join_changes`); with
    `OPENBILL_JOIN_DUMP=<file>` it writes every gained and lost NDC with its NADAC name, Part D
    name, Part D average and NADAC per unit, for the hand check. Each change was hand-checked on
    2026-11-08 against the CMS data API and the NADAC and openFDA APIs (`tests/spotchecks.json`,
    the `join-*` entries). Alone on the earlier rules:
    - `unit_count_in_data_year` (+17 rows, 4 names; -0). The unit count of a Part D name leaves
      out a unit that only NDCs FDA lists as first marketed after the data year are priced in
      (package `STARTMARKETINGDATE` after 2024-12-31): Ozempic's 2026 tablets (per EA, FDA start
      2026-04-27) no longer make Ozempic's pens (per mL) mixed-unit; the same for Wegovy,
      Subvenite and Lopressor. A late NDC in a unit an earlier NDC also has still counts, because
      most late NDCs are new packages or relabels of products sold in the year: leaving every
      late NDC out of the count gained 76 rows but lost 182 (Ibuprofen, Tretinoin, Nortriptyline
      and Colestipol turned mixed-unit, and Diazepam tablets would have joined `Diazepam*` at
      35x-45x). A late row in a unit only late NDCs have is `not_in_data_year` (13 rows).
    - `rx_forms_by_substance` (+135 rows, 2 names; -0). FDA's "is there an immediate-release
      prescription product of this generic by this route?" check no longer counts a record whose
      nonproprietary name leaves out one of its own substances (one omeprazole + sodium
      bicarbonate record FDA lists as "omeprazole"), and reads the release family of five records
      from their label (`RELEASE_FORM_EXCEPTIONS`, below). Omeprazole DR: 80 rows join
      `Omeprazole`, none lost; pantoprazole: 55 rows join `Pantoprazole Sodium*` (the DR
      suspension packet at 0.064x of NADAC; 33342-0019-10 and 68645-0596-54 have no FDA record
      and stay `no_generic_name`).
    - `exact_generic_name` (+402 rows, 31 names; -36 rows, 9 names). When several Part D rows
      carry the product's name, the one whose generic name is exactly FDA's nonproprietary name
      is used (`Meloxicam` over `Meloxicam, Submicronized`; Timolol, Desvenlafaxine ER,
      Lidocaine, Rivastigmine, Prochlorperazine). The 36 lost rows now go to the name whose
      generic name is exact, where the unit or route rule withholds them (`mixed_units` 28,
      `multi_route_minority` 8): `Sodium Polystyrene
      Sulfonate*` 10, `Dorzolamide-Timolol` 7, `Potassium Chloride*` 5, `Gentamicin*` 4,
      `Ciprofloxacin HCl*` 4, `Metronidazole*` 3 and one each of Fluocinolone, Prednisolone Sod
      Phos* and Cholestyramine Light. Refused for meloxicam capsules, fentanyl citrate vials,
      zoledronic acid 5 mg/100 mL bottles and Solu-Cortef vials (`EXACT_GENERIC_EXCEPTIONS`,
      below; the last three keep 21 rows `ambiguous_name`). Some gains are far from NADAC:
      MEPERIDINE 50 MG/5 ML SOLUTION 69.45x (CMS's `Meperidine HCl` averages its makers
      Roxane/West-War, $0.2001464103 per unit over 690 claims, Genus Lifescien, $17.844459569,
      and Epic Pharma LLC, $18.328447211), PREDNISOLONE 15 MG/5 ML 7.07x, `Lidocaine HCl*`
      vials about 5.3x: CMS's average is over every strength and form of the name.
    - `trade_name_release_marker` (+125 rows, 36 names; -0). A brand NDC whose NADAC name has a
      release marker (OXYCONTIN ER, MYRBETRIQ ER) joins CMS's one unmarked row of that trade name
      when FDA's dosage form confirms the release family and FDA's proprietary name is that name,
      unless FDA lists the NDC only from after the data year (OTEZLA XR, 2025, is the other
      product, and its FDA form is not extended release anyway). OxyContin, Nexium, Relexxii,
      Zenpep, Uzedy, Rinvoq, Concerta. Myrbetriq still has no figure: its NDCs are 4 per EA and
      1 per mL (`mixed_units`). Creon now reaches its row and is refused there, because FDA's
      `Pancrelipase` and CMS's `Lipase/Protease/Amylase` share no substance word
      (`generic_name_disagrees`).
    - `trade_name_substance_prefix` (+12 rows, 6 names; -0). CMS cuts generic names to 30
      characters (`Bictegrav/Emtricit/Tenofov Ala`); a trade-name row's generic name may then use
      a 3+ letter prefix of each of FDA's substance words. Biktarvy, Genvoya, Odefsey, Stribild.
    - `presentation_words` (+49 rows, 39 names; -0). When several trade-name rows share the
      product's base name (Humira, Humira Pen), the one whose every word is in the NADAC
      description (most words wins, a tie picks none) is used, unless the NADAC per-unit values
      of the NDCs joined to it, in one unit, differ by `PRESENTATION_PRICE_GAP` (1.5x) or more:
      then those rows are `presentation_price_gap` (18 rows under Cosentyx Syringe, Cosentyx
      Sensoready Pen, Dupixent Pen, Dupixent Syringe, Humira(Cf) Pen, Skyrizi On-Body and
      Tremfya Pen, whose strengths NADAC prices far apart per unit: DUPIXENT 200 MG/1.14 ML PEN
      $1,777.65395 per mL, 300 MG/2 ML PEN $1,008.94039; HUMIRA(CF) PEN 40 MG $3,367.85034 per
      pen, 80 MG $6,735.19544). Humira, Humira(CF) syringes, Skyrizi Pen, Emgality and the
      Novolog and Humalog Mix pens join.
    - `otc_needs_fda_record` (+0; -1 row, 1 name). An OTC NDC with no FDA record cannot pass the
      OTC monograph check, so it gets `otc_no_fda_record` (BETADINE 5% SPRAY had joined a
      prescription Betadine row at 8.8x).
    - `cut_name` (stage 4, [decision 91](DECISIONS.md#91-part-d-names-cms-cut-at-30-characters); +95 rows, 5 names; -8 rows, 1 name). CMS
      cuts `Brnd_Name` and `Gnrc_Name` at 30 characters (31 with `*`), so the join by name finds
      no row for `Triamterene-Hydrochlorothiazid`. A product no row carries by name joins the one
      row whose name is exactly that long and is FDA's or NADAC's name for the product with only
      its last word shortened (`cut_prefix()`). The release markers must be the same, and the row
      then faces every check a row found by name faces. When more than one row qualifies, none is
      used (`ambiguous_cut_name`). It joins triamterene-HCTZ (30 rows), telmisartan-HCTZ (18),
      candesartan-HCTZ (13), butalbital-acetaminophen-caffeine (33) and one
      bismuth-metronidazole-tetracycline NDC. It moves the 90 AMOX-CLAV NDCs and the
      clotrimazole-betamethasone lotion to `mixed_units`, which takes the cream's 8 rows with them
      (rule 5: 8 per GM and 1 per ML is under 90%). Checked on 2026-12-09 against the CMS data API
      and the NADAC API (`partd-cut-*` and `join-cut-*` in `tests/spotchecks.json`).
    - All together: +740 rows (118 names), -37 rows (10 names); 19,199 rows before, 19,902 after.
      In the 2026-12-02 build (`counts.part_d_join_changes`): +741 rows (120 names), -36 rows
      (10 names); 19,232 before, 19,937 after. Each change alone, on the same build:
      `unit_count_in_data_year` +17 (4 names), `rx_forms_by_substance` +133 (2),
      `exact_generic_name` +405 (33) and -35 (9), `trade_name_release_marker` +125 (36),
      `trade_name_substance_prefix` +12 (6), `presentation_words` +49 (39),
      `otc_needs_fda_record` -1 (1). The figures in the headings above are those of the review.
      With `cut_name` (stage 4): +836 rows (125 names), -44 rows (11 names); 19,232 before, 20,024
      after.
  - **Reviewed exceptions (2026-11-08).** `RELEASE_FORM_EXCEPTIONS`: FDA product records whose
    dosage form leaves out the release form their own label states, read from FDA's label API:
    27241-256 and 60687-767 (pantoprazole for delayed-release suspension, FDA form "FOR
    SUSPENSION", ANDA217416), 70756-018 and 70756-019 (Lifestar, form "TABLET", ANDA215880),
    69097-531 (Cipla, ANDA217458, label "pantoprazole sodium for delayed-release oral
    suspension", form "SUSPENSION"). `EXACT_GENERIC_EXCEPTIONS`: meloxicam capsules. FDA lists
    them from Lupin (ANDA209487) and ANI (ANDA211398) with nonproprietary name "Meloxicam", but
    CMS's 2024 maker rows put those two makers under `Meloxicam, Submicronized` (Lupin Pharmaceu
    16,614 claims, Novitium/Ani Ph 5,100, $15.479499144 per unit) and neither among the makers
    of plain `Meloxicam` ($0.0843149174); the pick would read 0.008x-0.01x of NADAC
    (MELOXICAM 10 MG CAPSULE, NDC 70954-0077-10, is $10.76152 per capsule). They stay
    `ambiguous_name`. Added on the data check of 2026-11-08, each read from the 2024 CSV and
    CMS's data API, and each `ambiguous_name` as before the join changes (21 rows): fentanyl
    citrate vials (FDA "Fentanyl Citrate", forms "INJECTION, SOLUTION" and "INJECTION"; 13
    rows), whose pick `Fentanyl Citrate` has one maker, Teva USA (121.75 units a claim,
    $13.755870612 per unit, 7.82x NADAC's $1.75935 per mL), while the vials' makers Hospira and
    Hikma are under `Fentanyl Citrate*|Fentanyl Citrate/PF` ($1.6108356862); zoledronic acid
    5 mg/100 mL bottles (form "INJECTION, SOLUTION"; 4 rows), whose pick, plain `Zoledronic
    Acid`, is the 4 mg/5 mL concentrate (5.07 units a claim, $21.578787773, 46.3x NADAC's
    $0.46565 per mL), while all four NADAC labelers are makers of `Zoledronic
    Acid/Mannitol-Water` (99.83 units a claim); and Solu-Cortef ("hydrocortisone sodium
    succinate", "INJECTION, POWDER, FOR SOLUTION"; 4 rows), where FDA's name does not say
    which of CMS's plain and `/PF` rows a vial is, and both count mL (10,275.5 and 100,019.85
    units) where NADAC prices the vial: the pick's $12.01811396 read 0.23x-0.49x of NADAC's
    $24.68317-$51.43208 per vial.
  - **Top names (`counts.part_d_top`).** The 100 Part D names with the most 2024 claims and the
    100 with the most spending, with the NADAC rows joined to each and the codes of those
    refused. 20 of the top 100 by claims have no NADAC row joined; each is on a reviewed list
    with its reason in `tests/data.test.js` (`TOP_UNJOINED_REVIEWED`), and the test fails when
    another top-100 name loses its rows or a listed one gains them. Most are `*` names or names
    whose NDCs mix units (Furosemide*, Potassium Chloride*, Famotidine*, Amoxicillin,
    Cephalexin). 40 of the top 100 by spending have none: 31 because no NADAC description starts
    with the name at all (Revlimid, Xtandi, Imbruvica, Shingrix), 3 whose NADAC rows were refused
    under a code that names another row or none (BASAGLAR 100 UNIT/ML KWIKPEN and TOUJEO MAX
    SOLOSTR 300 UNIT/ML are `no_brand_name` though CMS lists `Basaglar Kwikpen U-100` and `Toujeo
    Max Solostar`; COSENTYX SENSOREADY 300 MG DOSE/2 PENS went to `Cosentyx Sensoready Pen` and
    `presentation_price_gap`, not to `Cosentyx Sensoready (2 Pens)`), and 6 refused by the join
    (Humira(Cf) Pen, Dupixent Pen and Dupixent Syringe by `presentation_price_gap`, Myrbetriq by
    `mixed_units`, Creon by `generic_name_disagrees`, Abilify Maintena by `no_brand_name`). That
    test covers the names by claims only.
  - Dates: `avg_per_unit` and `claims` are effective 2024-01-01, the start of data year 2024,
    with `period` `2024-01-01/2024-12-31`. So are the `part_d_totals` records.
  - **Totals (`part_d_totals`, N7, [decision 92](DECISIONS.md#92-owner-call-what-part-d-spent-under-a-name-n7)).** A card shows the name's 2024
    total only when every NDC on it is a prescription drug, every NDC with an FDA record carries
    the same FDA proprietary name, that name has an entry, and every NDC joined to a Part D figure
    is joined to that name (`partDTotal()`); a product with no NDC joined also has none when the join's
    reason says its row could be another (decision 99). 2,292 cards, 1,074 names; 297 of the cards have no
    Medicare figure of their own. A search for a name NADAC does not have shows the name's total
    under the absent line. The total is never per unit, never compared and never summed.
    Spot-checked on 2026-12-09 against the CMS data API: Ozempic's five fields, Revlimid's and
    Eliquis's spending (`partd-total-*`).
  - Audit 2026-10-17 (data review): the rules above replaced matches that were wrong, among them
    buprenorphine sublingual tablets given the patch figure ($61.65 per unit, 222x NADAC),
    methylphenidate tablets given the patch figure, OTC bacitracin ointment given
    `Bacitracin*` (438x), OTC ibuprofen / naproxen / adapalene / phenazopyridine given the
    prescription product, insulin pens given the vial row (Tresiba FlexTouch U-200 got the U-100
    vial's $32.17 per mL instead of $63.98), an omeprazole + bicarbonate packet given plain
    omeprazole, and timolol hemihydrate given timolol maleate. 24 matched rows were then
    hand-checked against the raw Part D CSV and FDA product rows; all correct.
- **Known caveats.** The figure averages all strengths and forms under the name, for 2024, gross
  of rebates; it can sit far from the NADAC of one NDC. Over the 19,902 matched rows of the
  2026-11-04 build the Part D / NADAC ratio has median 2.8x, 1st percentile 0.23x, 99th
  percentile 42.6x and maximum 189x (teriflunomide, whose generic price fell after 2024;
  tadalafil, dapagliflozin and everolimus behave the same way). CMS flags teriflunomide's figure
  as an outlier, so the page never uses it as a reference: over the 19,118 rows whose name's
  outlier flag is 0, the 99th percentile is 15.1x and the largest ratio is 120x (ALYQ 20 MG
  TABLET, tadalafil). The dosage unit is assumed to be NADAC's unit. The page marks every
  Part D spread `estimated`. A name's total (`part_d_totals`) is every strength, form, maker and
  route under the name for the year, so it moves with how many people took the drug, not only
  with its price. Since January 1, 2024, CMS defines a claim's negotiated price as the lowest
  possible payment to the pharmacy, so 2024 and the years before it are not on the same footing.

## `asp_limits` — Medicare Part B payment limit file

- **What it is.** The quarterly payment allowance limit for each Part B drug HCPCS code, per
  HCPCS code dosage (e.g. `10 MG`, `50 UNITS`), with the beneficiary coinsurance percentage.
  The Section 508 CSV member is parsed (`section 508 version of October 2026 Medicare Part B
  Payment Limit File 091626.csv`); its header states "Effective October 1, 2026 through December
  31, 2026" and that limits under the ASP methodology use 2Q26 ASP data. Not every limit is
  ASP-based: the file's `Notes` column qualifies some codes ("AMP-based payment limit",
  '"lesser of" methodology applied', "8% of reference add-on applied", "Inflation-adjusted
  coinsurance"), and OpenBill repeats that note verbatim in the record's reason.
- **Publisher.** CMS.
- **Landing page.** https://www.cms.gov/medicare/payment/part-b-drugs/asp-pricing-files
- **Download URL pattern.** Scraped from the landing page: the newest quarter by month and year
  in the link text, matching both namings ("<Month> <Year> Medicare Part B Payment Limit Files"
  from 2026, "<Month> <Year> ASP Pricing File" before). Today
  `https://www.cms.gov/files/zip/october-2026-medicare-part-b-payment-limit-files-final.zip`.
- **Cadence.** Quarterly, sometimes revised within the quarter (the page shows revision dates).
- **Licence and terms.** No dataset licence is published for these files; they are works of a
  US federal agency (https://www.usa.gov/government-copyright). **CPT codes and descriptors are
  copyright of the American Medical Association**: CMS's own CPT end-user agreement, still served
  for the pre-2021 files at https://www.cms.gov/license/ama (read 2026-10-17), limits CPT use to
  CMS programmes and forbids derivative works. The 2026 files are linked without that agreement,
  but some codes in them are CPT (e.g. vaccine codes 90xxx). OpenBill keeps the HCPCS code but
  writes `short_description: null` for any five-digit CPT code; none of today's joined rows has
  one. The landing page and the file both state that presence in the file does not mean Medicare
  covers a drug.
- **Fields used.** `HCPCS Code`, `Short Description`, `HCPCS Code Dosage`, `Payment Limit`,
  `Co-insurance Percentage` (printed per code; mostly 20.000, some lower for inflation-adjusted
  coinsurance, 0.000 for some vaccines), `Notes`. `N/A` limits are never read as numbers.
- **How it is stored.** One `part_b_codes` entry per HCPCS code that a row joins (138 today):
  `payment_limit` (per `hcpcs_dosage`) and `coinsurance_pct`, effective 2026-10-01, the start of
  the quarter, with `period` `2026-10-01/2026-12-31`. 19 of the 138 limits carry a `Notes`
  quote in their reason; of the 138 coinsurance percentages, 134 are 20 and four are lower
  (17.885, 18.505, 19.283, 0.997).
- **Coverage setting in every reason.** Part B pays under a code only in the settings CMS
  describes for it, so the `payment_limit` reason says so and repeats the code's own short
  description from this file, e.g. J1817: "Part B pays under J1817 only in the settings CMS
  describes for this code; the file's short description of it is 'Insulin for insulin pump
  use'." For a CPT code the reason says the descriptor is AMA copyright instead of quoting it
  (no CPT code is joined today).
- **Encoding.** Windows-1252 (0xA0 no-break spaces; not valid UTF-8). Members read in memory.

## `asp_crosswalk` — ASP NDC-HCPCS crosswalk

- **What it is.** Which NDCs bill under which HCPCS code, with package figures. Member parsed:
  `section 508 version of October 2026 ASP NDC-HCPCS Crosswalk 091126.csv` (the AWP, OPPS, PrEP
  and vaccine crosswalks in the same zip are not used).
- **Column meanings** (from `section 508 version of NDC-HCPCS Crosswalk Introduction Text
  090326.csv` in the same zip): `PKG SIZE` is the amount in one item (e.g. 0.5 for 0.5 mL in a
  vial; the unit is not stated); `PKG QTY` the number of items in the NDC; `BILLUNITS` the
  billable units per item (package); `BILLUNITSPKG` the billable units per 11-digit NDC, which
  should equal `BILLUNITS` x `PKG QTY`. In the October 2026 file it does not on 208 of 7,403
  lines (e.g. glycopyrrolate 72572-0225-25: 2 per vial x 25 vials, but 25 per NDC; Prograf
  0469-0607-73: 100 per item x 1, but 50 per NDC), and either column can be the wrong one. The
  intro text also says the crosswalks support ASP-based Part B payment only and are not a
  complete list of NDCs.
- **Publisher, landing page, cadence, licence.** As `asp_limits`. Today
  `https://www.cms.gov/files/zip/october-2026-ndc-hcpcs-crosswalk-final.zip` ("October 2026
  NDC-HCPCS Crosswalk"; before 2026 "ASP NDC-HCPCS Crosswalk").
- **How it is joined.** Exact NDC-11 (the crosswalk writes 5-4-2 with hyphens; alternate IDs
  are skipped). An NDC on more than one HCPCS line is left null (17 rows). Then HCPCS to
  `asp_limits`. `bill_units_per_package` holds `BILLUNITSPKG` (per whole NDC), so
  `payment_limit x bill_units_per_package / (package_size x package_qty)` is Medicare dollars per
  NADAC unit. `package_unit` is set to the NADAC unit only when FDA's package description for the
  same NDC gives a total (mL, g, or count of tablets / capsules / vials ...) equal to
  `PKG SIZE x PKG QTY` **and** the two billable-unit columns agree (a whole-number rounding of
  `BILLUNITS x PKG QTY`, e.g. 12.5 printed as 13, is accepted and stated in the reason);
  otherwise null (89 of 1,427 rows, 1 of them because the billable-unit columns disagree).
  `counts.part_b_unit_reconciled_by` says which check reconciled each row (today 1,289 FDA
  amount, 32 kit, 17 strength check). Two refinements:
  - **Kits.** NADAC prices a kit as one EA (CIMZIA 2X200 MG/ML SYRINGE KIT is $6,094.025 per
    EA, and Part D's `Cimzia (2 Pack)` averages 1.22 units per claim). For an NDC NADAC prices
    per EA whose FDA package description has a KIT level, the EA count is the number of kits
    (`1 KIT in 1 CARTON * 1 mL in 1 SYRINGE * ...` is 1); for one NADAC itself calls a kit
    (`KIT`, `KT`) and FDA lists without a KIT level, the whole NDC is one EA. The crosswalk's
    `PKG SIZE x PKG QTY` must equal that count. This reconciles 32 single kits (Lupron Depot,
    Risperdal Consta and its generics, Sandostatin LAR, Abilify Maintena, Vivitrol, glucagon
    emergency kits, Novarel, Pregnyl, chorionic gonadotropin), and un-reconciles Cimzia
    50474-0710-79, whose crosswalk counts its 2 syringes (size 1 x qty 2), so it no longer shows
    $628 per "EA" (one syringe) against NADAC's price for the kit.
  - **Strength check.** When the billable-unit columns disagree but FDA's amount equals
    `PKG SIZE x PKG QTY`, `BILLUNITSPKG` is used if FDA's single-ingredient strength (mg, g or
    mcg per 1 or per mL) x that amount / the HCPCS dosage equals it exactly; the reason shows the
    sum ("FDA's strength 250 mg/1 x 100 EA per NDC / 5 MG = 5000 = BILLUNITSPKG, so BILLUNITSPKG
    is used and BILLUNITS is not"). 17 rows: mycophenolate capsules and tablets, prednisone dose
    packs, Prograf 0.5 mg capsules and granule packets, ondansetron 8 mg. Where FDA's count
    contradicts the crosswalk's (everolimus 51991-0379-60, -0380-60 and -0381-60, cyclosporine
    60505-4630/4631/4632, levalbuterol 35573-0443/0444/0445, ondansetron 4 mg 62135-0350-05), the
    row stays null.
  These per-NDC figures are on the row (`row.part_b`); `payment_limit` and `coinsurance_pct` are
  in `part_b_codes`. The crosswalk records are effective 2026-10-01, the start of the quarter,
  with `period` `2026-10-01/2026-12-31`. `package_size` is kind `quantity`; its `per` is the
  package unit when reconciled, and absent otherwise.
- **Labelers per code.** `part_b_codes[code].labelers` is the sorted list of distinct names in
  the crosswalk's own `LABELER NAME` column over **all** of that code's crosswalk lines (7,403
  lines, 877 codes, 322 distinct labeler names; the one alternate-ID line, under J7331, is
  included),
  not only the lines of NDCs that NADAC prices. Names are copied as CMS spells them, with runs of
  whitespace collapsed; the builder stops if a line has no labeler name. 36 of the 138 joined
  codes have a single labeler (75 rows point at them, 65 of those with the package unit
  reconciled); the most is 18 (J1596). A single labeler is what lets the page call a Part B
  spread `derived` (the limit is then that product's own). CMS does not spell every labeler the
  same way on every line (`UCB, Inc.` and `UCB, INC.`; `ACCORD HEALTHCARE INC` and `Accord
  Healthcare Inc`): 5 of the 138 codes list such a variant (J0717, J7512, J9260, Q0162, Q5099),
  and 2 of them (J0717 and Q5099) would have a single labeler if the variants were merged.
  OpenBill does not merge them, so those two codes count as multi-labeler and their spreads stay
  `estimated`, the cautious side.
- **Hand-checked** (raw crosswalk, limit file, FDA package and NADAC rows, 2026-10-17):

  | NDC | product | HCPCS | limit x units / (size x qty) | per NADAC unit | NADAC |
  |---|---|---|---|---|---|
  | 00002821501 | Humulin R 100 unit/mL vial | J1817 (50 UNITS) | 3.116 x 20 / (10 x 1) | $6.232 / mL | $4.2629 / mL |
  | 00002751659 | Humalog cartridge 5 x 3 mL | J1817 (50 UNITS) | 3.116 x 30 / (3 x 5) | $6.232 / mL | $9.78555 / mL |
  | 00409000925 | Ondansetron 4 mg/2 mL vial x 25 | J2405 (1 MG) | 0.084 x 100 / (2 x 25) | $0.168 / mL | $0.17588 / mL |
  | 00548560200 | Enoxaparin 40 mg/0.4 mL syringe x 10 | J1650 (10 MG) | 0.497 x 40 / (0.4 x 10) | $4.97 / mL | $7.7791 / mL |
  | 00378204601 | Tacrolimus 1 mg capsule x 100 | J7507 (1 MG) | 0.162 x 100 / (100 x 1) | $0.162 / EA | $0.1535 / EA |
  | 16729007329 | Capecitabine 500 mg tablet x 120 | J8522 (50 MG) | 0.029 x 1200 / (120 x 1) | $0.29 / EA | $0.45556 / EA |

- **Known caveats.** Part B pays for these products only in Part B settings, not for every
  pharmacy fill of the NDC: J1817 is CMS's code for insulin used in an insulin pump (short
  description "Insulin for insulin pump use"); oral anti-cancer and immunosuppressive drugs are
  Part B only in specific circumstances. Each `payment_limit` reason states this with the code's
  own short description (see `asp_limits` above); ARCHITECTURE.md has the page show that reason
  in the provenance panel with every Part B figure. A multi-labeler code's limit is one figure
  across every labeler's product billed under it, not the joined NDC's own. Billable units are
  whole numbers, so a per-unit figure can be slightly off for odd package sizes (albuterol
  1.25 mg/3 mL: 37.5 mg billed as 38 units).

## `mfp` — Medicare negotiated prices

- **What it is.** CMS's selected drug list and negotiated price file for the Medicare Drug Price
  Negotiation Program: for each drug selected for negotiation, every NDC-11 CMS lists under it,
  grouped by NDC-9 (labeler + product), with the dates each price applies, the negotiated price
  (in the statute, the "maximum fair price") for a 30-day equivalent supply, and the price per
  unit. One CSV row per NDC-11 and price period.
- **Publisher.** Centers for Medicare & Medicaid Services.
- **Landing page.** https://www.cms.gov/initiatives/medicare-prescription-drug-affordability/overview/medicare-drug-price-negotiation-program/selected-drugs-negotiated-prices
  (link text "Selected Drug List and Negotiated Prices, also known as Maximum Fair Prices in
  Statute (ZIP)", followed by its date, "(November 25, 2026)").
- **Download URL.** Found on the landing page each run, never built. Exactly one link on the
  page must be this file (the page also links `mfp-explanation-*.zip` files, which are not). Up
  to the file of 2026-11-02 its address was dated and named the file:
  `https://www.cms.gov/files/zip/cms-negotiation-program-selected-drug-list-maximum-fair-price-data-file-YYYYMMDD.zip`.
  Since the file of 2026-11-25 it is one address that does not change,
  `https://www.cms.gov/files/zip/selected-drug-list-mfp-data-file.zip`, and the server names the
  file it sends in its `Content-Disposition` header:
  `cms_negotiation_program_selected_drug_list_and_maximum_fair_price_data_file_20261125.zip`,
  recorded as `served_name` in the manifest and in `sources.mfp`. That name would make the cache
  path too long for Windows (260 characters), so the file is cached as the address's name with
  the date added, `selected-drug-list-mfp-data-file-20261125.zip`. The fetcher accepts either
  kind of address. Either way the date printed with the link, the date in the file's name and the
  date in its CSV member's name must agree: that date is the file's as-of date. Today 60,269
  bytes, Last-Modified 2026-11-25.
- **Cadence.** No fixed schedule: CMS posts a new file when the list or a price changes (new
  selected drugs each year, inflation adjustments for the coming year, renegotiations,
  deselections, new NDCs). The rows of the 2026-11-25 file carry six `As of Date`s, from
  8/15/2024 to 11/23/2026.
- **Licence and terms.** Neither the page, the CSV nor the Excel copy in the zip states a licence
  or terms for the file (read 2026-11-08, for the file of 2026-11-02; the CSV of 2026-11-25 is
  again a header and data rows only). It is a work of a US federal agency
  (https://www.usa.gov/government-copyright: not subject to copyright in the US, no implied
  endorsement, no agency logos without permission), which is what `sources.mfp.license` cites.
- **File format.** The zip holds the CSV
  (`CMS_Negotiation_Program_Selected_Drug_List_and_Maximum_Fair_Price_Data_File_20261125.csv`,
  137,046 bytes) and an Excel copy of it (54,156 bytes), which is not read. The CSV is UTF-8 (no
  byte-order mark in this file) and is read in memory, never extracted. Since this file the dates
  are printed without leading zeros (`1/1/2028`). `fetch_mfp.py` refuses a zip with other than one
  CSV member, a header other than the 18 columns below, no rows, a row whose NDC-9, NDC-11, dates,
  IPAY or prices are not in the file's shape (`00003-0894`, `00003-0894-21`, `M/D/YYYY`,
  `$4.145072`), or a row with no start date that has an end date or a price; the old cached zip
  stays in place.
- **Columns.** `IPAY`, `Selected Drug Name`, `Active Ingredient Name or Active Moiety Name`,
  `NDC-9`, `NDC-11`, `XREF NDC-11`, `HCPCS Code`, `MFP Effective Date`, `MFP End Date`, `Single MFP
  per 30 DES`, `NDC-9 MFP per Unit Price`, `HCPCS Code Dosage`, `HCPCS Code Dosage Price`, `HCPCS
  MFP Effective Date`, `HCPCS MFP End Date`, `As of Date`, `Type of Update`, `Remarks`. The file of
  2026-11-25 added `HCPCS Code Dosage`, `HCPCS MFP Effective Date` and `HCPCS MFP End Date` to the
  15 columns of the earlier files. Used: the first five, the two MFP dates and the two prices. Not
  written: `XREF NDC-11` (blank on every row); the HCPCS columns, a negotiated price per HCPCS
  billing unit rather than per NDC (`HCPCS Code` on 19 rows: Cimzia J0717, Cosentyx J3247,
  Entyvio J3380, Orencia J0129 and Xolair J2357; a dosage such as `1 MG`, a price and a start of
  1/1/2028 on 10 of them, those of Cimzia, Cosentyx, Entyvio and Orencia; `HCPCS MFP End Date`
  blank on every row); `As of Date`, `Type of Update` and `Remarks` (they explain a row; the dates
  and prices are what apply).
- **What is in the 2026-11-25 file.** 736 rows; 39 selected drugs (10 with IPAY 2026, 15 with
  2027 and 15 with 2028: Tradjenta, IPAY 2027, is listed again under 2028 for its renegotiated
  price); 216 NDC-9s, 200 of them with at least one row that applies. Types of update: End Date
  289, Inflation 176, Deselect 164, New IPAY 74, Deselection Determination 21, New NDC 6,
  Renegotiation 4, Recalc 2. 144 rows that apply start on 2026-01-01, 2 on 2026-06-01, 245 on
  2027-01-01 and 254 on 2028-01-01.
  - **Rows that never apply.** 70 rows end before they start: 59 Deselect rows running from
    2027-01-01 to 2026-12-31 (NDCs deselected from the program with an end date of 2026-12-31,
    whose 2027 rows are withdrawn this way, prices still printed) and 11 End Date rows from 2026-01-01 to 2025-12-31
    (NDCs removed from the list or whose package size changed). The builder drops them before
    reading their prices; 6 NDC-9s have only such rows and are not written
    (`counts.mfp_file_void_rows`, `counts.mfp_ndc9_void_only`).
  - **Rows with no date and no price.** 21 rows, 12 of Xeljanz and 9 of Xolair, both selected for
    2028: `Type of Update` "Deselection Determination", as of 11/23/2026, with start date, end date
    and both prices blank, and a remark that begins "MFP not established due to deselection
    determination". They never apply. The builder counts them and leaves them out; their 10
    NDC-9s have no other row and are not written (`counts.mfp_file_undated_rows`,
    `counts.mfp_ndc9_undated_only`). A row with no start date but an end date or a price stops
    the fetch and the build.
  - **IPAY 2028.** 99 rows of 15 drugs. 74 New IPAY rows give 12 drugs their first prices from
    2028-01-01 (Anoro Ellipta, Biktarvy, Cimzia, Cosentyx, Entyvio, Erleada, Kisqali, Lenvima,
    Orencia, Rexulti, Trulicity and Verzenio); 4 Renegotiation rows give Tradjenta (NDC-9
    00597-0140) a new price from 2028-01-01, $81.00 per 30-day equivalent supply and $2.900133 per
    unit, after its 2027 price ($78.00 and $2.794808) was end-dated 2027-12-31; the other 21 are
    the Xeljanz and Xolair rows above. In the file of 2026-11-02 the 95 IPAY 2028 rows (59 NDC-9s
    of 14 drugs) started on 2028-01-01 with both prices blank, and were written as entries with no
    price; none is left. The builder still refuses a row with one price blank and the other not.
  - **Future prices.** The 245 rows that apply from 2027-01-01 are the 2027 prices of IPAY 2026
    drugs (85) and the first prices of IPAY 2027 drugs (160). The 254 from 2028-01-01 are 176
    inflation adjustments (49 rows of IPAY 2026 drugs, 127 of IPAY 2027), the 74 first prices of
    IPAY 2028 drugs and Tradjenta's 4. Every 2027 price now ends on 2027-12-31, and every 2028
    price has no end date. Eliquis 5 mg (NDC-9 00003-0894): $231.00 per 30-day equivalent supply and
    $4.145072 per unit from 2026-01-01 to 2026-12-31, $237.25 and $4.257193 from 2027-01-01 to
    2027-12-31, then $245.23 and $4.400440 (written 4.40044) from 2028-01-01 with no end date.
  - **Drugs that leave.** Every row that applies of Entresto, NovoLog/Fiasp, Stelara and Xarelto
    ends on 2026-12-31, and of Farxiga, Januvia, Janumet, Ofev and Pomalyst on 2027-12-31.
  - **Price corrections.** A per-unit price can change while the 30-day price does not: Entresto
    Sprinkle 00078-1231 is $1.229167 per unit from 2026-01-01 to 2026-05-31 ("Imputed price end
    dated to 05/31/2026") and $5.521349 from 2026-06-01 ("Price recalculated based on sufficient
    NDC data"), both at $295.00 for 30 days.
- **How it is read.** `read_mfp` in `tools/build_drugs.py`: rows of one NDC-9 that differ only in
  the NDC-11 or the unused columns, with the same dates and prices, become one price entry. One
  NDC-9 may be listed under two IPAYs of one drug (Tradjenta's, 2027 and 2028): the entry's
  `ipay` is the first, and each per-unit price's reason names the IPAY of its own row. One NDC-9
  must never have two different prices for the same day, nor be listed under two selected drugs
  or ingredients, nor carry the same price and dates under two IPAYs: the build stops rather than
  pick one. Every remaining price entry is written, in force or not; `src/core` decides which
  applies on a date.
- **How it is joined.** By NDC-9: a NADAC row whose NDC-11 begins with a listed NDC-9 carries that
  NDC-9's `mfp` block. CMS lists NDC-11s too, and `ndc11_listed` says whether the row's own NDC-11
  is among them: in this build it is on 185 of the 186 rows; the exception is AUSTEDO XR
  TITR(12-18-24-30 MG), 68546-0477-28, whose NDC-9 CMS lists under other packages. Results: 186
  NADAC rows (120 descriptions; NADAC prices 145 of them per EA and 41 per ML) carry the prices of
  117 of the 200 NDC-9s (39 NDC-9s of IPAY 2026, 57 of 2027, 21 of 2028), covering 26 of the 37
  drugs with a row that applies; 112 of those rows (82 NDC-9s) have a price from 2028-01-01. The
  3 rows of Xeljanz that carried a block in the 2026-11-04 build carry none: CMS set no price.
  The other 83 NDC-9s are in `mfp_without_nadac`: 44 of drugs no NADAC row has at all
  (Calquence, Entyvio, Erleada, Ibrance, Imbruvica, Lenvima, Ofev, Pomalyst, Verzenio, Xifaxan
  and Xtandi), 39 of drugs NADAC has under another NDC-9 (`counts.mfp_*`).
- **Known caveats.**
  - The file does not name the unit of `NDC-9 MFP per Unit Price`; the record's `per` is `unit`
    and its reason says so. Whether it is NADAC's pricing unit for the same NDC is not stated.
  - `Single MFP per 30 DES` is the price of a 30-day equivalent supply, not of a package: 60
    Eliquis tablets at $4.145072 come to $248.70, against $231.00 for 30 days. The reason says it
    is not a package price.
  - The negotiated price is what the negotiation program sets for Medicare. It is not a cash
    price and not what a patient pays, and OpenBill computes no spread or multiple against it.
  - A price applies for its own period: the 2026 prices stop on 2026-12-31 and the 2027 prices
    on 2027-12-31, and the 2027 and 2028 entries are already in the file. A page that shows a
    negotiated price must say which period it is for, and shows a later one as a future price,
    "Medicare's negotiated price from 2028-01-01: ...", never as today's ([decision 80](DECISIONS.md#80-negotiated-prices-for-2028-from-the-cms-file-of-2026-11-25),
    [decision 82](DECISIONS.md#82-negotiated-prices-a-drugs-leaving-date-and-each-cycles-figures-come-from-the-data)).
  - A price that ends on a 31 December with none starting after it is the drug's last: the drug
    leaves the program the next 1 January (mfp-52), and the card says so before and after that day
    ([decision 82](DECISIONS.md#82-negotiated-prices-a-drugs-leaving-date-and-each-cycles-figures-come-from-the-data)). CMS closes a continuing drug's price only when it adds the next one.

## `medicaid_fees` — State Medicaid dispensing fees (hand transcription)

- **What it is.** CMS's quarterly table "Medicaid Covered Outpatient Prescription Drug
  Reimbursement Information by State": for each state Medicaid plan (with DC, Guam and Puerto
  Rico), the ingredient cost basis, the professional dispensing fee and whether a state maximum
  allowable cost applies, for fee-for-service fills. The current table is for the quarter ending
  September 2026 (32 pages).
- **Publisher.** Centers for Medicare & Medicaid Services, on medicaid.gov.
- **Landing page.** https://www.medicaid.gov/medicaid/prescription-drugs/state-prescription-drug-resources
  (updated 2026-10-22; CMS says there that it updates the chart quarterly and archives the
  previous four quarters). A similarly named HTML page under that address,
  `.../state-prescription-drug-resources/medicaid-covered-outpatient-prescription-drug-reimbursement-information-state`,
  still shows the quarter ending September 2022 and is not used.
- **Download URL pattern.** Found on the landing page: exactly one PDF link whose text begins
  "Medicaid Prescription Reimbursement Information by State" and names the quarter. The name
  changes from quarter to quarter (the March 2026 file was `...Quarter-Ending-March-2026.pdf`).
  Today https://www.medicaid.gov/medicaid-prescription-reimbursement-quarter-ending-sep-2026.pdf
  (535,996 bytes, sha256 `37228fa0e1ae504bd20593f2703892bb3eeeadfe7964cf43f3fedecede33075d`).
- **Cadence.** Quarterly. Posted 2026-10-22 for the quarter ending 2026-09-30.
- **Licence and terms.** Neither the page nor the PDF states a licence or terms for the table
  (read 2026-11-08). It is a work of a US federal agency (https://www.usa.gov/government-copyright),
  which `sources.medicaid_fees.license` cites.
- **How it is read: by a person.** No script reads a figure from the PDF. The fees are transcribed
  into `tools/sources/medicaid_dispensing_fees.csv` from the text of each page and checked against
  two earlier independent readings. Its `#` header names the PDF's file name, download URL,
  quarter, effective and posting dates, sha256, size and page count; its columns are
  `jurisdiction`, `type`, `fee_low`, `fee_high`, `tiered`, `fee_text` (the fee cell as printed,
  bullets joined with ` | `), `nadac_named` (yes, no or partial), `nadac_basis` (the ingredient
  cost cell as printed), `formula`, `page` and `note` (OpenBill's). `fee_low` and `fee_high` are
  the lowest and highest **standard retail** dispensing fee; tribal, out-of-state, mediset,
  compounding, specialty, clotting factor, 340B, long-term care, mail, government and repackaging
  rates stay in `fee_text` and are left out of the two figures.
  - `fetch_medicaid_fees.py` downloads the PDF the page links and fails (exit 4, nothing kept) if
    the page links another quarter or file name, or if the file's sha256 or size is not the one in
    the transcription's header: the transcription would then describe an older table.
  - `build_drugs.py` stops if the header does not name the cached PDF (name, sha256, size) or its
    posting date differs from the manifest's, if the columns differ, and on any row with an unknown
    type or page, one fee blank and the other not, a fee that is not dollars and cents or not above
    zero, `fee_low` above `fee_high`, a `tiered` flag that disagrees with the two fees, a fee with
    no `fee_text`, or neither a fee nor a formula. It computes no median or other figure from the
    table.
- **What is written.** 53 entries: 50 states, DC, Guam and Puerto Rico; 52 with a figure; 14
  tiered (Alaska, Arkansas, California, Colorado, Georgia, Idaho, Illinois, Michigan, Montana,
  Ohio, Oregon, Tennessee, Washington, Wisconsin; by prescription volume, location or kind of
  drug); NADAC named in the ingredient cost basis by 46, not by 6, and for some drugs only by 1
  (DC). Figures measured from the transcription for this page, not stored: the lowest standard
  fee is $4.40 (Guam); over the 50 states and DC with a figure (all but Texas), each entry's
  lowest standard tier runs from $8.30 (Ohio, 100,000 or more prescriptions a year) to $12.83
  (Montana), median $10.50; the highest standard tier anywhere is $22.17 (Alaska, pharmacies off
  the road system).
- **Known caveats.**
  - These are the fees a state plan sets for Medicaid fee-for-service fills. The table does not
    say whether Medicaid managed-care plans pay them, and they are not a cash price.
  - Texas gives a formula and no dollar figure, so its entry has `formula` and no `fee_low` or
    `fee_high`; it cannot go into a median.
  - Missouri's $12.22 is the in-state fee before an adjustment for the Missouri Pharmacy
    Reimbursement Allowance whose size the table does not give, so the fee is at least $12.22.
  - Some cells are printed with errors, kept as printed and explained in `note`: Wisconsin's
    "$35,000 or more prescriptions" (read as 35,000 prescriptions), Ohio's "Between than".
  - www.medicaid.gov sometimes refuses the fetcher (on 2026-11-08 some requests got HTTP 403 and
    a later one downloaded the file). OpenBill sends its own User-Agent and does not change it to
    get past a refusal. Then download the PDF in a browser and run
    `python tools/fetch_medicaid_fees.py --import <that file>`: it is checked against the
    transcription's header in the same way before it is cached.
  - A new quarter means a new transcription: read every page again, rewrite the CSV and its
    header, then fetch and build.

## `sdud` — State Drug Utilization Data (national rows)

- **What it is.** What state Medicaid programs report to CMS for the outpatient drugs they
  reimbursed: per NDC, per quarter, the units reimbursed, the number of prescriptions and the
  amounts reimbursed, on separate rows for fee for service (`FFSU`) and managed care (`MCOU`). The
  rows whose State is `XX` are CMS's national totals; OpenBill reads only those (facts sdud-01,
  sdud-04, sdud-05).
- **Publisher.** Centers for Medicare & Medicaid Services, on data.medicaid.gov.
- **Landing pages.** One dataset a year: "State Drug Utilization Data 2026"
  (https://data.medicaid.gov/dataset/2957a7f9-9a15-453e-9afd-3bbdcbac8fd3) and "State Drug
  Utilization Data 2025" (https://data.medicaid.gov/dataset/158a1baa-5506-400a-8ec3-97756f0b0536),
  both modified 2026-11-24. CMS's page about the data is
  https://www.medicaid.gov/medicaid/prescription-drugs/state-drug-utilization-data.
- **Download.** `tools/fetch_sdud.py` finds the yearly datasets through the data.medicaid.gov
  search and metastore (never a pinned dataset id), asks the datastore how many national rows each
  quarter has, newest first, until it has the newest four quarters with rows (they must be four in
  a row), and downloads each quarter's national rows from
  `https://data.medicaid.gov/api/1/datastore/query/{dataset}/0/download?format=csv&conditions[0][property]=state&conditions[0][value]=XX&...`
  with `year` and `quarter` conditions. It writes them as one CSV, one header, oldest quarter first:
  `sdud-national-2025q3-2026q2.csv`, 27,699,299 bytes, sha256 `6b5fcc1536d5…`. The datastore sends
  no ETag, so the file is downloaded again only when a dataset's modified date or the quarters
  change, or with `--force`. `fetch_all.py` runs it.
- **Cadence.** Quarterly. CMS posted 2026 Q2 (ended 2026-06-30) on 2026-11-24, 147 days later, and
  posts the next quarter about three months after that, so `SOURCE_INFO.sdud` calls the four
  quarters stale 242 days after the newest one ends.
- **Licence.** The datasets' metastore entries give
  https://www.usa.gov/publicdomain/label/1.0/ (public domain), which `sources.sdud.license` cites.
- **How it is read.** The fetcher checks every part before it is kept: the header (15 columns), the
  state (`XX`), the year and quarter asked for, an 11-digit NDC, `FFSU` or `MCOU`, numbers that
  read as numbers, a suppressed row with no numbers at all (its amount included), and the row count
  the datastore gave for the query. `build_drugs.py` reads the file again and stops on any row
  outside those national rows and quarters, and on any unsuppressed row whose units, prescriptions
  or Total Amount Reimbursed do not read; it sums units in thousandths and amounts in cents, so the
  sums are exact. Suppressed rows add nothing and are counted.
- **What is written.** `medicaid_use` on each NADAC row whose NDC has rows (above), and
  `counts.medicaid_use`: 319,800 national rows in the file, 81,832 of them suppressed, 50,908 NDCs,
  23,115 of them not in this NADAC week.
- **Known caveats.**
  - CMS suppresses a cell under 11 prescriptions (fact sdud-02): the row is there, with
    "Suppression Used" true and no numbers. A product sold in small numbers can have every row
    suppressed (215 products today), and then it has no fill.
  - Units are counted in the NDC's rebate program unit type (fact sdud-03), which is not always
    NADAC's pricing unit: an inhaler can be counted per inhaler where NADAC prices grams, a kit per
    syringe where NADAC prices the kit. `src/core` uses an NDC's units only when its one unit type
    maps to NADAC's unit, checks the quotient against FDA's packages, and checks the amount
    reimbursed against NADAC's price for the same units (decision 94).
  - The two programs can count one NDC in different units: VOQUEZNA DUAL PAK's fee-for-service rows
    count packs and its managed care rows tablets and capsules. `medicaid_use.fee_for_service` keeps
    the fee-for-service rows' units and prescriptions beside the sums, and `src/core` uses no fill
    when the two are over 3 times apart (decision 99).
  - Total Amount Reimbursed is what Medicaid and others (a third party, the patient's share) paid
    the pharmacy, dispensing fees included (fact sdud-04). It is never shown: it is only a check
    on the units.
  - The data describe Medicaid prescriptions, not anyone's own prescription or a cash price.

## `mdrp` — Medicaid Drug Rebate Program product data

- **What it is.** "Drug Products in the Medicaid Drug Rebate Program": per NDC, per quarter, the
  product's details as its labeler reports them to the rebate program, among them the Unit Type
  (TAB, CAP, EA, ML, GM, TDP, SUP, AHF, MCI). State Drug Utilization Data counts an NDC's units in
  that unit type (fact sdud-03).
- **Publisher.** Centers for Medicare & Medicaid Services, on data.medicaid.gov.
- **Landing page.** https://data.medicaid.gov/dataset/0ad65fe5-3ad3-5d79-a3f9-7893ded7963a
  (modified 2026-11-09; newest quarter 2026 Q3).
- **Download.** Found by title through the metastore, like `sdud`. `fetch_sdud.py` downloads its
  NDC, Year, Quarter and Unit Type columns from the oldest SDUD year on (2025 Q1 to 2026 Q3):
  `mdrp-unit-types-2025q1-2026q3.csv`, 7,483,580 bytes, sha256 `e96f69c9cf3c…`, 331,263 rows,
  54,183 NDCs (TAB 149,384 rows, ML 92,881, CAP 39,501, EA 26,243, GM 16,372, TDP 3,879, AHF 1,829,
  SUP 1,043, MCI 131).
- **Cadence.** Quarterly. Only the unit type is read, which rarely changes, so `SOURCE_INFO.mdrp`
  calls it stale after 183 days.
- **Licence.** The metastore gives https://www.usa.gov/government-works, which
  `sources.mdrp.license` cites.
- **How it is read.** `build_drugs.py` stops on a header other than `NDC, Year, Quarter, Unit Type`
  and on any row without an 11-digit NDC or a unit type of two or three capital letters. For each
  NADAC NDC it writes the distinct unit types of the four SDUD quarters, sorted, as
  `medicaid_use.unit_types`. On today's rows: TAB on 17,020 rows priced per EA, CAP on 4,072, ML on
  3,574 priced per ML, GM on 1,569 priced per GM, EA on 718 priced per EA, TDP on 421; the pairs that
  disagree (ML or GM on a row priced per EA, EA on a row priced per ML or GM, and so on) are a few
  hundred.
- **Known caveats.** A unit type is the labeler's report. Two in four quarters (15 rows) means it
  changed, so that NDC's units are not used.

## `nadac_same_year` — NADAC's own file of Part D's data year

- **What it is.** The same NADAC dataset as `nadac`, for another calendar year: data.medicaid.gov
  keeps one dataset per year, each a CSV stacking every weekly file of that year (`As of Date`).
  OpenBill reads the year Part D's figures cover, so that the same-year check can set Part D's
  average for 2024 against NADAC of 2024 ([decision 95](DECISIONS.md#95-owner-call-price-over-time-the-same-year-check-and-the-since-january-line-n5)).
- **Publisher.** Centers for Medicare & Medicaid Services, on data.medicaid.gov.
- **Landing page.** https://data.medicaid.gov/dataset/99315a95-37ac-4eee-946a-3c523b4c481e
  (dataset "NADAC (National Average Drug Acquisition Cost) 2024").
- **Download.** `tools/fetch_nadac_year.py` reads Part D's data year from the manifest's `partd`
  entry (so `fetch_all.py` runs it after `fetch_partd.py`), finds that year's dataset through the
  DKAN API as `fetch_nadac.py` finds the current one, and takes whatever URL the API gives:
  `https://download.medicaid.gov/data/nadac-national-average-drug-acquisition-cost-12-25-2024.csv`,
  129,680,716 bytes, sha256 `f9ed76c6c404…`, retrieved 2026-12-09. Before a new file replaces the
  cached one it checks the header, that every weekly file in it is of that year, and that one is on
  or after 1 July. With no network it checks the cached copy and says NOT REFRESHED; the same
  `--offline`, `--force` and `--require-online` as the other fetchers.
- **Cadence.** Once a year in practice: the 2024 dataset is complete (52 weekly files,
  2024-01-03 to 2024-12-25). A new file is needed when Part D publishes its next data year.
  `SOURCE_INFO.nadac_same_year` calls it stale 913 days after its last weekly file, as Part D's
  figure is, and the card gives no freshness chip for it (owner call 95-6).
- **Licence.** As `nadac`: the dataset's metadata gives https://www.usa.gov/publicdomain/label/1.0/.
- **How it is read.** `build_drugs.py` `read_same_year()` and `same_year_rows()` read the weekly
  file of 2024-07-03, the first on or after 1 July (29,323 NDCs), as `read_nadac_history()` reads a
  week: within one week the row with the latest Effective Date counts. A current row priced there in
  its current unit gets `row.nadac_same_year`, a `filed` record whose `as_of_date` is that week and
  whose `effective_date` is the rate's own: 22,660 rows (18,838 per EA, 2,513 per mL, 1,309 per
  gram; none in another unit, `counts.nadac_same_year`). The builder stops when a weekly file is not
  of Part D's year, when no file is on or after 1 July, or when the manifest's mid-year week is not
  the file's.
- **How well one file stands in for the year** (`sources.nadac_same_year.stand_in`). Over the
  19,799 current NDCs priced in their current unit in all 52 weekly files of 2024, the build
  compares the 2024-07-03 value with the mean of all 52: the median difference is 5.3% and the 90th
  percentile 14.3% (nearest rank). The card's same-year record gives both in its caveats.
- **Spot checks.** Three entries (`same-year-*`), re-read by `tools/reverify_spotchecks.py` from
  the 2024 dataset's API at the mid-year week, as the `nadac` entries are at the newest week.
- **Known caveats.** NDCs come and go: 7,497 of today's rows are not in the 2024-07-03 file in
  their current unit. The product's figure is the lower middle of the NDCs that are, so it can rest
  on fewer NDCs than today's (641 of the 1,986 checks shown); the record's reason says how many.

## Re-verifying the `mfp` and `medicaid_fees` spot checks by hand

`tools/reverify_spotchecks.py` re-reads the NADAC and Part D spot checks from the publishers'
APIs. These two sources have no API, so after a refresh that changes either file it lists their
entries for a person, and `tests/spotchecks.test.js` fails until at least 3 entries of each are
pinned to the file `data/drugs.json` was built from (decision 12). For each entry:

1. **`mfp` entries** (`mfp-*`, `where` `row` with an `ndc`, or `mfp_without_nadac` with a
   `key`). Open the new zip and read its CSV member with any CSV reader, not OpenBill's builder.
   Find the rows of the entry's NDC-9 (and NDC-11) for the period the entry names, and check the
   cell (`NDC-9 MFP per Unit Price` or `Single MFP per 30 DES`) against the value at the entry's
   `path` in `data/drugs.json`. `prices.N` counts price entries in order of start date, so check
   that `N` still points at the same period: a new period in the file moves the later ones. (The
   file of 2026-11-25 added a period from 2028-01-01 after the others, so no earlier `N` moved.)
2. **`medicaid_fees` entries** (`fee-*`, `where` `medicaid_dispensing_fees` with a `key`). Only
   after the new quarter has been transcribed. Open the new PDF, read the entry's page (for
   example `pdftotext -raw -enc UTF-8 -f 21 -l 21`), find the jurisdiction's fee cell, and check
   the figure (or, for Texas, the formula) against both the transcription and `data/drugs.json`.
3. If they agree, rewrite the entry's `value`, `source_file`, `verified_via` (the file's sha256
   and size, the member or page, and the row or text read, quoted) and `verified_on`. If they
   disagree, fix the pipeline or the transcription first; never repoint an entry without reading
   the new file.

## Re-verifying the `sdud` and `mdrp` spot checks by hand

`tools/reverify_spotchecks.py` has no reader for these two either, so it lists their entries
(`sdud-*`, `mdrp-*`) for a person, and `tests/spotchecks.test.js` wants at least 8 `sdud` and 2
`mdrp` entries pinned to the files `data/drugs.json` was built from. After a refresh that changes
either file:

1. **`sdud` entries** (`where` `row` with an `ndc`, `path` `medicaid_use.units`,
   `.prescriptions` or `.reimbursed`). Ask the datastore for the NDC's national rows of each
   quarter, for example
   `curl -s "https://data.medicaid.gov/api/1/datastore/query/<dataset>/0?conditions[0][property]=ndc&conditions[0][value]=<ndc>&conditions[1][property]=state&conditions[1][value]=XX"`
   for each yearly dataset, or read them from the cached CSV with any CSV reader. Add up Units
   Reimbursed, Number of Prescriptions and Total Amount Reimbursed over the rows of the four
   quarters that are not suppressed, and check each sum against the entry's value and
   `data/drugs.json`.
2. **`mdrp` entries** (`path` `medicaid_use.unit_types`). Ask the rebate program dataset for the
   NDC's rows of the four quarters and check that each gives the same Unit Type as the entry.
3. If they agree, rewrite `value`, `source_file`, `verified_via` and `verified_on` as above.

---

## Brief sources not yet used

Tier 1 and Tier 2 sources from the product brief that no builder reads yet:

| source | publisher | status |
|---|---|---|
| Federal Upper Limits (FUL) | CMS, data.medicaid.gov | not yet used |
| Clinical Laboratory Fee Schedule | CMS, cms.gov | not yet used |
| Physician Fee Schedule | CMS, cms.gov | not yet used |
| Medicare Physician & Other Practitioners | CMS, data.cms.gov | not yet used |
| Medicare Inpatient Hospitals by Provider and Service | CMS, data.cms.gov | not yet used |
| Medicare Outpatient Hospitals by Provider and Service | CMS, data.cms.gov | not yet used |
| Hospital cost reports (HCRIS) | CMS, cms.gov | not yet used |
| RxNorm (brand, generic and dose normalisation) | National Library of Medicine | not yet used |
| openFDA (labels, shortages) | FDA, open.fda.gov | not yet used (the NDC bulk file was evaluated and rejected for RxCUI, above) |
| FDA NDC excluded-products file | FDA | evaluated, not used (above) |

Tier 3 (hospital machine-readable price files) is out of scope for phase 1.
