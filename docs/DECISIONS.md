# Decisions

A numbered log of the choices behind OpenBill: context, decision, consequences. Entries are
not rewritten; a later entry supersedes or amends an earlier one by number, and the earlier
entry carries a one-line note pointing at it. Entries 1 to 23 were recorded on 2026-10-17,
during phase 1; entries 24 to 32 were recorded later the same day, after a review and a
rebuild of `data/drugs.json`, entries 33 to 48 on 2026-10-18, entries 49 to 52 on 2026-10-19,
entries 53 to 55 on 2026-11-06, and entries 56 to 69 on 2026-11-08.
Entries 39 to 49 are phase 2: the cost-plus estimate, "what you were charged" and the drug
pages. The contract
they produce is [ARCHITECTURE.md](ARCHITECTURE.md).
Entries 57 to 69 are stage 2: the r/pharmacy review's four fixes (F1 to F4: the average invoice
price, how the two compare, negotiated prices, and NADAC plus the median Medicaid fee), the audit's
fixes that go with them, and the owner's calls, each a default the owner may change.

## 1. NADAC from the yearly cumulative CSV, newest As of Date only

*Amended by [decision 95](#95-owner-call-price-over-time-the-same-year-check-and-the-since-january-line-n5): every weekly file of the year is kept per row
(`nadac_history.weekly`), and NADAC's yearly file of Part D's data year is read too, at its first
weekly file on or after 1 July.*

**Context.** data.medicaid.gov publishes one NADAC dataset per calendar year. Its CSV stacks
every weekly file of that year, told apart by the "As of Date" column. The 2026 file
retrieved on 2026-10-17 is 107 MB and holds 41 weekly files.

**Decision.** `tools/fetch_nadac.py` finds the newest "NADAC (National Average Drug
Acquisition Cost) <year>" dataset through the data.medicaid.gov API and downloads its CSV
only when the URL, ETag or Last-Modified changes. `tools/build_drugs.py` keeps only the rows
with the newest As of Date: 30,031 rows for 2026-10-14.

**Consequences.** Every refresh downloads the whole year to use one week. Older weeks stay in
the cache and are not used. If CMS changes the columns, the fetcher stops instead of
guessing.

## 2. One row per NDC-11; products grouped by NADAC description

*Amended by [decision 43](#43-fda-pharmacologic-classes-for-class-pages-and-related-drugs): a brand and its generic are still separate products, but each drug page links its brand and generic siblings, found through FDA's nonproprietary names.*

**Context.** NADAC prices each NDC separately, and many NDCs share a description: 57 NDCs
are "METFORMIN HCL 500 MG TABLET". The 2026-10-14 week has 30,031 NDCs under 5,936
descriptions.

**Decision.** A row is one NDC-11, unique: the identity key. A product, which is what people
search for and what a card shows, is the group of rows that share a NADAC description.

**Consequences.** A brand and its generic are separate products (`LIPITOR 20 MG TABLET`,
`ATORVASTATIN 20 MG TABLET`) until there is an RxNorm identity (decision 14). NDCs in one
product can carry different prices and dates, so the card has to show that rather than pick
one.

## 3. A provenance record on every number, with kind, as_of_date, per and period

*Amended by
[decision 28](#28-an-unreconciled-crosswalk-package-size-is-a-quantity-with-no-unit): `kind`
also has `quantity`, a measured amount whose `per` is set only when the source states the unit.*

**Context.** The brief asks for `value, state, reason, source_name, source_url,
source_file, effective_date, retrieved_date` on every number. That isn't enough to show a
number correctly or to compare two: $0.01451 per what, and from which week's file?

**Decision.** Every record also has `kind` (`usd`, `percent`, `count`, `ratio`), and where
they apply `as_of_date` (the source file's own date), `per` (the unit) and `period` (the
span of period data). `validateRecord()` in `src/core/provenance.js` defines a valid
record, and the tests run it over every record in `data/drugs.json`.

**Consequences.** The same source fields repeat on thousands of records, so the page inlines
a packed form (decision 6). A calculation can now see its inputs' units and periods, which is
what decides whether it is `derived` or `estimated`.

## 4. Python extracts filed facts; the JavaScript core applies every rule

**Context.** Two languages computing the same thing will drift, and the methodology page
would describe one of them.

**Decision.** The Python builders only copy numbers printed in a source file (state
`filed`) and join them on identity keys. Every calculation (pack totals, unit conversions,
coinsurance, the spread) is a rule in `src/core/rules.js`. Its `RULES` and `HONESTY`
constants also render `methodology.html`.

**Consequences.** `data/drugs.json` holds no computed numbers. The page, the methodology page
and the tests run the same code, so the methodology can't describe a formula the page
doesn't use.

## 5. Deterministic builds: no timestamps, LF line endings

*Amended by [decision 41](#41-static-drug-pages-built-on-deploy-and-not-committed): the sitemap's `lastmod` dates come from git commit dates, which are inputs, not the clock.*

**Context.** Generated files are committed and a test checks they match their inputs. A
build time, an unsorted key or a CRLF would make every build a diff.

**Decision.** No output contains a build time. Rows and keys are written in a fixed order.
Every text file uses LF (`.gitattributes`, `.editorconfig`, and writers that set the line
ending). Dates come from the sources and the manifest, never the clock; core code that
needs today's date takes it as an argument.

**Consequences.** `node build.js --check` can compare bytes, and anyone can rebuild from the
same cache and get the same files.

## 6. data/drugs.json committed in full; the page inlines a lossless packed form

*Amended by [decision 26](#26-inline-data-is-deflate-raw-and-base64-the-browser-floor): the
packed form is now inlined deflate-raw compressed and base64-encoded.*

**Context.** Reviewers need to see what a data refresh changed. A page that inlines the full
JSON would repeat the same provenance fields on every record.

**Decision.** `data/drugs.json` is committed in full, one row per line, so a refresh diff
shows which NDCs changed. The page inlines `packDrugs(doc)`; `unpackDrugs(packDrugs(doc))`
must deep-equal `doc`, and a test checks it.

**Consequences.** Anyone can audit a number from the JSON without running the page. The
repository grows with every refresh.

## 7. Medicare reference: Part B by exact NDC when available, else Part D by name

*Superseded by [decision 18](#18-reference-price-part-d-first-then-part-b-both-in-the-panel)
(Part D comes first) and
[decision 19](#19-a-part-b-spread-is-derived-only-for-a-single-labeler-code) (a Part B spread
is derived only for a single-labeler code).*

**Context.** Medicare publishes two drug prices that can sit beside NADAC. The Part B payment
limit is quarterly, per HCPCS billing unit, and joins to an NDC through CMS's crosswalk;
Part B mostly covers drugs given in a clinic or doctor's office. Part D Spending by Drug is
annual and lists drugs by brand and generic name only.

**Decision.** If the crosswalk maps a row's NDC to a HCPCS code and its package unit is the
NADAC unit, the reference is the Part B payment limit converted to the NADAC unit, and the
spread is `derived`: same NDC, same quarter, an exact unit conversion. Otherwise the
reference is Part D, matched by name, unless the Part D file flags the figure as an outlier
or it is per a different unit. Otherwise there is no reference, and the card says why
(`referencePrice()` in `src/core/rules.js`).

**Consequences.** A Part D spread is always `estimated`: Part D averages all strengths and
forms of a drug, covers a different year (data year 2024), and is gross of rebates. The
reason on the record says so.

## 8. The Part D join is by name, helped by the FDA NDC Directory; precision over recall

*Superseded in part by
[decision 16](#16-schema-v3-part-d-and-part-b-figures-in-tables-keyed-the-way-cms-keys-them):
`part_d.match` is gone. Later join rules are in decisions 22, 24 and 30.*

*Amended by [decision 92](#92-owner-call-what-part-d-spent-under-a-name-n7): one figure, Part D's
total under a name, is shown for the name, never for a product.*

**Context.** Part D Spending by Drug has no NDCs. NADAC descriptions are not the names Part D
uses: "METFORMIN HCL 500 MG TABLET" against brand and generic names with no strength or form.

**Decision.** A row is matched to Part D brand and generic names using its NADAC description
and, when its NDC is in the FDA NDC Directory (exact package NDC), the FDA proprietary and
nonproprietary names. If more than one Part D row matches, or the brand or generic basis is
unclear, there is no match. `part_d.match` records which names matched and on which basis;
the exact rules are in `tools/build_drugs.py`.

**Consequences.** Some rows say "We don't know yet" where a looser match would show a number.
A wrong Medicare price is worse than none. Rows with no FDA identity have only the NADAC
description to match on, so they match less often.

## 9. effective_date for period data is the end of the period

*Superseded by
[decision 21](#21-effective_date-for-period-data-is-the-start-of-the-period-dates-are-utc):
period data is now effective from the start of its period.*

**Context.** Annual and quarterly data describe a span, but a record has one
`effective_date`, and derived records take the oldest date of their inputs.

**Decision.** For period data, `effective_date` is the last day of the period, and the span
goes in `period` (`YYYY-MM-DD/YYYY-MM-DD`). Part D data year 2024 is effective 2024-12-31.

**Consequences.** For a quarter still in progress the date is in the future: the October
2026 Part B quarter is effective 2026-12-31, later than the date it was retrieved. Read
`effective_date` together with `period`. Freshness is not measured from `effective_date`
for period data: `SOURCE_INFO` in `src/core/sources.js` counts a Part B figure's age from
the start of its quarter and a Part D figure's from the end of its data year.

## 10. Strict CSP from hashes; everything inlined; IBM Plex self-hosted

*Amended by [decision 41](#41-static-drug-pages-built-on-deploy-and-not-committed): the static drug pages have no script and load one shared stylesheet and the fonts from the same origin, under their own CSP. The app page is unchanged.*

**Context.** The page must work from `file://`, offline, with no third-party requests, while
rendering strings from files nobody here controls.

**Decision.** `build.js` inlines the script, the CSS, the fonts (as `data:` URIs) and the
data, hashes the inline script and style, and writes a CSP meta tag:
`default-src 'none'; script-src 'sha256-…'; style-src 'sha256-…'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'`.
The type is IBM Plex Sans and IBM Plex Mono, one family under the SIL Open Font License,
latin subset, self-hosted.

**Consequences.** No inline `style=""` attributes, no inline event handlers, no `eval`. Any
change to the script or CSS changes its hash, so the page must be rebuilt, and the sync test
enforces that. A meta CSP can't set `frame-ancestors`; anyone hosting the page has to send
that as a header.

## 11. The repo URL comes from the maintainer's GitHub login and lives in one constant

**Context.** "Wrong? Tell us" links, the methodology page and the docs need the repository
URL, and the repository didn't exist yet.

**Decision.** The URL is `https://github.com/destinjones/openbill`, built from the
maintainer's GitHub login. The page takes it from `REPO_URL` in `src/core/config.js`;
`repository.url` in `package.json` repeats it, and a unit test pins the constant.

**Consequences.** A fork changes `REPO_URL` for the page. Markdown and YAML can't import a
constant, so the docs that need an absolute URL (the badges, the security advisory link, the
issue-form contact link, the changelog link) spell it out. Search for `destinjones/openbill`
when forking.

## 12. Spot checks are pinned to source files; every refresh re-verifies at least ten

*Amended by [decision 55](#55-the-refresh-harness-page-dates-smaller-preview-images-and-ci-hardening): a floor per source as well as the total, and a tool that re-verifies NADAC and Part D through the government APIs.*

*Amended by [decision 57](#57-the-stage-2-refresh-schema-4-and-freshness-tiers): there are 71 spot checks. The negotiated prices and the fee table have no API, so at least 3 of each are read by hand from the source files.*

**Context.** Unit tests show the code does what we meant. They can't show the number matches
the government file.

**Decision.** `tests/spotchecks.json` lists known values. Each entry names the source file it
was read from and how it was independently verified. The test fails if fewer than ten apply
to the current data. Each data refresh re-verifies at least ten against the new files.

**Consequences.** A refresh takes a person, not just a script. A spot check pinned to an old
file stops counting toward the ten instead of passing quietly.

## 13. External link checks are opt-in

*Amended by [decision 50](#50-links-into-openbills-own-website-are-checked-against-this-commits-build): links into OpenBill's own website are checked against a local build, not the network.*

*Amended by [decision 55](#55-the-refresh-harness-page-dates-smaller-preview-images-and-ci-hardening): external links are checked by their own weekly workflow, and the required `links` job no longer goes to the network or uses `continue-on-error`.*

**Context.** The docs link to the project's own GitHub pages (the CI badge, the issue forms,
security advisories), which can't resolve before the first push. Some government sites also
refuse scripted requests: on 2026-10-17 www.medicaid.gov answered 403 to a request sent
with OpenBill's fetcher user agent, and 200 to the same request from curl.

**Decision.** `tests/docs-links.test.js` always checks relative links and anchors. It checks
external links only when `OPENBILL_CHECK_EXTERNAL=1`. CI runs that as a separate `links` job
with `continue-on-error: true`.

**Consequences.** A dead external link doesn't block a merge, so someone has to read the
`links` job.

## 14. RxNorm is deferred; identity is the FDA NDC Directory for now

*Amended by [decision 43](#43-fda-pharmacologic-classes-for-class-pages-and-related-drugs): the FDA identity now carries FDA's pharmacologic classes; RxNorm is still not built.*

**Context.** The brief's Tier 2 join keys are the FDA NDC Directory, RxNorm (one identity for
brand, generic and dose) and openFDA (labels, shortages), to be built before anything joins.

**Decision.** Phase 1 ships with the FDA NDC Directory, joined by exact package NDC, as the
only identity. RxNorm and openFDA are not built. `identity.rxcui` is reserved and optional.

**Consequences.** Tier 2 isn't finished, which departs from the brief's order. The Part D
name join runs without RxNorm, which is one reason it is strict (decision 8). Brand and
generic stay separate products (decision 2). RxNorm and FDA drug shortages are good first
issues in [CONTRIBUTING.md](../CONTRIBUTING.md#good-first-issues).

## 15. The brief's mock card numbers were illustrative

*Amended by [decision 39](#39-no-cash-prices-a-cost-plus-estimate-from-nadac-instead): there is still no cash price source; the card adds a cost-plus estimate, labelled `estimated`, and the headline multiple stays Medicare ÷ NADAC.*

*Amended by [decision 61](#61-nadac-plus-the-median-state-medicaid-dispensing-fee-in-place-of-decision-39s-estimate): decision 39's estimate is replaced by NADAC plus the median state Medicaid dispensing fee, also `estimated` and never a cash price.*

**Context.** The brief's card mock shows metformin HCl 500 mg, 60 count: "Pharmacy pays
$4.12", "Cash list price $47.30", "11.5× the spread", and says its numbers are illustrative.

**Decision.** The page shows only numbers read from the data or computed from it by a rule.

**Consequences.** Real NADAC for 60 metformin HCl 500 mg tablets is $0.87, not $4.12: 60 ×
$0.01451 per tablet, rounded half-up to cents. That is the NADAC for all 57 NDCs described
as "METFORMIN HCL 500 MG TABLET" in the file with As of Date 2026-10-14, effective
2026-09-23. Phase 1 has no cash list price source; the second number on the card is a
Medicare reference price, and the multiple is computed from it. The mock's "eff. 2026-10-14"
is the file's As of Date; the metformin rows are effective 2026-09-23. Those are two
different fields, `as_of_date` and `effective_date`.

## 16. Schema v3: Part D and Part B figures in tables keyed the way CMS keys them

**Context.** Medicare Part D publishes one figure per drug name, covering every strength and
form, and Part B one payment limit per HCPCS code. Schema 2 copied those figures onto every NDC
row that joined them (in the 2026-10-14 build, 19,321 rows share 1,461 Part D figures and 1,427
rows share 138 Part B limits). That made `data/drugs.json` 60.2 MB, and it made the figures
look as if they were per NDC. They are not.

**Decision.** Schema `openbill.drugs/3` writes those figures once, in tables keyed the way CMS
keys them: `part_d_names`, keyed `"<Brnd_Name>|<Gnrc_Name>"` with CMS's own strings, and
`part_b_codes`, keyed by HCPCS code. A row points at them: `part_d = { key, basis }`, and
`part_b = { hcpcs, ... }` with the crosswalk's package figures for that NDC, which really are
per NDC. NADAC and the FDA identity stay on the row. `linkRows(doc)` in `src/core/pack.js`
expands the pointers for the rules, and a pointer to a missing entry throws rather than reading
as "not found".

**Consequences.** `data/drugs.json` is 35.1 MB (35,127,111 bytes) for the 2026-10-14 build. A
refresh diff shows a changed Part D figure once, on its name, not on every NDC. The page and
the tests read rows through `linkRows()`; linked rows share the table objects, so they are
read-only. Decision 8's `part_d.match` is gone: `basis` says how CMS names the Part D row, and
`counts.part_d_by_join` counts which step of the join matched. The packed form (decision 6)
packs the tables with the rows.

## 17. Pack totals keep the unit price's state

**Context.** A pack total is a calculation: 60 tablets × $0.01451. Under the record rules alone
a calculation is `derived` at best, so a `filed` NADAC price would turn into a `derived` total
on the card's main line, although nothing was inferred and no published rule was applied.

**Decision.** Multiplying a unit price by the quantity the reader picked is the reader's own
arithmetic, not a rule. `unitTotal()` keeps the state and every source field of the price it
scales (source, file, dates, period). Only the value, `per` ("60 EA") and the reason change, and
the reason shows the multiplication: "60 × $0.01451 per EA, rounded to cents: $0.87 (exactly
$0.8706, rounded half-up)." The total is rounded half-up to cents. A total above zero but under
half a cent shows as `<$0.01`, never as $0.00.

**Consequences.** A pack total of a `filed` NADAC price is `filed`, and its source link is the
NADAC dataset, not methodology.html. The rule stays in `RULES` (`unit-total`), so
methodology.html still explains it. It is the one exception in ARCHITECTURE.md to "a calculated
record is derived or estimated".

## 18. Reference price: Part D first, then Part B, both in the panel

*Amended by [decision 60](#60-medicare-negotiated-prices-by-ndc-9-with-no-multiple-f3): a Medicare negotiated price leads when every NDC on the card has one in force; otherwise Part D, then Part B, as here.*

*Counts updated in [decision 32](#32-counts-after-the-2026-10-17-rebuild); the rule stands.*

**Context.** Decision 7 compared NADAC with Part B first, because the crosswalk joins by exact
NDC and the spread could be `derived`. But Part B pays for a drug only in specific settings,
mostly a clinic or doctor's office: Humulin R vials and Humalog cartridges bill under J1817,
whose short description in the payment limit file is "Insulin for insulin pump use". NADAC
measures what retail pharmacies pay, and Part D is the Medicare program that pays for drugs
dispensed by pharmacies.

**Decision.** Part D comes first: the data-year average for the matched name, when it is per
the row's NADAC unit and CMS does not flag it as an outlier. A blank flag counts as not flagged,
and the reason says so. Otherwise Part B: the current quarter's payment limit converted to the
NADAC unit, when the package unit is reconciled. Otherwise there is no reference, and the card
gives the reason for each. When both exist, the card shows Part D and the provenance panel also
shows Part B, with the coverage setting in its reason (`referencePrice()` in
`src/core/rules.js`). This supersedes decision 7.

**Consequences.** In the 2026-10-14 build, 18,590 rows have a Part D reference, 719 a Part B
one and 10,722 none. 571 rows show Part B beside Part D, and 73 use Part B because CMS flags
their Part D figure. Every Part D spread is `estimated`, for decision 7's reasons, so most
spreads on cards are estimated: a figure from the same setting is worth more than a stronger
label on a figure from a different one.

## 19. A Part B spread is derived only for a single-labeler code

*Amended by [decision 62](#62-one-name-per-medicare-figure-and-every-part-b-comparison-estimated-fx-06): every Part B comparison is `estimated`, single labeler or not, because ASP is net of discounts that NADAC leaves out.*

*Counts updated in [decision 32](#32-counts-after-the-2026-10-17-rebuild); the rule stands.*
*Amended by [decision 34](#34-spreads-near-a-threshold-labeler-spellings-the-part-d-name-outlier-caveat): labelers are counted as companies, however the crosswalk spells them.*

**Context.** Part B sets one payment limit per HCPCS code, worked out from the average sales
price of every product billed under it. When several labelers sell under one code, the limit
is an average across their products, not the joined NDC's own price.

**Decision.** A Part B spread is `derived` only when its code has a single labeler on the
crosswalk. `part_b_codes[code].labelers` lists the distinct names in the crosswalk's own
LABELER NAME column over all of the code's lines. Otherwise the spread is `estimated`, and its
reason says how many labelers share the code. Names are compared as CMS spells them; variants
that differ only in capitals or punctuation are not merged.

**Consequences.** 36 of the 138 joined codes have a single labeler, and 75 rows point at them.
Of the 719 Part B spreads on cards, 32 are derived and 687 estimated; of the 571 Part B figures
shown beside a Part D reference, 23 are derived and 548 estimated. Two codes, J0717 and Q5099,
would have a single labeler if their spelling variants were merged; their spreads stay
estimated, the cautious side.

## 20. Very large and very small estimated spreads carry a caveat, and are shown

*Amended by
[decision 25](#25-an-extreme-estimated-spread-leads-with-a-warning-not-a-sentence): such a
spread no longer leads with its sentence; the headline says the two figures may not measure the
same thing. Counts updated in [decision 32](#32-counts-after-the-2026-10-17-rebuild).*

*Amended by decisions [63](#63-a-placeholder-quantity-shows-no-multiple-no-estimate-and-no-paid-difference-fx-01), [65](#65-nadac-that-moved-threefold-this-year-is-not-compared-fx-04) and [66](#66-a-part-d-average-that-does-not-fit-the-names-products-is-not-compared-fx-05): there is no multiple on a placeholder quantity, a name-wide Part D average or a NADAC that moved threefold; otherwise an extreme gap keeps its multiple, with its warning.*

**Context.** Some estimated spreads are far from 1×. In the 2026-10-14 build the highest is
ALYQ 20 MG TABLET at 119× and the lowest METFORMIN HCL 750 MG TABLET at under 0.01×. A gap that
large often means the two figures do not describe the same thing: a Part D name that averages
strengths costing far more or far less, a different dosage unit, or a price that has moved
since the data year. It can also be a real gap, so hiding it would be wrong too.

**Decision.** An `estimated` spread at or above 20× or at or below 0.2× (`EXTREME_HIGH` and
`EXTREME_LOW` in `src/core/rules.js`) carries a caveat in its reason, worded for its direction,
that the two figures may not describe the same unit or product. The number is always shown with
the caveat; it is never hidden or capped. A `derived` spread (one product, one quarter, an exact
unit conversion) does not carry it.

**Consequences.** 428 rows in 125 products carry the caveat in the 2026-10-14 build.
`docs/DATA-QUALITY.md` lists the ten products with the highest spreads and the ten with the
lowest, for review.

## 21. effective_date for period data is the start of the period; dates are UTC

*Amended by [decision 27](#27-calculated-figures-show-the-date-or-period-of-each-input) (a
calculated figure shows each input's own date) and
[decision 29](#29-today-for-ages-on-the-page-is-the-utc-date) (the page's today is the UTC
date, so a time zone never makes an age negative).*

**Context.** Decision 9 put the effective date of period data at the end of the period. The
October 2026 Part B quarter was then "effective 2026-12-31", later than the day it was
downloaded, so a limit in force now read as if it applied from the end of the year. Dates also
need one clock: the build reads none, and the page counts ages against the viewer's own today.

**Decision.** For period data, `effective_date` is the first day of the period, `period` is
always set, and the period is always shown next to the date (`deriveRecord()` writes "for
2024-01-01 to 2024-12-31"). Every date is a UTC calendar date; `retrieved_date` is the UTC date
of the download. An age that comes out negative, because a viewer's clock or time zone is
behind UTC, is shown as 0 days and is never stale (`freshness()`). This supersedes decision 9.

**Consequences.** Part D data year 2024 is effective 2024-01-01, period 2024-01-01/2024-12-31;
the October 2026 Part B files are effective 2026-10-01, period 2026-10-01/2026-12-31. The
effective date alone would suggest a Part D price in force since 2024-01-01, which is why the
period is always shown. Freshness is measured as decision 9 described: from the NADAC and FDA
file date, the start of a Part B quarter and the end of the Part D data year. A
`retrieved_date` can be a day later than the local date of the download.

## 22. Part D precision rules from the 2026-10-17 audit; two sources not used

*Amended by [decision 24](#24-multi-route-part-d-names-a-row-joins-only-on-the-route-its-rows-share)
and [decision 30](#30-part-d-join-refinements-product-code-matching-trade-name-release-forms-generic-presentations)
(more join rules) and [decision 32](#32-counts-after-the-2026-10-17-rebuild) (new counts, and
what the 27,086 below counts).*

**Context.** A review of the Part D join on 2026-10-17 found wrong matches: buprenorphine
sublingual tablets given the patch figure ($61.65 per unit, 222× NADAC), methylphenidate
tablets given the patch figure, OTC bacitracin ointment given `Bacitracin*` (438×), OTC
ibuprofen, naproxen, adapalene and phenazopyridine given the prescription product, insulin pens
given the vial (Tresiba FlexTouch U-200 got the U-100 vial's $32.17 per mL instead of $63.98),
an omeprazole and sodium bicarbonate packet given plain omeprazole, and timolol hemihydrate
given timolol maleate. Two more sources were evaluated to raise the identity match.

**Decision.** The Part D name join (`PartD.match` in `tools/build_drugs.py`) gained these
rules. Each leaves the row without a Part D figure when it cannot be sure.

- **OTC.** A row FDA lists under an OTC monograph gets no Part D figure, and an OTC row never
  takes a Part D row named by the generic name. Part D excludes OTC drugs, so those Part D rows
  are the prescription product.
- **Salt families.** Where Part D carries one substance under names that differ only by salt
  (Buprenorphine is the patches, Buprenorphine HCl* the sublingual tablets), the NADAC
  description or FDA's nonproprietary name must state the salt and it must fit exactly one,
  unless every other salt form is one FDA lists only for other routes.
- **Presentations.** Where Part D lists presentations under their own names (Novolog and
  Novolog Flexpen), the Part D name with the most words found in the NADAC description wins. If
  a longer name shares a presentation word with the description but does not fit, there is no
  match.
- **Ingredient counts.** A combination product's NADAC name must name as many ingredients as
  the Part D generic name.
- **Hydrates.** A hydrate that is the only qualifier counts as the salt, so timolol hemihydrate
  is not timolol maleate.

Considered and not used, both for the identity join:

- FDA's `ndc_excluded.zip` would raise the exact NDC match from 27,086 to 27,969 NDCs (90.2%
  to 93.1%), but its product records carry only the proprietary name, labeler and marketing
  category, with no nonproprietary name, dosage form, route or strength, and 62 of the added
  packages have no product record at all.
- The openFDA NDC bulk file attaches RxCUIs per SPL document, not per product, so products of
  different strengths in one SPL share one list (terazosin 2 mg and 5 mg both list the same two
  RxCUIs), and 57,816 of its 138,319 products have none.

**Consequences.** In the 2026-10-14 build, `counts.part_d_unmatched` gives these rules as the
reason for 1,303 rows (OTC monograph), 155 (a Part D row named by the generic name), 248 (an
unsettled salt) and 1 (an unsettled presentation). After the change, 24
matched rows were checked by hand against the raw Part D CSV and the FDA product rows, and all
were correct. Identity stays the FDA NDC Directory alone (decision 14). The measurements are in
[DATA_SOURCES.md](DATA_SOURCES.md).

## 23. Starting quantity: 30 per EA, one package per ML or GM when FDA agrees, else 1

*Amended by [decision 48](#48-starting-quantity-by-dosage-form-preview-images-stay-png): only an oral tablet or capsule (or lozenge or troche) priced per EA starts at 30; every other product priced per EA starts at 1, with 1 / 2 / 3 buttons.*

*Amended by [decision 49](#49-starting-quantity-case-packs-tablets-and-films-under-the-tongue-fda-listing-outliers): an NDC whose FDA package is a shipping case, or a carton of at least 10 identical bottles, tubes, vials, jars or ampules, counts one inner unit instead of the whole package.*

*Amended by [decision 63](#63-a-placeholder-quantity-shows-no-multiple-no-estimate-and-no-paid-difference-fx-01) and [decision 64](#64-a-product-starts-at-fdas-package-count-when-it-is-under-30-fx-02): a start of 1 for lack of a package size is a placeholder that shows no multiple, estimate or paid difference; a product whose FDA-listed packages all hold one count under 30 starts at that count.*

*Amended by [decision 94](#94-owner-call-medicaids-average-fill-n4): a start of 1 that is a placeholder gives way to Medicaid's average fill for the product where one is known.*

**Context.** A pack total needs a quantity before the reader types one. NADAC prices a drug per
EA (a tablet, capsule or other single unit), per ML or per GM. For a liquid, a cream or a pen,
1 mL or 1 g is rarely what anyone is given, and a guessed amount would be a number without a
source.

**Decision.** `defaultQuantity()` in `src/core/rules.js`: 30 for a product priced per EA
(`DEFAULT_EA_QUANTITY`), a common one-month supply of a once-a-day medicine. For a product
priced per ML or GM, the amount in one package, read from the FDA package description ("5
SYRINGE in 1 CARTON / 3 mL in 1 SYRINGE" is 15 mL), when every NDC of the product with an FDA
identity gives the same amount and it is a usable quantity; otherwise 1. A product whose NDCs
are priced in different units starts at 1. The result carries a reason saying which case
applied, and the reader can change the quantity.

**Consequences.** Of the 5,936 products in the 2026-10-14 build, 4,221 start at 30. Of those
priced per ML or GM, 1,195 start at one package (963 per ML, 232 per GM) and 508 start at 1
because their FDA package descriptions disagree, cannot be read or are missing (293 per ML, 215
per GM). 12 products start at 1 because their NDCs are priced in different units. The starting
quantity is not a prescription, and its pack total keeps the NADAC price's state (decision 17).

## 24. Multi-route Part D names: a row joins only on the route its rows share

*Amended by [decision 36](#36-the-owner-keeps-multi-route-part-d-averages-on-majority-route-rows): majority-route rows keep the `*` average, disclosed. Amended by [decision 37](#37-a-row-missing-from-the-fda-directory-may-take-its-route-from-its-product-record): a row with no exact package match may take its route from its FDA product record.*

*Amended by [decision 68](#68-part-d-join-changes-and-a-reason-on-every-row-without-a-medicare-figure-fx-11): the Part D join changes and each row's own reason. A `*` average joined under this rule is also tested by [decision 66](#66-a-part-d-average-that-does-not-fit-the-names-products-is-not-compared-fx-05).*

**Context.** CMS marks a Part D name with `*` when its figure combines routes of
administration: `Olanzapine*` covers tablets and injection vials under one average per dosage
unit. The first build joined rows to those names by name alone. 2,350 rows pointed at 80 `*`
names, 254 of them with no FDA identity, and 16 of the 80 names had rows of more than one route.
OLANZAPINE 10 MG VIAL (an intramuscular vial, NADAC $20.923) took the name's one figure,
$0.6961710607 per unit, a spread of 0.033×. Pantoprazole IV vials, a diazepam rectal gel and a
zolmitriptan nasal spray likewise took the one figure of a `*` name they shared with other
routes.

**Decision.** The contract rule ([ARCHITECTURE.md](ARCHITECTURE.md)): a row joins a `*` name only
when it has an FDA identity whose route is shared by every row joined to that name. A row whose
route is unknown, or in the minority, does not join it, and `counts.part_d_unmatched` says why.
`star_route_split()` in `tools/build_drugs.py` applies it:

- Routes are compared by component. FDA's route `INTRAMUSCULAR; INTRAVENOUS` shares
  `INTRAMUSCULAR` with `INTRAMUSCULAR; INTRAVENOUS; SUBCUTANEOUS`. Each component is counted over
  the rows whose route includes it, and the component covering the most rows keeps them, so every
  kept row shares that route. Components that cover exactly the same rows are one choice, not a
  tie.
- Routes are FDA's own words, not merged: `PARENTERAL` is not `INTRAMUSCULAR` or `INTRAVENOUS`,
  and `INTRAOCULAR` is not `OPHTHALMIC`.
- Reasons: `multi_route_no_identity` (no FDA identity, or an identity with no route),
  `multi_route_minority` (the row's route is not the kept one) and `multi_route_tie` (two
  components cover the same number of rows but different rows, so no route wins and every row is
  left out).
- "Has an FDA identity" means the exact package match (decision 14). The product-code records of
  [decision 30](#30-part-d-join-refinements-product-code-matching-trade-name-release-forms-generic-presentations)
  are not used to give a row a route.
- The unit rule (`mixed_units`) still counts every NDC the name join matched, before the route
  split, so dropping the other-route rows cannot unlock a name whose CMS average mixes units.

**Consequences.** In the rebuild, 342 of the 2,350 rows lost their `*` figure: 254 with no FDA
identity and 88 on another route or in a tie. Four names have no rows left (Hydromorphone HCl*,
Ondansetron HCl*, Sumatriptan Succinate*, Zomig*). 2,008 rows now point at 76 `*` names, every
one with an FDA identity and one shared route; `tests/data.test.js` checks that. The new reasons
cover 857 rows (`multi_route_minority` 446, `multi_route_no_identity` 371, `multi_route_tie` 40);
because the route split runs before the unit rule, `mixed_units` fell from 3,190 to 2,681 in the
same rebuild. The rule costs recall: 222 NDCs with no FDA identity in names whose other rows all
share one route (propranolol, chlorpromazine and levothyroxine tablets), and 8 budesonide
respules that FDA lists as ORAL, lose Part D. Inheriting a route from the product code would keep
them, but it is a contract change and is open. Also open: a row on the majority route still takes
a CMS average that includes the other routes' spending. `Diazepam*` is mostly rectal gel by
spend, and diazepam tablets show 44.3× with the large-gap caveat. Refusing every `*` name whose
products span several routes would refuse nearly all of them, because that is what `*` means, so
this waits for an owner decision.

## 25. An extreme estimated spread leads with a warning, not a sentence

*Amended by
[decision 34](#34-spreads-near-a-threshold-labeler-spellings-the-part-d-name-outlier-caveat): a spread just
inside a threshold is no longer shown as the threshold's value (0.2046 is "0.205×").*

*Amended by decisions [63](#63-a-placeholder-quantity-shows-no-multiple-no-estimate-and-no-paid-difference-fx-01), [65](#65-nadac-that-moved-threefold-this-year-is-not-compared-fx-04) and [66](#66-a-part-d-average-that-does-not-fit-the-names-products-is-not-compared-fx-05): the headline and its multiple are not shown on a placeholder quantity; a name-wide or time-gap card shows "Not compared" instead. The extreme form is still decided first, so an extreme gap on a time-gap product keeps its headline.*

**Context.** Decision 20 kept every extreme spread on the card with a caveat below it, but the
card still led with the spread's plain sentence, such as "Medicare paid 99% less than pharmacies
pay." The loudest line on the card then stated as fact a comparison that the caveat beneath it
says may not hold.

**Decision.** For an `estimated` spread at or above 20× or at or below 0.2× (`EXTREME_HIGH`,
`EXTREME_LOW`), the card's headline is "These two figures may not measure the same thing". The
multiple is shown beside it, and the caveat, worded for its direction, says why. The number is
still never hidden or capped, and a `derived` spread never takes this headline. The test uses
the ratio at full precision, as `spread()` in `src/core/rules.js` computes it, not the rounded
multiple on the card. KENALOG-40 200 MG/5 ML VIAL (NDC 00003-0293-20) has a ratio of 0.2046,
shown as 0.20×, and carries no warning.

**Consequences.** `EXTREME_HEADLINE` and `isExtremeSpread()` in `src/core/rules.js` hold the
wording and the test, so the card, methodology.html and `docs/DATA-QUALITY.md` agree on which
spreads take the headline; the generated pages give the current count. A spread just inside a
threshold can display the threshold's own value, as Kenalog does, and methodology.html says the
test is made before rounding.

## 26. Inline data is deflate-raw and base64; the browser floor

*Amended by
[decision 33](#33-the-page-checks-the-inline-datas-sha256-browser-checks-run-in-chromium-firefox-and-webkit):
the page now checks the sha256, and the browser checks run in Firefox and WebKit too.*
*Amended by
[decision 53](#53-the-address-the-live-regions-and-the-time-before-the-data-arrives):
the script no longer fails to parse below Safari 16.4, and the message links the plain pages.*
*Amended by [decision 78](#78-owner-call-a-load-budget-for-the-page): the encoder writes blocks
with their own Huffman codes (`deflateRaw`), the packed JSON is `openbill.pack/3` with one chunk of
items a line, and the page reads the block as it arrives where it can. The inflated text still
unpacks to exactly `data/drugs.json`, and nothing is used before its length and sha256 check out.*
*Amended by [decision 95](#95-owner-call-price-over-time-the-same-year-check-and-the-since-january-line-n5): the page's data does not carry the rows'
`nadac_same_year` or weekly NADAC values, only each product's same-year and since-January results,
which rebuild the same records.*

**Context.** Decision 6 inlined the JSON text of `packDrugs(doc)` in the page. That text is 6.5
MB (6,502,204 bytes for the first build, 6,515,285 for the rebuilt data), which is a lot to put
on a phone for a page that must work offline from one file.

**Decision.** `build.js` compresses the packed JSON with its own deflate encoder
(`deflateRawFixed`, one fixed-Huffman block, written in the repository because zlib's output can
differ between builds and machines and the page must be byte-identical everywhere), base64-encodes
it, and inlines a descriptor:
`{ format: "openbill.inline/1", encoding: "deflate-raw+base64", content, json_bytes, sha256, data }`.
The page inflates it with the browser's built-in `DecompressionStream("deflate-raw")`. That sets
the browser floor: Chrome and Edge 103, Firefox 113, Safari 16.4. When a browser cannot unpack the
data, the page says so in plain words and shows no figures rather than wrong ones. Decision 6's
guarantee is unchanged: the inflated text unpacks to exactly `data/drugs.json`, and
`tests/build.test.js` checks it.

**Consequences.** openbill.html is about 1.6 MB (1,618,980 bytes as built from the first data).
Older browsers get a message instead of a card; there is no uncompressed fallback. The contract
says the page checks the descriptor's sha256; at the time of this entry `src/app/app.js` checks
the unpacked byte count against `json_bytes`, and the sha256 check is open. Also open: Chrome
and Edge 80 to 102 have `DecompressionStream` but not its deflate-raw format, so there the
message carries the browser's own error text rather than the page's plain sentence.

## 27. Calculated figures show the date or period of each input

**Context.** A calculated record takes the oldest `effective_date` and `retrieved_date` of its
inputs (ARCHITECTURE.md). Next to a spread of a 2024 Part D average over a NADAC price effective
2026-09-23, that oldest date alone says when the older input applied from. It does not say that
the other figure is from this autumn, which is exactly what a reader needs to judge the gap.

**Decision.** The record rules stay as they are, and a calculated record carries `period` only
when every input shares it. Next to any calculated figure the card shows each input's own date or
period, for example "NADAC eff. 2026-09-23 · Part D 2024-01-01 to 2024-12-31", never the oldest
date alone.

**Consequences.** The provenance line of a spread or a Part B conversion is longer, and it
states the gap in time between its inputs. This amends decision 21, which covered how one
record's period is shown.

## 28. An unreconciled crosswalk package size is a quantity with no unit

**Context.** The ASP NDC-HCPCS crosswalk's PKG SIZE column has no unit. OpenBill accepts it as
milliliters, grams or a count of items only when FDA's package description for the same NDC
gives the same total (decision 31 adds kits and a strength check). Where they do not agree, the
number is still a filed fact, but its unit is unknown, and decision 3's kinds (`usd`, `percent`,
`count`, `ratio`) had no place for a measured amount.

**Decision.** `package_size` is a record of kind `quantity`: a measured amount above 0. Its `per`
is the reconciled `package_unit` when there is one. When the package unit is not reconciled,
`per` is left out, because the crosswalk does not state the unit, and the page shows the number
with no unit. OpenBill never guesses ML or EA for it. `KINDS` in `src/core/provenance.js` is
`usd`, `percent`, `count`, `quantity`, `ratio`.

**Consequences.** In the rebuilt data, 1,338 of the 1,427 Part B rows have a reconciled package
size with its unit, and 89 have a quantity with no unit. Those 89 cannot be converted to a price
per NADAC unit, so they have no Part B spread.

## 29. Today, for ages on the page, is the UTC date

*Amended by [decision 81](#81-the-final-stage-2-review-a-negotiated-price-starts-at-the-readers-midnight): which negotiated price is in force is judged on the reader's own calendar date; ages stay on the UTC date.*

*Amended by [decision 55](#55-the-refresh-harness-page-dates-smaller-preview-images-and-ci-hardening): an age more than a day below zero is no longer put down to the clock; the note says the period has not started, or how far ahead of today it is.*

**Context.** Decision 21 says the page counts ages "against the viewer's own today" and that an
age can come out negative when "a viewer's clock or time zone is behind UTC". The page takes
today from `isoDate(new Date())` in `src/core/dates.js`, which reads the UTC calendar date. A
viewer in Los Angeles at 19:00 on 17 October and one in Kiritimati at 16:00 on 18 October both
see the same age, counted from 18 October.

**Decision.** Today, for every age on the page, is the UTC calendar date of the viewer's clock,
the same calendar as every date in the data. The time zone never changes an age. A negative age,
which can come only from a device clock set wrong, is still shown as 0 days and is never stale
(`freshness()`).

**Consequences.** Near midnight UTC an age can be a day more or less than the viewer's local
calendar suggests. ARCHITECTURE.md and methodology.html say "the UTC date".

## 30. Part D join refinements: product-code matching, trade-name release forms, generic presentations

*Amended by [decision 37](#37-a-row-missing-from-the-fda-directory-may-take-its-route-from-its-product-record): for a `*` name, the product-code record may now supply a route, following the identity rows' choice.*

**Context.** A review of the rebuilt join found two kinds of inconsistency. Packages of one
product disagreed: an NDC with no exact FDA package match got a Part D figure that its FDA-listed
sibling of the same description was refused, or the reverse (47 products, 54 rows; a zolpidem
sublingual tablet, 49884-0898-52, took the plain zolpidem figure at 0.0359×). And all 26
metformin extended-release gastric and osmotic rows (GASTR-TB, GASTRC-TB, OSM-TAB, OSMOTIC TB)
pointed at the plain `Metformin HCl ER|Metformin HCl` figure, although Part D lists the gastric
and osmotic tablets under names of their own.

**Decision.** Three rules in `tools/build_drugs.py`. Each leaves the row unmatched when it is not
sure.

- **Product-code records for matching only.** A row with no exact FDA package match is matched
  using the FDA product record of its 9-digit product code. It is used only when the code has one
  product record, and only when a sibling NDC of the same NADAC description and code is
  FDA-listed, or FDA's trade name begins the NADAC description, or the name and a strength are
  printed in it. `identity` stays null: it is not an identity, and it never supplies a route
  (decision 24). Counted in `counts.part_d_fda_by_product_code`.
- **Trade-name release forms.** A trade name whose NADAC description carries no release marker
  joins its one unmarked Part D trade-name row when the NADAC description and FDA's proprietary
  name are the same unmarked name and every Rx product FDA lists under that name is in the same
  release family (`_brand_release_ok`). This joins patches and long-acting products whose names
  carry no ER marker: Vivelle-Dot, Exelon, Butrans, Invega Trinza and Hafyera, Abilify Asimtufii,
  Phenytek and others.
- **Generic-name presentations.** A row matched to a Part D row named by the plain generic name
  moves to the row of the same generic name and release family whose extra words all appear in
  the NADAC description, for example `Metformin ER Gastric` and `Metformin ER Osmotic`. If a
  sibling shares a word without fitting, the row is left out (`ambiguous_presentation`). A row
  matched by a name that already names a presentation stays where it is, which keeps the insulin
  pen rules of decision 22.

**Consequences.** Product-code records were tried for 2,035 rows without an identity, and 1,239
of them join. No product now has an unlisted NDC with a Part D figure that a listed sibling is
refused; `tests/data.test.js` checks that. The trade-name rule joins 54 rows, with spreads from
0.59× to 2.39×. 12 gastric rows point at Metformin ER Gastric, which CMS flags as an outlier, so
those cards show no Part D reference; 18 point at Metformin ER Osmotic. Four spot checks, verified
against data.cms.gov and data.medicaid.gov on 2026-10-17, pin both names.

## 31. Part B package reconciliation: kits and the strength check

**Context.** Of the 1,427 Part B rows, 137 had no reconciled package unit. 32 were single kits
(Lupron Depot, Risperdal Consta, Sandostatin LAR, Vivitrol, glucagon emergency kits and others),
which NADAC prices per EA, meaning the whole kit, while FDA describes the kit's contents. 17 had
crosswalk billing-unit columns that disagreed with each other. And one NDC was reconciled wrongly:
Cimzia 50474-0710-79, NADAC $6,094.025 per EA for a kit, was reconciled as one syringe of the
two in its carton, about $628 per "EA".

**Decision.** Two rules in `PartB.block` in `tools/build_drugs.py`.

- **Kits.** For an NDC NADAC prices per EA: when FDA's package chain has a KIT level, the EA
  count is the number of kits. When NADAC's own description says KIT or KT and the NDC has an FDA
  identity with no KIT level, the whole NDC is one EA. PKG SIZE × PKG QTY must equal that count,
  or the package unit stays unreconciled, with the reason.
- **Strength check.** Where the crosswalk's billing-unit columns disagree but FDA's amount equals
  PKG SIZE × PKG QTY, BILLUNITSPKG is used only if FDA's single-ingredient strength × that amount
  ÷ the HCPCS dosage equals it exactly. The `bill_units_per_package` reason spells out the sum.

**Consequences.** `counts.part_b_unit_reconciled_by` gives how each reconciled row was settled:
1,289 by FDA's amount, 32 as kits, 17 by the strength check. 1,338 of 1,427 rows are reconciled,
up from 1,290. Lupron Depot 3.75 now shows Part B $1,799.05 against NADAC $1,822.08. Cimzia's
crosswalk count (2) does not equal one kit, so its package unit is null and it has no Part B
spread. Still open: a per-kit Part B figure for Cimzia needs a rule and schema change, and three
fluticasone-salmeterol rows mix a per-inhaler and a per-blister EA, which no source field tells
apart.

## 32. Counts after the 2026-10-17 rebuild

**Context.** Decisions 18 to 20 and 22 quote counts from the first build of the 2026-10-14
NADAC week. Decisions 24, 30 and 31 changed the joins, and `data/drugs.json` was rebuilt from the
same cached files.

**Decision.** The rules of those entries stand. Their counts are, in the rebuilt data and with
`src/core/rules.js` as it stood at the rebuild (methodology.html and `docs/DATA-QUALITY.md`,
generated from the data with the current rules, carry the figures to rely on):

- Decision 18: 18,390 rows have a Part D reference, 767 a Part B one and 10,874 none. 571 rows
  show Part B beside Part D, and 73 use Part B because CMS flags their Part D figure.
- Decision 19: still 36 single-labeler codes of 138, with 75 rows pointing at them. Of the 767
  Part B spreads on cards, 33 are derived and 734 estimated; of the 571 Part B figures shown
  beside a Part D reference, 32 are derived and 539 estimated.
- Decision 20: 382 rows in 113 products carry the large-gap caveat (was 428 in 125).
- Decision 22: `counts.part_d_unmatched` gives 1,320 rows for an OTC monograph, 152 for a Part D
  row named by the generic name, 175 for an unsettled salt and 1 for an unsettled presentation.
  Its "27,086" is the number of NADAC NDCs found in FDA's `package.txt`; 27,083 of them have a
  product record, and that is the identity count used everywhere else.
- Overall: 19,131 rows (was 19,321) point at 1,458 Part D names (was 1,461). `data/drugs.json` is
  35,129,162 bytes and holds 38,503 records, all `filed`.

**Consequences.** `docs/DATA-QUALITY.md` and methodology.html are generated from the data, so
they carry these numbers once rebuilt; the counts in this log are a record of each change.

## 33. The page checks the inline data's sha256; browser checks run in Chromium, Firefox and WebKit

*Amended by
[decision 34](#34-spreads-near-a-threshold-labeler-spellings-the-part-d-name-outlier-caveat): the Chrome and
Edge 80 to 102 case now gets the page's own sentence, and the Firefox project has run.*

**Context.** Decision 26 left two things open: the page checked only the unpacked byte count,
not the sha256 the contract says it checks, and Chrome and Edge 80 to 102 fail on the
deflate-raw format with the browser's own error text. The docs also state a browser floor for
Firefox and Safari, while the browser checks ran only in Chromium.

**Decision.** `inflate()` in `src/app/app.js` checks the unpacked bytes against `json_bytes`
and their SHA-256 against the descriptor's `sha256`, using `crypto.subtle` where the browser
offers it and `sha256Hex()` from `src/core/sha256.js` where it does not (plain `http://` is
not a secure context). On a mismatch the page shows no figures and says the data may have been
changed or damaged; `tests/browser/openbill.spec.js` checks both a wrong checksum and a changed
price. `playwright.config.js` runs the browser checks in Chromium (360px and desktop, light and
dark), Firefox (desktop, light; Playwright's Firefox has no phone emulation) and WebKit, Safari's
engine (360px light, desktop dark). CI and the devcontainer install all three. Playwright ships
current builds of each engine, so the oldest versions of the floor (Firefox 113, Safari 16.4,
when each added deflate-raw to `DecompressionStream`) are still not a tested result, and README.md
and CONTRIBUTING.md say so. `tests/docs-links.test.js` checks that README.md and CONTRIBUTING.md
name the engines the config runs and that CI installs them.

**Consequences.** A damaged or edited copy of `openbill.html` shows no figures rather than wrong
ones. On 2026-10-18 the two WebKit projects passed 64 of 64 checks in Playwright 1.63's WebKit
on Windows.
Playwright's Firefox could not be started on that machine, so the Firefox project stays
unchecked until it runs elsewhere, such as in CI. Still open from decision 26: Chrome and Edge 80 to 102 show the browser's error text for
the unsupported format rather than the page's own sentence.

## 34. Spreads near a threshold, labeler spellings, the Part D name-outlier caveat

*Amended by [decision 66](#66-a-part-d-average-that-does-not-fit-the-names-products-is-not-compared-fx-05): the one-sided name-outlier caveat is replaced by three name-wide tests that withhold the multiple; the methodology section it linked is now `#name-wide-average`.*

**Context.** After decision 33 the page changed in four ways this log did not record, and three
statements here and in methodology.html went out of date: that a spread just inside a threshold
shows the threshold's value (decision 25), that the crosswalk's labeler spellings are not merged
(methodology.html), and that Chrome and Edge 80 to 102 still show the browser's error text and the
Firefox project has not run (decision 33).

**Decision.**

- *Display precision near a threshold.* `formatSpreadMultiple()` in `src/core/rules.js` (with
  `formatMultipleWithin()` in `src/core/money.js`) adds digits only when a ratio strictly inside
  (0.2, 20) would otherwise show as 0.2× or 20× or beyond: KENALOG-40 200 MG/5 ML VIAL's 0.2046 is
  shown as 0.205×, 19.97 as 19.97×. Every other multiple is unchanged, and the extreme test still
  uses the unrounded ratio. In this build it changes one spread.
- *Labeler spellings.* `distinctLabelers()` counts a code's crosswalk labelers as companies: it
  folds case, punctuation and whitespace and drops a trailing corporate suffix (Inc, LLC, LLP, LP,
  Ltd, Limited, Corp, Corporation, Co, Company, PLC), and keeps words such as USA. The spread's
  reason quotes every spelling. Six of the 138 codes change count (J0717, J2543, J7512, J9260,
  Q0162, Q5099), so 38 codes have a single company where 36 have a single name; no spread changes
  state, because J0717 has no Part B spread and Q5099's Notes keep it estimated. `counts` in
  `data/drugs.json` still counts names; methodology.html counts companies, as the page does.
- *The Part D name-outlier caveat.* `nameOutlier()` (rule `part-d-name-outlier`): when the lower
  median of a product's NADAC prices is at least `NAME_OUTLIER_FACTOR` (20) times the lower median
  of the other products' medians under the same Part D name and unit, the spread's first caveat
  names both prices. Only the high side is tested, and no join is refused. It applies to 34
  products, 32 of them also extreme.
- *Browsers.* `inflate()` catches the TypeError that Chrome and Edge 80 to 102 throw for
  `new DecompressionStream('deflate-raw')` and shows the same sentence as a browser with no
  `DecompressionStream`; a browser spec covers it. On 2026-10-18 all seven Playwright projects,
  Firefox included, passed 245 of 245 checks twice in a row on Windows. Playwright's Firefox could
  not start from its default install folder under that machine's sandbox, so those runs used a
  copy of the same browser builds through `PLAYWRIGHT_BROWSERS_PATH`; nothing in the repository
  depends on it.

**Consequences.** methodology.html and ARCHITECTURE.md describe the four changes. Decision 25's
example now reads 0.205× on the card, and decision 33's two open items are closed. The oldest
browser versions of the floor are still not a tested result.

## 35. data/drugs.json is stored in Git LFS

**Context.** `data/drugs.json` is about 35 MB and every weekly NADAC refresh rewrites it, so
each refresh would add another full copy to the git history and every clone would carry all
of them. The first commit (2026-10-17) stored it as an ordinary file.

**Decision.** From 2026-10-18, `.gitattributes` routes `data/drugs.json` through Git LFS. The
history is not rewritten, so the one ordinary copy in the first commit stays there; every later
version is one LFS object. `openbill.html`, which carries the data compressed inside it, stays
an ordinary file, so opening the page needs nothing. Building or testing needs the real file:
`build.js` stops with a plain message when it finds an LFS pointer, and `tests/lfs.test.js` fails
first with the same instructions. CI fetches the LFS objects and caches them by object id, so a
run downloads the file only when it has changed. The devcontainer installs Git LFS.

**Consequences.** Contributors need Git LFS (README, CONTRIBUTING). LFS use counts against the
repository owner's account: GitHub's free plan includes 10 GiB of storage and 10 GiB of bandwidth
a month ([GitHub Docs](https://docs.github.com/en/billing/concepts/product-billing/git-lfs)). At
one ~35 MB object a week that is about 1.8 GB a year of storage, so storage needs watching after
a few years; bandwidth is spent by clones and CI cache misses. A clone without Git LFS still gets
a working `openbill.html`, but not the data behind it.

## 36. The owner keeps multi-route Part D averages on majority-route rows

*Amended by [decision 66](#66-a-part-d-average-that-does-not-fit-the-names-products-is-not-compared-fx-05): this decision still binds. Majority-route rows keep the `*` average; the name-wide tests can withhold its multiple, and the figure is still shown.*

**Context.** [Decision 24](#24-multi-route-part-d-names-a-row-joins-only-on-the-route-its-rows-share)
left one question open: a row on the majority route of a `*` name still takes CMS's average,
which includes the other routes' spending (diazepam tablets show 44.3× against `Diazepam*`, which
is mostly rectal gel by spend). Refusing every such name would refuse nearly all of them.

**Decision.** On 2026-10-18 the owner decided to keep these figures. A majority-route row keeps
its `*` figure; the spread stays `estimated`; the Part D record's reason says the average spans
several routes; and the large-gap caveat and headline apply as usual.

**Consequences.** No code change. The disclosure on the card and in the provenance panel is the
safeguard, so it must not be shortened.

## 37. A row missing from the FDA directory may take its route from its product record

**Context.** Under [decision 24](#24-multi-route-part-d-names-a-row-joins-only-on-the-route-its-rows-share)
a row joins a `*` Part D name only when its FDA identity names a route. 371 rows were left out as
`multi_route_no_identity`. 263 of them have a product-code record that `product_code_fda()`
already accepts for the join's other checks
([decision 30](#30-part-d-join-refinements-product-code-matching-trade-name-release-forms-generic-presentations)):
FDA lists the product (labeler + product code) but not that NDC as a package of its own.

**Decision.** On 2026-10-18 the owner decided that such a row may take its route from that same
product-code record, with the same guards, and never from a looser lookup.

- *Follow, never vote.* Rows with an FDA identity choose the name's route exactly as before. A
  row whose route comes from the product record is kept only if its route includes every part
  of the chosen route, and is left out on a tie. Only when no row of a name has an identity
  route would product-record rows choose among themselves (no such name exists today). Letting
  them vote flipped three names (Estradiol\*, Pilocarpine HCl\*, Ivermectin\*), because one
  product's inner unit-dose NDCs counted again beside its listed NDC.
- *On the row.* A row whose Part D join depends on it carries `part_d.route_from: "fda_product"`,
  `part_d.route` (FDA's route), `part_d.product_ndc` (FDA's product NDC as FDA writes it, e.g.
  `50268-662`) and `part_d.inner_of` (the FDA-listed packages of the same product whose
  description prints this NDC as an inner unit; display only, never used to match).
- *On the page.* The provenance panel says FDA's directory does not list the NDC as a package of
  its own, names the package it is listed inside when there is one, and gives the route and the
  product NDC it was taken from.

**Consequences.** In the 2026-10-18 rebuild 146 rows gain a Part D join and none lose one; no
existing join changes key or basis, and every row with an FDA identity keeps its committed
outcome. Of the 263 rows with a product-record route, 117 still don't join (`mixed_units` 58,
`multi_route_minority` 55, `multi_route_tie` 4); 108 rows still have no route at all. 139 of the
146 are unit-dose inner packages FDA prints inside a listed package of the same product. No
product gains a Medicare figure on its card: 145 of the 146 rows belong to products whose listed
NDCs already had it, so the gain is per NDC (fewer "NDCs without this Medicare figure"). An
independent check of all 146 against FDA's `product.txt` and `package.txt` and the Part D file
found no false match.

## 38. The website is GitHub Pages, deployed by a workflow

*Amended by [decision 41](#41-static-drug-pages-built-on-deploy-and-not-committed): the workflow now also builds the drug, class and index pages, the preview images and the sitemap into the deployed site.*

**Context.** OpenBill was a file to download and open. The owner's other projects are websites
on GitHub Pages, deployed by a GitHub Actions workflow, and people expect to open a link.

**Decision.** On 2026-10-18 the owner decided to publish OpenBill the same way, at
`destinjones.github.io/openbill`. `.github/workflows/pages.yml` runs on every push to
`main` and deploys only the three files the pages load: `openbill.html` (also served as
`index.html`), `methodology.html`, and `data/drugs.json`. The workflow fetches the real data file
from Git LFS ([decision 35](#35-datadrugsjson-is-stored-in-git-lfs)), sharing CI's cache, and
refuses to publish an LFS pointer. It also runs `node build.js --check` and `node --test` before
deploying, so the site is always the committed, tested build.

**Consequences.** Opening the site needs nothing; the page behaves the same over https as from
`file://`, with the same CSP and no third-party requests. Reading `data/drugs.json` from the site
uses Pages bandwidth, not LFS bandwidth; a deploy uses LFS bandwidth only when the data changed.
Pages' source must stay set to "GitHub Actions".

## 39. No cash prices; a cost-plus estimate from NADAC instead

*Amended by [decision 47](#47-corrections-from-the-phase-2-review): the KFF Health News article reports a lower ($3, 2023) labor fee, so it is cited for the method only; the $5.00 fee rests on the company's site on 2026-10-18.*

*Superseded by [decision 61](#61-nadac-plus-the-median-state-medicaid-dispensing-fee-in-place-of-decision-39s-estimate): the card no longer shows this estimate. It shows NADAC plus the median state Medicaid dispensing fee instead, and this entry's constants, caveats and methodology section are gone.*

**Context.** The brief's card mock pairs what pharmacies pay with a "cash list price", and
phase 1 had no source for one ([decision 15](#15-the-briefs-mock-card-numbers-were-illustrative)).
No free source of retail cash prices can be reused. These terms were read on 2026-10-18.
GoodRx's API terms forbid storing its data, and pharmacy websites' terms forbid scraping them.
Cost Plus Drugs' Terms of Service say users will not "copy, modify or harvest data, Content, or
materials from the Online Services". They grant only a "personal, noncommercial" licence.

**Decision.** On 2026-10-18 the owner decided that OpenBill shows no one's cash price. It shows
a **cost-plus estimate**: what a pharmacy would charge if it priced the way Cost Plus Drugs
publicly describes (its cost, plus a 15% markup, plus a pharmacy fee) and paid what NADAC says
pharmacies pay.

```
cost-plus estimate = qty × NADAC per unit, rounded half-up to the cent
                   + 15% of that, rounded half-up to the cent
                   + $5.00 per fill                     (shipping not included)
```

- The parameters live in `COST_PLUS` in `src/core/rules.js`: `markup_pct: 15` and
  `fee_usd: 5`. Each one cites where it comes from: KFF Health News's coverage of the company
  for the method, and the company's own website, which showed a $5.00 pharmacy labor fee on
  2026-10-18. Those two parameters are all OpenBill takes from Cost Plus Drugs. No Cost Plus
  price, and no "retail price at other pharmacies" figure from its site, is copied, stored or
  shown anywhere; a unit test checks that `COST_PLUS` holds no dollar figure but the fee.
- `costPlusEstimate()` works in integer cents, so a reader can check each step on the card.
  The record is `estimated`: `source_name` "OpenBill calculation", `source_url`
  `methodology.html#cost-plus`, NADAC's file and dates. Its reason gives the formula with the
  numbers and says it is a model, not a price any pharmacy quoted. It also says that Cost Plus
  Drugs' own costs differ from NADAC and that shipping is not included.
- The card labels it "Cost-plus estimate", never "typical cash price".
- **No spread against it.** A multiple of our own formula over NADAC would be circular: it is
  NADAC × 1.15 plus a fee, so it only measures the fee. For cheap generics the fee dominates:
  for 30 metformin 500 mg tablets the estimate is $5.51 against $0.44 at NADAC, and for 30
  lisinopril 10 mg tablets $5.62 against $0.54. The headline multiple stays Medicare ÷ NADAC.

**Consequences.** Every product with a pack total gets an estimate: 5,924 of 5,936 in the
2026-10-14 build. The other 12 show "We don't know yet" for the same reason as their pack total
(their NDCs are priced per different units). The estimate is a reasonable expectation for a
cash buyer to compare with, and the card does not present it as more than that. If Cost Plus
Drugs changes its fee or markup, `COST_PLUS` and its cited date must change together, and the
methodology page follows from it.

## 40. What you were charged: the reader's own number, never stored or sent

*Amended by [decision 47](#47-corrections-from-the-phase-2-review): the amount rides in the address, so the browser's history keeps it; the card now says so, and over-long input is refused before any arithmetic.*

*Amended by [decision 63](#63-a-placeholder-quantity-shows-no-multiple-no-estimate-and-no-paid-difference-fx-01) and [decision 61](#61-nadac-plus-the-median-state-medicaid-dispensing-fee-in-place-of-decision-39s-estimate): the amount is compared with the average invoice price as a dollar difference for the same quantity, never as a multiple and never with the fee estimate, and it is held on a placeholder quantity.*

**Context.** A reader's real question is often "was I overcharged?". The card can answer that
only with a number the reader supplies.

**Decision.** The card has an optional "What were you charged?" input for the pack it shows.
`paidComparison()` in `src/core/rules.js` turns it into a multiple of what pharmacies pay for
that pack (NADAC) and of the cost-plus estimate. The card labels both "your number", for
example "You paid 3.6× what pharmacies pay for this pack, and 1.4× the cost-plus estimate." for
$12.00 on the showcase card.

- Input is checked by `parsePaid()`: more than $0, at most $100,000.00 (`PAID_MAX_USD`), at
  most two decimals; "$", ".50" and "1,234.50" are accepted. Anything else gets a sentence
  saying why, which never repeats what was typed, and no multiple.
- The amount is never stored, logged or sent anywhere. The only place it may live is the URL
  hash (`&paid=12.00`). Browsers do not send the hash to the server, and it is there so that a reader
  can share their own card if they choose.
- A range of NDC prices gives a range of multiples ("between A and B …, depending on the NDC").

**Consequences.** OpenBill never sees what anyone paid, so it cannot publish or aggregate
reader prices. A link a reader shares does carry their amount, and the methodology page says
so. Insurance, coupons and deductibles change what people pay, so the page presents the
multiple as a question to ask the pharmacy, not proof of a mistake. Static drug pages have no
script, so the input lives only on the app card.

## 41. Static drug pages, built on deploy and not committed

*Amended by [decision 46](#46-product-names-that-share-a-slug-each-get-a-suffix-from-their-own-name): product names that share a slug each get a suffix from their own name, so the build no longer stops on them.*

*See [decision 48](#48-starting-quantity-by-dosage-form-preview-images-stay-png): JPEG preview images were tried, measured larger and reverted, so the preview images stay PNG files, `og/<slug>.png` and `og/site.png`.*

**Context.** The app is one page whose data is unpacked in the browser. Search engines and link
previews see none of its numbers, and a person searching "aripiprazole price" never reaches it.

**Decision.** On 2026-10-18 the owner decided that `tools/site.mjs`, run by
`.github/workflows/pages.yml`, writes the site into `_site/` on every deploy. The site has one
static page per product (`drug/<slug>/`), one per FDA pharmacologic class (`class/<slug>/`),
an A–Z index (`drugs/<letter>/`), a 1200×630 preview image per product (`og/<slug>.png`,
rendered with Playwright) and `sitemap.xml`. None of it is committed
([ARCHITECTURE.md](ARCHITECTURE.md#drug-pages-built-on-deploy-not-committed)).

- **The app stays one self-contained page.** `openbill.html` is unchanged in kind. It works from
  `file://` and offline, and it carries its data inline. Each static page links to its
  interactive card (`../../#drug=…`).
- **Static pages have no JavaScript.** Their numbers are in the HTML source, built by the same
  core rules, with the state chips and source lines a card shows. Their CSP is
  `default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'`.
  They share one stylesheet (`assets/site.css`) and the IBM Plex fonts (`assets/fonts/`) from
  the same origin: still no third-party request.
- **Slugs:** `slugify()` in `src/core/slug.js`. The build fails on a collision rather than
  guessing.
- **`lastmod`** in the sitemap comes from git: for data pages, the last commit that touched
  `data/drugs.json`. The build reads no clock.

**Consequences.** The repository does not grow by thousands of pages per refresh, and the
committed files stay the reviewed source of truth. The deployed pages are not in the
repository, but anyone can regenerate them from a commit with `tools/site.mjs`. Deploys take
longer, mostly for the preview images. The 2026-10-14 data
has two pairs of product names that differ only in punctuation and share a slug ("MICONAZOLE 7
CREAM" and "MICONAZOLE-7 CREAM"; "TIOCONAZOLE 1 6.5% OINTMENT" and "TIOCONAZOLE-1 6.5%
OINTMENT"), so `uniqueSlugs()` refuses the data until a rule for such pairs is chosen and
recorded here.

## 42. JSON-LD uses DrugCost, not Offer or PriceSpecification

*Amended by [decision 52](#52-drug-pages-link-the-explanations-they-share-and-add-their-own-comparisons): a drug page carries a `FAQPage` only when it has questions the rest of the page does not already answer.*

*Amended by [decision 97](#97-static-pages-discovery-titles-structured-data-and-dates-fx-17): schema.org's `Drug` has no `cost` property, so the `DrugCost` entries hang from the page: the graph leads with a `WebPage` whose `mainEntity` is the `Drug` and whose `mentions` are the `DrugCost` entries. Each entry's `costOrigin` names its file and the date it was retrieved, and its `costCategory` is a schema.org URL. The `FAQPage` stays (owner call).*

**Context.** Structured data on the drug pages helps search engines read the numbers.
schema.org's `Offer` and `PriceSpecification` describe something for sale at a price.

**Decision.** Each drug page carries one JSON-LD `@graph`. It holds a `BreadcrumbList`, a `Drug`
whose `cost` is a list of `DrugCost` entries, and a `FAQPage` whose answers come from the
page's own data. The NADAC entry's `costOrigin` names the NADAC file; the Medicare entry
carries its period. No `Offer`, `PriceSpecification` or `AggregateOffer` is used.
Every number in the JSON-LD equals the one in the HTML.

**Consequences.** OpenBill never tells a search engine that a drug is for sale at a price,
which would be a quote, and the brief forbids claiming one. Only the NADAC and Medicare figures
are `DrugCost` entries. The cost-plus estimate is not a cost anyone paid or charged, so it is
not one. Rich results for `DrugCost` are not guaranteed; correctness comes first.

## 43. FDA pharmacologic classes for class pages and related drugs

**Context.** Drug pages need "related drugs" and class pages. RxNorm is not built
([decision 14](#14-rxnorm-is-deferred-identity-is-the-fda-ndc-directory-for-now)). The FDA NDC
Directory already in the build lists each product's pharmacologic classes (`PHARM_CLASSES`).

**Decision.** `identity.pharm_classes` holds FDA's `PHARM_CLASSES` for the row's exact package
match. FDA's text is split into entries at each `, ` that follows an entry's closing `]`,
because some class names contain `, ` (such as `Anti-Inflammatory Agents, Non-Steroidal [CS]`).
Each entry is kept once, in FDA's order. The field is left out (never `null` or `[]`) when FDA
gives no classes, and it is never borrowed from another package of the product code. Classes
use the `[EPC]` (Established Pharmacologic Class) entries. `src/core/related.js` gives:

- `epcClasses(product)`: a product's EPC classes, from its rows that have an identity
  (some NDCs of a product have none);
- `siblings(product, products)`: the brand and generic versions, which share at least one
  nonproprietary name with it. A shared name is enough, not the full set of names, because
  labelers spell one ingredient several ways;
- `related(product, products, index, 5)`: up to five other drugs in the same classes, siblings
  left out, each drug once, ranked by classes shared, then Part D claims, then name.

**Consequences.** In the 2026-10-14 build, 24,902 of the 27,083 rows with an FDA identity carry
classes. They span 329 EPC classes. 2,181 identity rows have none, because FDA's cell is
blank (over-the-counter loratadine, for one). Those products get no class page link, and the page
says nothing rather than guessing. Brand and generic stay separate products, now linked to each
other. Classes are FDA's labels for what a drug does. They are not advice about substituting
one drug for another, and no page may present them that way.

## 44. No robots.txt for a project site; the sitemap is submitted instead

*Amended by [decision 97](#97-static-pages-discovery-titles-structured-data-and-dates-fx-17): the generator writes `robots.txt` when the site sits at the root of its host, and `node tools/site.mjs --robots` prints the one the host's owner may publish for this project site. Search engines' verification files are written from `VERIFICATION` in `src/build/discovery.js` when the owner gives tokens.*

**Context.** The site is a GitHub Pages project site at `destinjones.github.io/openbill/`.
Crawlers read `robots.txt` only at the root of a host, here `destinjones.github.io/robots.txt`,
which belongs to the account's user site, not to this repository.

**Decision.** The generator writes no `robots.txt`. `sitemap.xml` is published at
`/openbill/sitemap.xml` and submitted to search engines directly, for example through Google
Search Console.

**Consequences.** A `robots.txt` inside `_site/` would never be read, so it would only mislead.
If the account later gets a user site, its `robots.txt` may list this sitemap. If OpenBill moves to its own
domain, it should add a `robots.txt` then.

## 45. The showcase: aripiprazole 10 mg tablets, 30

*Amended by [decision 55](#55-the-refresh-harness-page-dates-smaller-preview-images-and-ci-hardening): a refresh prints the showcase's figures and re-checks these reasons (`tools/showcase.mjs`); no test pins the figures.*

*Amended by [decision 57](#57-the-stage-2-refresh-schema-4-and-freshness-tiers): on the NADAC file of 2026-11-04 the showcase reads $3.56 and $46.50, 13.1 times, and NADAC + median Medicaid fee $14.06. Its reasons still hold.*

**Context.** The default card, the README, the screenshots and the site's preview image need one
product. It should be a real, widely used drug with a gap that is large enough to matter, and
it must not be an extreme case where the two figures may not measure the same thing
([decision 25](#25-an-extreme-estimated-spread-leads-with-a-warning-not-a-sentence)).

**Decision.** On 2026-10-18 the owner chose **ARIPIPRAZOLE 10 MG TABLET at 30**:

- Pharmacies pay **$3.35**: 30 × $0.11173 per EA, the NADAC for all 31 NDCs, effective
  2026-09-23 in the file as of 2026-10-14 (`filed`).
- Medicare Part D paid **$46.50**: 30 × $1.5499353611, the 2024 average spending per dosage
  unit of the generic `Aripiprazole` / `Aripiprazole` row, all 24 manufacturers, 3,844,727
  claims, outlier flag 0. This is an average for one data year. It covers all strengths
  together, and it is gross of rebates.
- **13.9×**, `estimated`, under the 20× warning threshold. Cost-plus estimate $8.85.

Checked in the raw Part D file: the generic row leaves out the orally disintegrating tablets
(`Aripiprazole ODT`, $15.551425783 per unit) and the injectables (`Abilify Maintena`,
`Abilify Asimtufii`, `Aristada`), which CMS reports on their own rows. One form it may include
is the oral solution. NADAC prices 7 of the 184 NDCs that join the name per ML, and the card's
reason says so.

**Consequences.** One product's numbers appear in the README and in the preview images, so
each data refresh must recheck them. `docs/HAND-CHECK.md` lists it first. If the gap moves past
a threshold or the join changes, the showcase is chosen again and recorded here.

## 46. Product names that share a slug each get a suffix from their own name

**Context.** [Decision 41](#41-static-drug-pages-built-on-deploy-and-not-committed) made the site
build stop when two product names share a slug, until a rule was chosen. The 2026-10-14 data has
two such pairs, which differ only in punctuation: "MICONAZOLE 7 CREAM" and "MICONAZOLE-7 CREAM",
and "TIOCONAZOLE 1 6.5% OINTMENT" and "TIOCONAZOLE-1 6.5% OINTMENT". The deploy failed on them, and
the required CI checks did not build the site, so nothing caught it before merge.

**Decision.** Recorded by the phase 2 fixer on 2026-10-18, for the owner to confirm or replace.
`siteSlugs(names)` in `src/core/slug.js` gives every product its slug. A name whose `slugify()`
slug no other name shares keeps it. Names that do share one each get `-` and the first 8 hex
digits of the SHA-256 of their exact UTF-8 name appended (for example
`miconazole-7-cream-` plus 8 hex digits). Neither name is picked to keep the plain URL, and each
suffix depends only on that name, not on the order of the data or on which other names exist.
If two final slugs still matched, the build stops. The app's "Shareable page" link and
`tools/site.mjs` both call `siteSlugs()`, so they always agree. Class slugs keep
`uniqueSlugs()`, which stops on any collision. CI now builds the site (without preview images)
in the required `test` job, so a name the rules cannot place fails before merge, not at deploy.

**Consequences.** Four products have suffixed URLs today. A suffixed URL changes back to the
plain slug if its twin leaves the NADAC file; a re-submitted sitemap carries the new URL. NADAC
names are not merged: the two spellings may be different products, and NADAC prices them
separately.

## 47. Corrections from the phase 2 review

*Amended by [decision 55](#55-the-refresh-harness-page-dates-smaller-preview-images-and-ci-hardening): `lastmod` no longer follows the templates' git history; it follows the data and a date a person moves.*

*Amended by [decision 61](#61-nadac-plus-the-median-state-medicaid-dispensing-fee-in-place-of-decision-39s-estimate): the fee correction here no longer applies, since decision 39's estimate is gone. Amended by [decision 68](#68-part-d-join-changes-and-a-reason-on-every-row-without-a-medicare-figure-fx-11): the one paragraph of every Part D reason is replaced by each row's own reason.*

*See [decision 52](#52-drug-pages-link-the-explanations-they-share-and-add-their-own-comparisons): drug pages no longer quote the five honesty lines; they link to them on methodology.html, which settles for drug pages the question left open below.*

*Amended by [decision 48](#48-starting-quantity-by-dosage-form-preview-images-stay-png): kits and the other products priced per EA that are not oral tablets or capsules start at 1, so titles, descriptions and preview alt text quote the card's own 1-unit pack total instead of the unit price, and the starting-quantity question this entry left open is settled.*

**Context.** The honesty, SEO and security reviews of phase 2 found statements that were not
true in every case, and a few hardening gaps. Recorded on 2026-10-18 by the phase 2 fixer.

**Decision.**

- **Part D unmatched.** Rows without a Part D join said "No Medicare Part D spending row matched
  this drug by brand or generic name". That is false where Part D has a row with the name that the
  builder refused (amoxicillin 500 mg capsules: Part D row 700 exists, refused for mixed units).
  Rows do not record the builder's reason, so the card now says only what is always true
  (`PART_D_UNMATCHED_REASON`): OpenBill did not match the NDC to a usable Part D row; either Part D
  has none, or the rows that share its name could not safely be tied to it. Storing the builder's
  per-row reason in `data/drugs.json` is left for a later schema change.
- **The cost-plus fee's source.** KFF Health News (17 February 2023) describes the method but
  reports a $3 labor fee. `COST_PLUS` and methodology.html now cite it for the method only and
  say the $5.00 fee is what Cost Plus Drugs' website showed on 2026-10-18. No archived copy of
  that page could be retrieved; the owner should record one.
- **What you were charged.** The amount is written into the address with
  `history.replaceState`, so the browser's history keeps it. The card, the rule and
  methodology.html now say so in one sentence (`PAID_PRIVACY`). `parsePaid()` refuses text longer
  than 32 characters, or with more than six whole-dollar digits, before any arithmetic: a crafted
  `&paid=` of 400,000 digits used to crash the card in WebKit and Firefox.
- **Drug pages.** A counter question names a generic only when FDA lists it with the same
  dosage forms, routes and strengths (Ambien CR is no longer offered immediate-release
  zolpidem). Titles, descriptions and preview alt text give the per-unit price where 30 units is
  not a plain supply (kits, pens, syringes, vials, patches; anything not an oral tablet or
  capsule), state the Part D figure as a yearly average over all strengths and forms, and repeat
  "Medicare's price is not your price." The five honesty lines are introduced as the rules
  OpenBill holds its pages to; the brief's wording stays verbatim. Pages no longer say "this
  week's" NADAC file; they name its date.
- **Site build.** The preview-card renderer runs with JavaScript off and every request aborted,
  and fails on a dialog or a card whose content overflows. `--out` is emptied only when it holds the
  `.openbill-site` marker and no `.git`. The Pages workflow's build job has read-only
  permissions and a started deploy is never cancelled. The site has a `404.html`; class pages of
  one or two products stay out of the sitemap; a page's `lastmod` follows its code as well as its
  data.

**Consequences.** A unit, site or browser test covers each change above except the workflow permissions and the sitemap's `lastmod` inputs, and the preview-card fit, which `tools/site.mjs` checks on every card it renders. Two owner decisions remain open:
the starting quantity for kits and injectables
([decision 23](#23-starting-quantity-30-per-ea-one-package-per-ml-or-gm-when-fda-agrees-else-1)),
which the page bodies and preview cards still use, and whether reader-facing pages should show
the brief's house-rule sentences at all.

## 48. Starting quantity by dosage form; preview images stay PNG

*Amended by [decision 55](#55-the-refresh-harness-page-dates-smaller-preview-images-and-ci-hardening): the preview images stay PNG and are now written with a palette of up to 255 colours, about 40% of the size.*

*Amended by [decision 49](#49-starting-quantity-case-packs-tablets-and-films-under-the-tongue-fda-listing-outliers): tablets and films taken under the tongue or against the cheek start at 30, a product whose NDCs are mostly oral tablets or capsules (and whose NADAC name says so) starts at 30 despite an outlier FDA listing, and a wholesale case or multi-pack priced per ML or GM starts at one inner unit.*

*Amended by [decision 63](#63-a-placeholder-quantity-shows-no-multiple-no-estimate-and-no-paid-difference-fx-01) and [decision 64](#64-a-product-starts-at-fdas-package-count-when-it-is-under-30-fx-02): a start of 1 with no package size is a placeholder; an oral solid whose FDA-listed packages all hold one count under 30 starts at that count, before 30, 60 and 90.*

*Amended by [decision 94](#94-owner-call-medicaids-average-fill-n4): a product priced per EA that is not an oral solid starts at Medicaid's average fill where one is known, not at 1; an oral solid keeps 30 and shows the fill on a line of its own.*

**Context.** [Decision 23](#23-starting-quantity-30-per-ea-one-package-per-ml-or-gm-when-fda-agrees-else-1)
started every product priced per EA at 30, a month of a once-a-day tablet. NADAC prices kits,
pens, syringes, vials, patches, inhalers and suppositories per EA too, so a kit opened at
"Pharmacies pay $263,287.57 for 30 kits" (AVONEX 30 MCG/0.5 ML SYRINGE KIT (4 PACK), 30 ×
$8,776.25195). [Decision 47](#47-corrections-from-the-phase-2-review) worked around it on the
drug pages by putting the unit price in titles, and left the starting quantity to the owner.
Separately, the preview images of [decision 41](#41-static-drug-pages-built-on-deploy-and-not-committed)
were PNG files, and the owner asked for JPEG to make them smaller.

**Decision.** On 2026-10-18 the owner decided the starting quantity and asked for JPEG preview
images; on 2026-10-19, after the measurement below, the owner reverted the images to PNG.
Recorded by the phase 2 fixer.

- **Oral solids start at 30; everything else priced per EA starts at 1.** `eaForm()` and
  `defaultQuantity()` in `src/core/rules.js` decide from the FDA identity when any NDC of the
  product has one: an oral solid is a dosage form starting `TABLET`, `CAPSULE`, `LOZENGE` or
  `TROCHE` (so film coated, extended and delayed release, orally disintegrating and chewable
  tablets all count) with FDA's route `ORAL` and nothing else, on every listed NDC. Such a
  product starts at 30 (`DEFAULT_EA_QUANTITY`) with buttons 30, 60 and 90. Any other product
  priced per EA starts at 1 (`DEFAULT_EA_OTHER_QUANTITY`) with buttons 1, 2 and 3. A product FDA
  does not list is decided from its NADAC description: an oral solid's word (`TABLET`, `TAB`,
  `TB`, `CAPSULE`, `CAP`, `CAPLET`, `CPLT`, `SOFTGEL`, `GELCAP`, `ODT`, `LOZENGE`, `TROCHE`) and no
  word for another form or route (`KIT`, `SYRINGE`, `PEN`, `VIAL`, `VL`, `PATCH`, `SUPP`, `SPRAY`,
  `SL`, `VAGINAL` …). When neither says, it starts at 1 and the reason says so: a smaller start
  is the honest failure. ML and GM are unchanged.
- **The reason names the form.** For example, "the FDA NDC Directory lists its NDC as dosage form
  “KIT” with route “INTRAMUSCULAR”. Only a tablet, capsule, lozenge or troche with route “ORAL”
  starts at 30, and this is not one." The card shows it under the quantity for every product that
  is not an oral solid, as it already did for ML and GM.
- **What one EA is, only where it is plain.** The quantity reads "1 patch", "1 suppository",
  "1 ring", "1 film" where FDA's dosage form is itself the unit. For kits and for forms of a
  substance (injections, powders, solutions, sprays) it reads "1 unit (EA)", and the reason says
  NADAC's EA may be the whole package or one dose in it. The owner's example wording was
  "1 kit — priced per kit"; it is not used, because the data contradict it for some kits and
  devices. The three AFREZZA kits, each 180 cartridges by FDA's package description, are priced
  at $7.78053 to $13.03769 per EA, in line with one cartridge (the cartridge cartons are $5.20552
  to $15.65297 per EA), not with a kit. ADVAIR 100-50 DISKUS, one inhaler of 60 doses by FDA, is
  $2.48669 per EA.
- **Sublingual and buccal tablets start at 1.** The rule follows FDA's route literally, so a
  `TABLET` with route `SUBLINGUAL`, `BUCCAL` or `VAGINAL` starts at 1 tablet, and so does a name
  with `SL`. Pastilles, gums and gummies are not on the list of oral solids either. The owner
  may widen the list; it is one regular expression.
- **Titles quote the card's own total again.** With kits and the like at 1, decision 47's
  workaround (the unit price in titles, descriptions and preview alt text for anything not an
  oral tablet or capsule) is gone: every title quotes the pack total for the quantity the card
  starts at ("pharmacies pay $8,776.25 for 1 unit (EA)"), and every description carries the
  cost-plus estimate.
- **Preview images: JPEG was tried, measured larger, and reverted to PNG.** On 2026-10-18
  `tools/site.mjs` was switched to write `og/<slug>.jpg` and `og/site.jpg` with Playwright's
  `type: 'jpeg'` at quality 80, with `og:image:type` `image/jpeg` on every page. Quality 80 was
  chosen on six cards rendered at 70, 80, 85 and 90 and compared with the PNG at full size and at
  400px wide: all four kept the text crisp to the eye, 70 left a few pixels more than 48 levels
  off the PNG, and 80 left none. A full build then showed JPEG larger, not smaller (below),
  because the cards are flat colour and text, which PNG compresses well and JPEG does not. On
  2026-10-19 the owner reverted it: `tools/site.mjs` writes `og/<slug>.png` and `og/site.png`
  with Playwright's `type: 'png'` (`OG_IMAGE_EXT` and `OG_IMAGE_TYPE` in
  `src/build/drugpage.js`), and every page's `og:image` and `twitter:image` point at them, with
  `og:image:type` `image/png`.

**Consequences.** In the 2026-10-14 build, of the 4,221 products priced per EA, 3,520 start at
30 (3,460 by FDA's listing, 60 by their NADAC name) and 701 start at 1 (672 by FDA's listing,
20 by a name word, 9 because nothing says). Of those 701, 475 read "1 unit (EA)", 115 "1 patch",
35 "1 suppository", 29 "1 tablet" (28 sublingual or vaginal; SEVELAMER HCL 800 MG TABLET because
FDA lists two of its NDCs with route PARENTERAL), 26 "1 film", 8 "1 piece of gum", 5 "1 ring",
5 "1 insert", 2 "1 capsule" and 1 "1 lozenge". FEBUXOSTAT 40 MG and 80 MG TABLET also start at 1
unit (EA), because FDA lists one NDC of each as dosage form FILM. The 1,703 products priced per ML
or GM and the 12 priced in mixed units are unchanged. The five largest pack totals on a card as
it first opens were all kits, pens or vials at 30, from $202,362.84 to $263,287.57; now they are
$22,774.36 to $49,672.20, and the largest is a GM product whose one FDA package is a case of 40
bottles (TACLONEX 0.005%-0.064% SUSPENSION, 2,400 g), which decision 23's package rule allows.
The JPEG measurement: the site's 5,937 preview images went from 439,920,693 bytes (419.5 MiB) as
PNG to 503,425,099 bytes (480.1 MiB) as JPEG at quality 80, 14.4% more, and the whole site from
629,519,151 bytes (600.4 MiB) to 693,558,780 bytes (661.4 MiB). So the preview images are PNG
again, as decision 41 first had them.

## 49. Starting quantity: case packs, tablets and films under the tongue, FDA listing outliers

*Amended by [decision 63](#63-a-placeholder-quantity-shows-no-multiple-no-estimate-and-no-paid-difference-fx-01) and [decision 64](#64-a-product-starts-at-fdas-package-count-when-it-is-under-30-fx-02): the wholesale-pack and outlier rules stand; a start that rests on none of them is a placeholder, and an FDA count under 30 comes first.*

*Amended by [decision 94](#94-owner-call-medicaids-average-fill-n4): the wholesale-pack and outlier rules stand; a placeholder start gives way to Medicaid's average fill where one is known.*

**Context.** Three cases in [decision 48](#48-starting-quantity-by-dosage-form-preview-images-stay-png)'s
starting quantities, in the 2026-10-14 build, went back to the owner:

- A product priced per ML or GM started at the amount in one FDA package
  ([decision 23](#23-starting-quantity-30-per-ea-one-package-per-ml-or-gm-when-fda-agrees-else-1)),
  even when that package is a shipping case. TACLONEX 0.005%-0.064% SUSPENSION, whose one FDA
  package is "40 CARTON in 1 CASE (50222-501-06) / 1 BOTTLE in 1 CARTON / 60 g in 1 BOTTLE",
  opened at 2,400 g and $49,672.20, the largest pack total on any card as it first opens.
  Injectables sold to clinics in trays of 25 vials opened at the whole tray.
- Tablets and films taken under the tongue or against the cheek started at 1, because the rule
  followed FDA's route `ORAL` literally: buprenorphine, buprenorphine/naloxone, Zubsolv,
  asenapine, zolpidem SL.
- FEBUXOSTAT 40 MG and 80 MG TABLET started at 1 because FDA lists one NDC of each as dosage form
  `FILM`, and SEVELAMER HCL 800 MG TABLET because FDA lists two of its NDCs with route
  `PARENTERAL`. Febuxostat's reason then said NADAC's EA "may be a whole package (such as a kit,
  pen, syringe, vial or inhaler)", and both reasons said "the 13 of its 14 NDCs it has".

**Decision.** On 2026-10-19 the owner decided all three. Recorded the same day by the phase 2
fixer.

- **A wholesale case or multi-pack starts at one inner unit.** `packageStart()` in
  `src/core/rules.js` reads each NDC's FDA package description. When its outermost level is a
  `CASE` of 2 or more inner units, or a `CARTON`, `BOX`, `PACKAGE` or `TRAY` of at least 10
  (`WHOLESALE_MIN_UNITS`) identical `BOTTLE`s, `TUBE`s, `VIAL`s, `JAR`s or `AMPULE`s whose amount
  is printed on the next level, that NDC counts the amount in one inner unit ("40 CARTON in 1
  CASE / 1 BOTTLE in 1 CARTON / 60 g in 1 BOTTLE" is 60 g) instead of the whole package. Decision
  23's rule then applies unchanged: every listed NDC must give the same usable amount. The inner
  unit's amount must read on its own in NADAC's unit, and when counting inner units leaves the
  NDCs disagreeing, the whole packages decide exactly as before. The reason names the NDC, what
  the pack is and how many units it holds. Smaller cartons, and cartons of pens, syringes,
  cartridges, packets, cups or pouches, stay whole: in this data they are packs a pharmacy hands
  over as they are (a two-bottle bowel prep, four weekly alendronate bottles, seven nightly
  enemas, twin-pack eye drops, five insulin pens).
- **Tablets and films under the tongue or against the cheek are oral solids.** An NDC whose FDA
  dosage form starts with `TABLET` or `FILM` and whose route is `SUBLINGUAL` or `BUCCAL` (alone,
  together, or with `ORAL`) counts like a swallowed tablet: the product starts at 30 with buttons
  30, 60 and 90. Vaginal tablets, capsules and gums with these routes, oral films, and every
  other route still start at 1. For a product FDA does not list, a NADAC name whose only word for
  another route is `SL`, `SUBLINGUAL` or `BUCCAL`, next to a tablet or film word, counts the same
  way. The owner's decision named FDA's route; the name rule follows it so that no card says only
  swallowed tablets start at 30 while FDA-listed sublingual ones do (it moves GRASTEK and
  RAGWITEK), and the owner may narrow it. The reason says how the product is taken and that
  OpenBill counts it as an oral solid, and the card shows it under the quantity.
- **An outlier FDA listing does not decide.** When the NADAC name has a tablet or capsule word
  (`TABLET`, `TAB`, `TB`, `ODT`, `CAPSULE`, `CAP`, `CAPLET`, `CPLT`, `SOFTGEL`, `GELCAP`) and more than
  half of the product's FDA-listed NDCs, by count, are oral solids by the rules above, it starts
  at 30. The reason names each other NDC with FDA's form and route, says it matches neither the
  NADAC name nor the product's other NDCs and looks like an error in the listing, and the card
  shows it under the quantity. Exactly half, or a name without such a word, still starts at 1,
  and the reason says which.
- **Reason wording.** "13 of its 14 NDCs (it does not list the other one)" replaces "the 13 of
  its 14 NDCs it has". A product whose NDCs are partly tablets and still starts at 1 says its
  NDCs are listed as different dosage forms, not that its EA may be a kit, pen or vial.

**Consequences.** In the 2026-10-14 build, 132 products start at a different quantity; a test
in `tests/rules.test.js` lists each one, before and after. 45 priced per EA go from 1 to 30: 42
tablets and films under the tongue or against the cheek (40 by FDA's route, GRASTEK and RAGWITEK
by their NADAC names), and FEBUXOSTAT 40 MG TABLET, FEBUXOSTAT 80 MG TABLET and SEVELAMER HCL
800 MG TABLET by the majority of their listings. 87 priced per ML or GM change, 81 per ML and 6
per GM: 78 go down to one inner unit (TACLONEX from 2,400 g to 60 g, $1,241.81; heparin trays
from 25 mL to 1 mL; CALCIUM CARB 1,250 MG/5 ML SUS from a case of 12 to one 473 mL bottle), and
9 go up from 1 to one inner unit, because counting one unit made their NDCs agree (DESOXIMETASONE
0.05% CREAM 60 g, VALPROIC ACID 250 MG/5 ML SOLN 473 mL). Four more start at one inner unit whose
amount is the 1 they started at before. Of the 4,221 products priced per EA, 3,565 start at
30 (3,503 by FDA's listing, 62 by their NADAC name) and 656 start at 1. Of the 1,703 products
priced per ML or GM, 1,117 start at one package (890 per ML, 227 per GM), 91 at one inner unit
of a wholesale pack (85 per ML, 6 per GM) and 495 at 1 (281 per ML, 214 per GM); the 12 priced in
mixed units are unchanged. The largest pack total on a card as it first opens is now STELARA 90
MG/ML SYRINGE at 1 mL, $29,792.79. Two judgement calls are flagged for the owner: TESTIM 1% (50
MG) GEL and TESTOSTERONE 50 MG/5 GRAM GEL now start at one 5 g tube of a carton of 30 (it was
150 g), though such a carton may be a month's supply handed over whole; and the NADAC-name rule
for `SL` above. None of the ten products in [HAND-CHECK.md](HAND-CHECK.md) changes.

## 50. Links into OpenBill's own website are checked against this commit's build

*Amended by [decision 55](#55-the-refresh-harness-page-dates-smaller-preview-images-and-ci-hardening): the required `links` job now checks only this repository's links and its own build; external links have their own weekly workflow.*

*Amended by [decision 51](#51-launch-assets-a-press-kit-and-a-reveal-clip-built-on-every-deploy): a link to one of the press kit's pictures, which a `--no-og` build does not render, is checked against the list of files the image step writes.*

**Context.** [Decision 13](#13-external-link-checks-are-opt-in) checks external links over the
network and skips links to this repository's GitHub URLs. Pages now link into the website itself
(for example the A–Z index at `drugs/a/`), and a page added by a change does not exist on the
live site until that change is merged and deployed, so the required `links` check would fail on
every pull request that adds one.

**Decision.** Links that start with `SITE_URL` are checked against a local build of the site made
from the same commit (`node tools/site.mjs --out <dir> --no-og`), compared path segment by path
segment with exact case, as GitHub Pages serves them. The CI `links` job builds the pages first
and passes the folder as `OPENBILL_SITE_DIR`; without it, `tests/docs-links.test.js` skips those
links and says so.

**Consequences.** A link into a page the build does not produce still fails before merge, and a
new page can be linked in the same change that adds it. The live deploy itself is checked after
merge, by hand or by loading the site.

## 51. Launch assets: a press kit and a reveal clip, built on every deploy

*Amended by [decision 58](#58-nadac-is-called-the-average-invoice-price-f1): the clip calls NADAC the average invoice price and no longer says who paid either figure, and [decision 73](#73-picture-alt-text-describes-only-what-the-picture-shows) sets its alt text.*

**Context.** The launch needs what journalists and social posts use: a page with the numbers,
pictures and a paragraph to quote, and a short clip of the card. Copy and pictures made by hand
go stale with each weekly NADAC refresh, and no number on OpenBill may be typed by hand.

**Decision.** Recorded by the launch-assets session on 2026-10-19, for the owner to confirm or
replace.

- **The press kit, `press/index.html`,** is written by `tools/site.mjs` on every build, with or
  without `--no-og`, from `src/build/presspage.js`. It is static with no script at all (not even
  JSON-LD), and has the site's CSP and `assets/site.css`. Every number on it comes from
  `data/drugs.json` through the core. The showcase's figures, states and source lines come from
  `drugFacts()`, as its drug page shows them. The counts of products, NDCs and products with a
  Medicare figure come from the model. The DOIs are read from the `identifiers` in
  `CITATION.cff`, and the honesty lines from `HONESTY`. The paragraph a journalist can paste is
  generated from the same values. Contact is GitHub issues, and security reports go privately
  as `SECURITY.md` says. The page is in the sitemap, and every static page's footer links to it.
- **Its pictures** are rendered in the same build's image step and skipped by `--no-og`; none is
  committed. They are the wordmark (the stamp in dark and light ink, transparent PNG, 960×320),
  the README's three card screenshots (`tools/shots.mjs`, same clock rule) and the reveal clips.
  The build stops if `openbill.html` does not open on the showcase, because the screenshots
  would then show other numbers than the page.
- **The reveal clip, `tools/record.mjs`,** runs 6.00 s at 12.5 frames a second and loops. The
  search box types the showcase's first word, a letter a frame. The card resolves, what pharmacies
  pay appears, the rule draws, and what Medicare paid lands. The spread counts up from 1.0× to
  core's value, and only then do its chip, sentence and caveat show. The source lines fade in,
  and it holds for 2 s. There is no cursor, caret or scrolling. It comes in 1200×675 (16:9) and
  540×960 (9:16), plus a still of the last 16:9 frame, which readers who ask for reduced motion
  see instead.
  - It is a purpose-built scene in the card's look (`src/build/reveal.js`,
    `src/site/reveal.css`), not a recording of `openbill.html`. The app's card is 640 px wide and
    taller than 675 px, so a 1200×675 frame could not show it without scrolling or shrinking the
    type. Each frame is a whole page rendered with JavaScript off and every request refused, as
    the preview cards are, so the same data gives the same frames.
  - The count-up's in-between values are animation, 80 ms each, formatted by
    `formatSpreadMultiple()`. The value the clip settles and holds on is core's, and it alone
    carries the state chip.
  - `tools/gif.mjs` encodes it: a small GIF89a encoder in this repository, so no new dependency.
    It makes one palette by median cut, keeping dominant colours exact; it stores only the
    rectangle that changed in each frame, with transparency; and it uses LZW. The GIF comment
    names the figures, the NADAC file date and the sha256 of `data/drugs.json`. A clip over 3 MB
    stops the build; on 2026-10-19 they were about 120 KB and 100 KB.
- **The README** embeds the clip from the live site (`press/openbill-reveal.gif`) on its second
  line, linked to the showcase's card, so it always shows the deployed data.
- **Link checks.** A `--no-og` build has no pictures, so the links job checks a link to one of the
  press kit's pictures against the list the image step writes (`pressMediaFiles()`), not the
  folder. This amends [decision 50](#50-links-into-openbills-own-website-are-checked-against-this-commits-build)
  for those files only. The Playwright check (`tests/browser/press.spec.js`, Chromium at 360px)
  builds the pictures and checks their sizes, the loop, the length, the 3 MB limit, the still,
  and that the page loads every picture from the site with no error at 360px and at desktop
  width.

**Consequences.** The press kit and the clip cannot disagree with the site. If the showcase loses
its pack total, its Medicare figure, or a spread below the extreme threshold, the press page stops
the build until a new showcase is chosen
([decision 45](#45-the-showcase-aripiprazole-10-mg-tablets-30)). `node --test` and the site build
in CI catch that before merge. The README's clip is as current as the last deploy, and the
repository does not grow by a GIF per refresh. Deploys take about 10 s longer. The README's bold
headline and the screenshots in `docs/img/` are still remade by hand (`tools/shots.mjs`).

## 52. Drug pages link the explanations they share and add their own comparisons

*Amended by [decision 71](#71-drug-pages-link-the-fee-estimates-method-instead-of-repeating-it) and [decision 72](#72-a-drug-pages-questions-do-not-repeat-the-comparison): the fee estimate's method is linked, not repeated, and the questions leave out the stage 2 comparison lines.*

**Context.** A review of the 5,936 drug pages found about 96.7% of a typical page's prose
identical or templated across pages, and the questions at the end restated the body. Search
engines can judge pages like that thin or mass-produced. Recorded on 2026-10-19.

**Decision.**

- **A measure, so the change can be checked.** `src/build/uniqueness.js` takes the visible
  text of a page's `<main>` (headings, paragraphs, lists, tables and the figure card; not the
  masthead, breadcrumbs or footer), splits it into blocks and lower-case words, and counts a
  word as page-specific when no five-word shingle that appears on at least 1% of the drug pages
  (60 of 5,936) covers it, and a shingle covering it is new on the page, so text a page repeats
  counts once. The unique share is page-specific words ÷ all words. `node tools/uniqueness.mjs`
  prints the median and 10th percentile over every page, and the same at other thresholds;
  `--site <dir>` measures a site built from another commit.
- **Shared explanations become links into methodology.html.** What NADAC measures, why a plain
  tablet or capsule starts at 30, the explanation codes, carried-forward prices, what Part D and
  the Part B limit measure, which Medicare figure is compared, how the spread and the cost-plus
  estimate are worked out, and the five honesty rules are now links (`LINKED_ANCHORS` in
  `src/build/drugpage.js`; `tools/site.mjs` stops the build if methodology.html lacks one).
  Gone from every page: the lede, the paragraph defining NADAC, "This page was built from the
  NADAC file of …", "The two figures measure different things …", the cost-plus prose section,
  and the list of the five rules. Kept where they apply: every figure's state chip and source
  line, "Medicare's price is not your price." beside every Medicare figure, the range line and
  the disclaimer in the footer, "not what they charge you" after the pharmacy price, and "not
  medical advice" with the counter questions, which now open by saying none of the figures is
  the reader's price. A missing Medicare figure's reason is stated once, on the card.
- **What is particular to the product, from data/drugs.json.** (1) A table of its other
  strengths, forms and brands: the products that share an FDA nonproprietary name
  (`siblings()`), up to `SIBLING_LIMIT` (24) rows with the product itself, each with its FDA
  dosage form, brand or generic, what pharmacies pay per unit and its Medicare figure per unit,
  each with its state, and source lines under the table. It replaces the list of links to them.
  (2) Where its NADAC price sits in each of its FDA classes (`classStanding()` in
  `src/core/related.js`): how many of the class's other products priced per the same unit pay
  more or less, and which is in the middle. Each product is represented by the lower middle of
  its NDCs' prices and the class by the lower middle of those, so the price shown is one real
  filed NADAC record with its own state and source line, never an average OpenBill made; a
  product needs at least 3 others in its unit. (3) For a product with more than 6 NDCs, a table
  of its labelers with their NDC counts and prices, and, when its prices took effect on more
  than one date, a list of the dates with how many NDCs were carried forward. No new figure is
  calculated: every price is a core record, and the rest are counts.
- **The questions answer only what the page does not already say.** "Why is the comparison
  with Medicare labelled estimated?" gives the spread record's reasons other than the one the
  card shows, and "Why does this page start at …?" gives the starting quantity's reason when it
  is not a plain tablet or capsule supply. The questions that restated the card are gone, and a
  page with neither question has no FAQ section and no `FAQPage` in its JSON-LD.

Measured on every page of the 2026-10-14 data:

| | before | after |
|---|---|---|
| unique share, median | 10.2% | 20.9% |
| unique share, 10th percentile | 7.2% | 13.6% |
| page-specific words, median | 137 | 218 |
| page-specific words, 10th percentile | 91 | 107 |
| words of prose, median | 1,339 | 1,049 |

At the strictest threshold, where text on any two pages counts as shared, the median share
rises from 3.0% to 4.0% (10th percentile 0.7% to 1.0%). It moves little because the new tables
are shared by design: the products in one table each show it. `tests/site.test.js` renders
every page and holds the median share to at least 17%, the 10th percentile to 11%, and the
page-specific words to a median of 180 and a 10th percentile of 95.

**Consequences.** A page shows more about its own product in fewer words, and links to the
explanations it shares. The five honesty lines are no longer quoted on drug pages; class pages
still list them. The drug pages' HTML is about the same size (134.8 MB against 134.3 MB), and
`node --test` renders every drug page once more for the floor, about 10 seconds. A data refresh
that pulls the share below a floor fails the tests rather than shipping thinner pages.

## 53. The address, the live regions, and the time before the data arrives

*Amended by [decision 56](#56-corrections-from-the-foundations-review): the boxes follow the address wherever the focus is, Back lands on the title in view, and Enter, Escape and focus during the load are handled as the reader left them.*

**Context.** An audit recorded on 2026-11-06 reproduced these on the live page. The skip link's
`#card`, like `#main`, `#top` or `#utm_source=reddit`, was read as a card link with no drug in
it and replaced the card with an error, and a reload stayed broken. A quantity of `1e300000000`
in a link held the tab for about 21 seconds, and `0e-99999999999999` crashed it. A screen reader
could be left with one drug's prices under another drug's heading. At 6x CPU on slow 4G the
search box stayed disabled for the whole load, the longest task was about 2.9 seconds, and the
card's arrival moved the page by a cumulative layout shift of 0.63. One lookbehind stopped the
script from parsing in Safari below 16.4, before it could give the message decision 26 promises.

**Decision.**

- **One reader of the hash.** `parseHash(hash, { isName })` in `src/core/hash.js` is DOM-free and
  returns one of `default`, `card`, `anchor` or `bad`. Every value is text the caller still has to
  check. To add a key that goes with a drug, add it to `HASH_KEYS` and read it off the result. A
  key that means something without a drug (a list, an NDC) needs its own kind, ahead of the
  no-drug check, or it will read as a broken link.
- **What is addressed to OpenBill.** A single word is an anchor unless it is a product's whole
  name. Text holding whitespace cannot be an HTML id, so it is a name, and a name the file does
  not have goes into the search box and runs. Parameters with none of our keys are someone
  else's and are ignored. One of our keys with no drug (`#drug=`, and `#qty=30`) still says "That
  link does not name a drug": the audit asked for that only on an empty `drug=`, but `#qty=30` is
  our link with its drug lost, and an existing test pins it. Names match whatever their case or
  spacing; if two products differed only in those, neither would be guessed.
- **A fragment leaves the card alone and puts the address back.** So a reload or a shared link
  still opens the card. The skip link is handled on click with no hash change at all, and `#card`
  from elsewhere does the same as the skip link. `#ndc-…` no longer breaks the card, but it does
  not open the panel either; the panel's anchors are for a later change.
- **A quantity is refused from its text, before any BigInt.** At most 32 characters
  (`QTY_MAX_CHARS`) and an exponent of at most 32 (`QTY_MAX_EXPONENT`), which still reads `1e3`,
  `30000e-1` and `0.0001e1`. `toDecimal()` refuses exponents past 1000, which no JavaScript number
  reaches. Anything the engine still throws becomes "that number could not be read". Reflected
  text is cut at 80 characters and search text at 200; `tests/hash.test.js` checks that no product
  name reaches 200, so the cut cannot turn one name into another.
- **The live regions say one true thing, once.** The status starts with the drug's name, then
  what is wrong with the quantity, and is written only when its text changes. It is emptied, with
  anything queued, before any other card, message or failure is drawn. The paid result is a live
  region too, so it waits for the same 500 ms pause; until then it is `aria-busy` and dimmed, so
  it is not read as the answer for the new quantity. Ready is said as "<card>. Search is ready.";
  failure uses `role="alert"` and moves focus to the title.
- **The panel is built when it opens.** On its click, on `toggle` (for any other way of opening
  it) and on `beforeprint`, because print shows it open. While open it is kept current. The cost:
  a closed panel is empty, so a browser's find-in-page no longer opens it to find an NDC.
- **The search box is live from the start.** It says "Search starts when the data loads" as a
  placeholder, because a line of its own would itself move the page. Text typed early is kept and
  run when the index is ready. Enter pressed meanwhile acts then as Enter does (decision 54): it
  opens an exact name or NDC, and otherwise moves to the first result. Decision 56 says what takes
  that back.
- **Room is reserved; nothing is drawn in it.** `.card-pending` has a minimum height of 1640 px on
  a phone and 1290 px from 640 px up, near the real card (1643 and 1290). No figure is
  pre-rendered, because no figure may appear before the data's checksum is checked (decision 33).
  A message or the failure state is far shorter and gives the room back, which moves things up
  (0.35 on a 1280 px desktop): accepted, since that link has already failed, and a shorter
  reservation would bring the shift back for every working card.
- **With no script: a heading, a sentence and the plain pages.** The static card has an `h1`, so
  its `aria-labelledby` resolves from the start, and absolute links to the A–Z index, never the
  38 MB JSON. `@media (scripting: none)` hides the search and Try links, because the page has
  exactly one inline style and one inline script and tests hold it to that, so a `<noscript><style>`
  is not available. A browser without that media feature (Chrome below 120, Firefox below 113,
  Safari below 17) with scripts off still shows them, and the `<noscript>` line still says where
  to go. `aria-busy` is set by the script, so it cannot stick when the script never runs.
- **The failure state speaks to readers.** `PlainError` marks a sentence written for them;
  anything else becomes "The price data built into this page could not be read". The engine's text
  goes only in the report link. Search and Try are hidden there, since they would do nothing.
- **From `file:`, `methodology.html` and `data/` links go to the website.** A file: page cannot
  tell whether those files are beside it, and in the saved copy the README describes they are not.
  A clone's copy goes to the website too; that is the cost. Four assertions in
  `tests/browser/openbill.spec.js` pinned the relative links from `file:`, which are the dead ones;
  they now expect the website's, and a new test pins the relative form on the website itself.
- **The stamp is `#` on the page itself,** which draws the default card with nothing to download.
- **No lookbehind, by build check.** `bundle()` refuses `(?<=` and `(?<!` anywhere in the code, a
  comment included, because the check does not read JavaScript. On WebKit 16.0 the old page stays
  on "Loading" with a parse error; the new one runs, and gives the plain message when
  `DecompressionStream` is absent, which is what Safari below 16.4 lacks.
- **`setOwn()` assigns directly, except for `__proto__`,** and `start()` yields between its stages,
  so the card can paint and a keystroke can land between them.

Measured with Playwright in Chromium, median of 5, the page gzipped over local HTTP, on one
machine. Slow 4G is 1.44 Mb/s and 562.5 ms of latency.

| | 6x, slow 4G, 360 px | 6x, no network limit, 360 px | 1x, 1280 px |
|---|---|---|---|
| Longest task, ms | 2,850 → 588 | 2,123 → 375 | 243 → none over 50 |
| Unpack, ms | 1,615 → 580 | 976 → 365 | 127 → 48 |
| Cumulative layout shift | 0.63 → 0.00 | 0.63 → 0.00 | 0.36 → 0.00 |
| Search ready, ms | 11,121 → 9,848 | 3,714 → 2,658 | 403 → 293 |
| Largest contentful paint, ms | 10,544 → 9,268 | 3,172 → 2,264 | 64 → 260 |

**Consequences.** Largest contentful paint stays about 9 seconds on slow 4G: the download dominates,
and the content that counts is the card, which cannot be drawn sooner without pre-rendering a
figure. On a 1280 px desktop it moves from 64 ms, which was the loading line, to the card itself.
The page grows by about 19 KB. This amends decision 26: Safari below 16.4 now reaches the promised
message, and a browser in that message also gets a way to the plain pages.

## 54. What a search lists first, what Enter opens, and the NDC a reader came with

**Context.** An audit recorded on 2026-11-06 reproduced these on the live page, and each was
reproduced again in Chromium before this change. Typing "amlodipine" and pressing Enter opened
KATERZIA at $630.48, "meloxicam" a capsule at $337.39, "diazepam" a rectal gel, "naltrexone"
VIVITROL, because an exact FDA name beat a product's own name and the first of any list opened.
Sertraline listed 100, 25, 50. "lopid" found CLOPIDOGREL and "statin" found NYSTATIN, as matches
inside a word; "syringe" found SENNA SYRUP. A bare `8330100101` opened GABAPENTIN when FDA's own
form of those digits is a metformin package. A package NADAC does not have silently showed
another one, a card forgot which NDC opened it, and the panel reached 53,961 px on ATORVASTATIN
10 MG at 360 px (the whole page 57,526 px).

**Decision.**

- **Order, using no displayed figure.** First, how the product meets the query, best first: its
  own name exactly; its own name starting with a query word and holding them all; its own name
  starting with a query word while another name holds them all; its own name holding them with
  none at its start; only another name; a partial match. So a product's own name beats an FDA or
  Part D name, even an exact one. Then, inside that, whether every word was whole, what to hold
  back, and a fixed rank.
- **The fixed rank reconciles two requests.** The brief says NDC count, then Part D claims, then
  numeric strength, and also that sertraline lists 25, 50, 100. Sorted strictly by NDC count,
  sertraline lists 50, 100, 25. So the count ranks families, not strengths: a family is a name
  without its numbers and units, and families sort by their most-listed strength's NDC count, then
  by claims. Inside a family the common strengths come first in numeric order, and a rare one
  waits behind them. Rare is listed by under a quarter as many NDCs as the family's most-listed
  strength (`COMMON_SHARE`): that is what keeps METFORMIN HCL 625 and 750 MG, at about 500 times
  the price per tablet of 500 MG, from sitting between 500 and 850.
- **What is held back, inside its tier.** An injected form, when the words also find a tablet or
  capsule. A combination, when the same query finds the ingredient alone, listed by at least a
  quarter as many NDCs (`oxycodone` starts with OXYCODONE HCL, `hydrocodone` with the combination,
  because there is no plain single). A release form, when the query names none and an
  immediate-release form is there, not a rare one (`omeprazole` still starts with OMEPRAZOLE DR). A
  release-form tablet gives way only to another tablet or capsule: POTASSIUM CHLORIDE's 10% liquid
  does not push the ER tablet away for being immediate-release. Anything else, when tablets and
  capsules are at least half as widely listed.
- **Never inside a word.** A word matches when it is a word of the name or starts one. A synonym
  counts only as a whole word, so SYRINGE (SYR) no longer starts SYRUP. A number or single letter
  before the last word must be whole, so "b12" no longer reaches BIKTARVY through a B-word and the
  strength 120-something. 37 of the 5,471 one-word FDA names were reachable only by a match inside
  a word, among them LOPID, OXACILLIN and CORTISONE; these now say "No drug matches" rather than
  list another drug, until FX-09's table of names.
- **Partial matches are labelled.** The letters only start a word that is not the name's first
  ("besyl"), or start another name with nothing of the product's own ("ultram" is griseofulvin
  ULTRAMicrosize; "apix" on the way to apixaban). They sort last, say "Partial match", and a list
  of nothing else says no drug has that name.
- **Enter (`enterChoice`, DOM-free).** It opens the one result, or a product's own exact name, and
  nothing else: not the top of a list, an ambiguous NDC, a partial match, another package, a
  12-digit guess, or a product reached only through a list of ingredients ("ferrous sulfate" finds
  one multivitamin). If two names read the same without punctuation, the name typed does not settle
  it. On a plain list Enter moves focus to the first row, so the phone keyboard closes and the next
  Enter is a choice the reader can see. Lists that need reading first keep focus on the box.
- **"Unchanged typed state" is read as a limit, not a third way to open.** The brief says Enter
  opens with "one result or an exact name or unchanged typed state". Read as permission, it would
  be J25's bug: choose 2.5 mg, return to the box, press Enter, and be sent to whatever is first.
  So text unchanged since a result was opened from it never opens anything. If the owner meant
  the other reading, it is one condition in `enterTarget()`.
- **The list.** It returns when the box takes focus or a click with text in it, closes on a click
  outside the search section and on any hash change, and a pending keystroke cannot bring it back.
  ArrowDown and ArrowUp move between the box and the rows; a printable key goes back to the box.
  iOS reports a tap on plain text only to a listener below `<body>`, so the outside-click listener
  sits on each child of `<body>` too, with their tap highlight off. A close on `pointerup` was
  rejected: moving the page under a finger before the click lands can make the click hit
  something else.
- **Reading an NDC (`readNdc`).** Dots and slashes count as hyphens, a three-digit labeler
  (378-7185-05) gets its zeros back, hyphens in no layout (00378-718-505) are read by the digits,
  and 5-4, 4-4, 5-3, 3-4, 9 or 8 digits read as labeler and product. A bare 10-digit number lists
  every reading, FDA's own printed form first, and says to check the hyphens. Of the 27,083 rows
  with FDA's 10-digit form, 92 read several ways without hyphens, and 15 listed the wrong drug
  first; now none does.
- **A different package is called one.** When the exact NDC is not in the file but its first 9
  digits are (16714-611-02 finds 16714-611-01), the result says "A different package" and Enter
  stays. The audit counted 9,617 of FDA's 219,166 packages in that position; that count was not
  repeated here. "Not in the file" is the common answer: of FDA's 120,758 distinct human
  prescription packages (`ndctext.zip`, the build's copy in `tools/cache`), 96,128 are not in this
  build's `data/drugs.json`. The page says "most packages on FDA's list of prescription drugs are
  not in it" rather than the figures, which would go stale without a source line. The two
  sentences that said the same thing in the status and the help are now one, in the status.
- **Twelve digits are never called a barcode or an NDC.** 300378718505, the form the audit saw,
  is not a true barcode: a real UPC-A holds a 10-digit NDC and a check digit (303787185053). A
  number starting with 3 is tried both ways, only as a guess beside a name, and packages carry
  12-digit numbers of other kinds, so the screen says "A 12-digit number is not an NDC" and "check
  your label".
- **`&ndc=` goes through `parseHash`.** It is one more of `HASH_KEYS`, read with a drug, and checked
  with `normalizeNdc()` where it is used. A real NDC of this product stays and is rewritten as 11
  digits; another package of its labeler and product stays and is labelled; anything else leaves
  the address, with a sentence showing at most `clipText()` of it. `#ndc=X` alone stays a link with
  no drug: resolving an NDC with no drug is a feature nobody asked for at this stage.
- **"Your NDC" above the figures** names the NDC, its labeler and package, and that row's NADAC
  line exactly as the panel prints it, with chip and date. It is the one new place a figure
  appears, it is a figure the panel already showed, and the three figures below it do not change.
  The quantity does not start at the package's size (J16 suggested it): FX-16 leaves it out, and
  this stage does not change what figures show.
- **The panel's limit is 13,000 px at 360 px wide on every product.** Each NDC, each record after
  the first of a group, and a "without this Medicare figure" list of more than 3 sit behind a
  44 px summary. The reader's own NDC starts open, and what is open stays open when a new quantity
  rebuilds the panel. Printing opens them all and puts them back. Measured on all 5,936 products:
  the tallest is 11,545 px (NALOXONE 2 MG/2 ML SYRINGE, 20 records), and ATORVASTATIN 10 MG goes from
  53,961 to 9,325 px. A spec pins the limit on that product and the product with most NDCs. NDCs
  alone were not enough: closing only them left 21,628 px on the naloxone.
- **`buildIndex(products, { aliases })` is where FX-09 plugs in.** Rows of `{ name, generic, source }`
  answer a query nothing else fits, and the results carry the row, because a generic's price is not
  the brand's. Enter does not open them. Nothing passes a table yet, and the page has no label for
  those results; FX-09 adds the data and the label.
- **Suggestions narrowed once.** Ending matches inside words newly sent "lopid" to the suggester,
  which offered RAPID. Two edits must now keep the first letter. "statin" still gets STARTING or
  STRAIN and "ranexa" RYNEX, and those stay FX-09's to fix.

**Tests that pinned the wrong thing, changed here.**

- `tests/search.test.js`, "search ranks exact > prefix > ...": pinned ZABC and XABCX as substring
  matches, the cause of OB-06.
- `tests/search.test.js`, "within a rank, ...": its last line pinned an exact alias over a product's
  own name, the cause of OB-04.
- `tests/search.test.js`, "tokens rank across products": pinned alphabetical order over NDC count.
- `tests/ndc.test.js`, "Unicode dashes": pinned dots as junk, which OB-12 asks to read.
- `tests/browser/openbill.spec.js`, "Enter opens the first result" and the `&paid=` test's Enter:
  pinned Enter opening the first of several, OB-13 and J25. The first now checks that the card
  stays and the next Enter chooses; the second clicks the result.
- `tests/hash.test.js` and `#panel summary` in the spec only follow the new key and the nested
  summaries; nothing they checked was removed.

**Measured.** First result of the 150 most prescribed names (ClinCalc DrugStats, "The Top 300 of
2024", ranks 1 to 150, semicolons as spaces), on this build's data, before → after:

| First result is... | Before | After |
|---|---|---|
| a release form, with a plain form to prefer | 6 | 0 |
| rare beside the most-listed result (under a quarter) | 28 | 3 |
| at least 5 times the unit price of the most-listed result | 16 | 2 |
| outside the most-listed result's family | 61 | 25 |
| injected, with an oral solid in the list | 2 | 1 |
| a product not named for the query's first word | 14 | 12 |
| the most-listed result is past the 20 shown | 7 | 1 |

The 12 are mostly brands whose generic has no NADAC name of its own. What remains: `potassium
chloride` starts with the 10% liquid, because the ER tablets are named POTASSIUM CL and do not hold
"chloride"; `cholecalciferol` with FOSAMAX PLUS D, because no product is named for it; `diclofenac`
with the 25 MG potassium tablet, about 74 times the unit price of the most-listed result, since
price is not used to sort; and `mirtazapine` with the 7.5 MG, about 5.5 times.

Search over 26 queries in Node on the real data: median 1.95 → 0.81 ms, slowest query's median 3.25
→ 2.25 ms. The limits in `search.test.js` are unchanged. In Chromium at 6x, input to list written
less the debounce, median of three alternating rounds of 11: "m" 778 → 931 ms, "in" 969 → 886,
"met" 222 → 162, "metformin" 167 → 192, "tablet" 188 → 202, "sertraline" 206 → 221, "metformin 500"
189 → 190. These move both ways and are noisy; a profile puts the search code near 20 ms a keystroke
at 6x in both builds. Building the index costs more: 96 → 131 ms in Node, `index_ms` 35 → 61 at 1x in
Chromium.

**Consequences.** Names NADAC does not use, such as LOPID and RANEXA, now find nothing until FX-09,
where before they found the wrong drug. A reader pressing Enter on "metformin" presses it twice. The
page grows by about 30 KB.

## 55. The refresh harness, page dates, smaller preview images and CI hardening

*Amended by [decision 56](#56-corrections-from-the-foundations-review): `check_refresh.py` also checks the shared NDCs, the week, the reject count, a partial shift and each value, and the deploy gate fails when it cannot ask GitHub about `main`.*

**Context.** Recorded on 2026-11-06, after an audit of the repository. The audit refreshed the data
to the NADAC of 2026-11-04 in a scratch copy and ran everything against it. `node --test` gave 3
failures and 22 skips, all of them tests that had pinned one week's figures. It also found that a
fetcher could keep an old file without saying so, that the Part B fetcher could adopt a quarter
before it started, that nothing compared new data with old, that a code-only commit moved every
page's date, that the preview images would approach GitHub's limit on a site, and that CI ran twice
for each pull request commit and deployed before its browser checks had finished. The next stage
rewrites the page templates, so this comes first.

**Decision.**

*Tests compute weekly figures.* A test that needs a price takes it from `src/core` on the same data
and keeps its assertion about the shape of what is shown. A test of a named product says so and
stops when that product has left the data, with the exception of the showcase, whose loss needs a
person. The sentences in the press and quality tests are built from the core too. Decision 49's
counts and the 151 products it names are stored in `tests/fixtures/decision49.rows.json`, so those
tests keep running after a refresh instead of skipping. The default product still stops the build if
it is gone; a "Try" suggestion falls back to another product (`TRY_FALLBACKS` in `build.js`), since
one generic leaving NADAC is a normal week.

*The showcase is printed, not pinned.* `tools/showcase.mjs` prints the showcase's figures and whether
decision 45's reasons still hold, for the refresh pull request. The README's figures are only checked
when it claims this data's NADAC week: until the refresh updates it, it describes the week before,
which is true of that week.

*The Python rules have fixtures and mutants.* `tests/pipeline.test.js` runs every fetcher and
`build_drugs.py` on tiny files in `tests/fixtures/pipeline/`, with the network stubbed and the cache in
a temporary folder. `tools/mutate_pipeline.mjs` breaks 40 of those rules one at a time and fails if the
suite still passes. It takes about 40 seconds, so `node --test` does not run it; run it when you change
a fetcher's rule. Its rule texts must match the code, so it also fails when a rule is rewritten.

*Fetchers fail loudly and keep the last good file.* A new download is validated before it replaces the
cached file; if it is malformed, the new file is dropped and the cache and manifest stay as they were.
A publisher that renames a file, or stops publishing the data a fetcher expects, is an error rather
than a quiet use of last year's. NADAC fails when its as-of date is more than 10 days old. Part D warns,
and does not fail, past 913 days, because that source runs about two years behind by design. Its check
for a renamed dataset compares the period too and is narrower than "any title with Spending or Drug",
because "Medicare Part D Prescribers - by Provider and Drug" is a real dataset that is not this one.

*`--require-online`.* A source that falls back to its cache exits 5, and `fetch_all.py` exits 1 and
says NOT REFRESHED. Plain `fetch_all.py` still exits 0 with that line in its summary, because a person
without network should still be able to build. A refresh job passes `--require-online`.

*Part B: the newest quarter already started.* CMS posts a quarter's files before it starts, and the
fetcher adopted them on sight, showing a limit not yet in effect (`fetch_asp.py`, `find_quarter`). It
now takes the newest quarter that has started, and fails when no complete quarter covers today,
allowing 10 days after the quarter ends. The freshness rule no longer blames the reader's clock for a
quarter that has not started: an age below zero by more than `CLOCK_SKEW_DAYS` (1) says what it is.

*Two gates on a refresh.* `build_drugs.py` exits non-zero when more than 0.5% of a week's rows are
rejected. `tools/check_refresh.py` compares the new file with the previous one and fails below 97% of
the previous rows, above 0.5% rejected, above 20 NDCs moving 5× or more either way, or a median ratio
outside 0.9 to 1.1. Those limits rest on one three-week diff (2026-10-14 to 2026-11-04: 0.353× to 1.965×,
none at 5×, median 1.000, 176 NDCs added and 105 removed), so they are starting points. A real market
event passes with `--accept-movers`, which a person has to choose.

*A floor per source, and a tool to re-verify.* Decision 12's total of ten let a refresh pass with no
NADAC check at all, on the source that moves every week. At least 5 must now apply to the NADAC file,
5 to Part D, 3 to the Part B limits and 2 to the crosswalk. A row entry pinned to a Part B or Part D file
whose NDC has left this week's NADAC is skipped and does not count: the fact in that file did not
change, the row is gone. `tools/reverify_spotchecks.py` reads each NADAC and Part D value from the
publisher's API, a different route from the CSV the pipeline parsed, and rewrites an entry only if every
value agrees. The APIs come from the same publisher, so this catches our parsing and joining, not the
publisher's mistake. It reads Part D by pages rather than the API's filters: on 2026-11-06 a filter took most
of a minute or answered 503 on every try, while all 14,536 rows came in three pages in under a second each.
Part B has no API, so a person does those at the new quarter, and a person still
does the slower [hand check](HAND-CHECK.md).

*Timing tests use the median.* The search, parse and scan limits assert the median or the best of three
runs and report the slowest as a diagnostic. One slow run on a shared machine says nothing about the code.

*Page dates move with what the page says.* "Data changed" is the last commit touching `data/drugs.json`
and nothing else. A data page's `lastmod` is the later of that and `PAGES_REWRITTEN`, a date in
`src/build/drugpage.js` that a person moves when a change rewrites what the pages say across the
site. The press kit also follows `CITATION.cff`. Git history of the templates is no longer read: a
refactor, a test or a stylesheet fix tells a search engine nothing and tells a reader something false.
A later change that rewrites the templates must move the constant in the same change.

*Preview images keep PNG with a palette.* Each card is decoded, reduced with the median cut `tools/gif.mjs`
already has and written as an 8-bit palette PNG by `tools/png.mjs`, with no dithering and no randomness,
so the same screenshot gives the same bytes. There are at most 255 entries because the palette code
keeps the GIF's transparent index free. Measured on 26 real cards: 1.9 MB to 0.8 MB (40.5%), about 30 KB
each. Against one truecolour card: 75,636 to 30,365 bytes, 50.9 dB, and 0.059% of pixels more than 16 levels
off in any channel, with no visible change. That is roughly 180 MB of images for 5,936 cards rather
than 445 MB (scaled from those 26 cards, not a full build). Encoding adds about 60 ms per card in Node,
about 6 minutes over a full build, which fits the build job's 30 minutes. zlib level 9 is 29,521 bytes in
28.6 ms; level 7 is 30,638 bytes in 4.5 ms. Level 9 stays, since bytes are what the site is short of, and
level 7 is the first thing to change if the build gets tight. `pages.yml` fails above 900 MB, before the
upload. Decision 48's reason for PNG over JPEG still holds.

*CI.* Each Action is pinned by full commit SHA with its version in a comment, and
`.github/dependabot.yml` proposes updates monthly for Actions and npm. The required checks keep the
names `test` and `links`. `links` now checks only what this commit can break: relative links, anchors and
links into this commit's build of the site, with no `continue-on-error`, because that setting turned the
workflow green while the required check still read failure. External links move to
`.github/workflows/external-links.yml`, weekly and when the docs change. It is not a required check, and
it has no `continue-on-error` either, because a red run there is the signal and blocks nothing. Pushes
run CI on `main` only and pull request commits run as pull requests, so a commit runs once; a newer push
to a pull request cancels the run before it, and a run on `main` is never cancelled. `npm ci` stops at 3
minutes and retries once, since one install took 7 of the job's 20 minutes. The website deploys on
`workflow_run` after CI succeeds for a push to `main`, and the build checks out that exact commit, so
what deploys has passed the browser checks. It skips the deploy when a newer commit has reached `main`.
`workflow_dispatch` still deploys by hand.

*Report links stop at 5,000 characters.* A logged-out request to GitHub's new-issue form answered with a
redirect at up to 6,000 characters of title and an error from 6,500. The longest real report link is 1,929.

**Consequences.** A refresh has a written order: `fetch_all.py --require-online`, `build_drugs.py`,
`check_refresh.py`, `reverify_spotchecks.py`, `node build.js`, `node --test` with the cache present,
`showcase.mjs` into the pull request, and the hand check for a person. A real refresh no longer needs a
test edit, so a failing test after one means something. Against the 2026-11-04 data the whole suite gives
no failures. The site's pages keep their dates through code changes, so the templates can be rewritten
without telling a search engine that 6,000 pages changed, until the constant moves. Deploys start about
ten minutes later than they did, because they wait for CI. Three settings are the owner's to turn on,
because a repository file cannot: Dependabot alerts and security updates, the allowed-actions policy, and
branch protection, whose contexts stay `test` and `links`.

## 56. Corrections from the foundations review

**Context.** Recorded on 2026-11-08. A review of decisions 53 to 55 reported 31 findings, 12 by using
the page (BEH-01 to BEH-12) and 19 by reading the code and breaking its rules one at a time (R01 to
R19). Each was reproduced before it was fixed. Before this change, 38 of the new or changed browser
tests failed on the previous commit in both Chromium and WebKit. The others pin behaviour that was
already right, or that shows only in one engine or at a phone's width. The changes stay within
decisions 53 to 55. Nothing about how prices are labelled or what figures are shown changed, and the
data was not refreshed.

**Decision.**

*Back lands on the title, in view.* The page sets `history.scrollRestoration = 'manual'`. Every way back
to an entry already lands on its card's title. The browser's own restoring ran after that, smoothly
where motion is allowed, and left the focused title about a screen above the view. That was in every
engine on the way back to the default card, under either motion setting (BEH-01). Only the stamp's own
click is not scrolled, because the browser is already taking the page to its top. The cost: a reload
also opens at the top, not where the reader had scrolled to.

*The boxes follow the address wherever the focus is.* On Back, Forward or a link to the same drug at
another quantity or amount paid, the quantity box was written only when the focus was elsewhere. With
the focus in it, the figures changed and the box did not, and it stayed wrong after the reader left it
(R01, BEH-06). Now the address decides, and focus does not. A box that already says the same number
in its own words ("1.50" says 1.5, `boxSays`) is not written, so it keeps its caret. There is one
exception. When `replaceState` fails, the reader's own typing reaches this code. A box they have
emptied, or filled with what is not a number, is then left as it is, because an address with no
quantity must not fill it again. The paid box follows the address in the same way. A link's "5." or
"+5" goes into the box as "5", because a number box empties itself on those and the figures read them as 5.

*A quantity that is not a number is said, not taken as empty.* A number box holding "1e" reports its
value as "", the same as an empty box (BEH-10). The page reads the box's `validity.badInput` and stands
`QTY_UNREADABLE` in for its text. The reason then says "not a number", the box is marked invalid, and
the quantity drops out of the address. A link whose quantity is literally `unreadable` reads the same
way, which is true of it.

*What happens while the data unpacks.*
- Enter pressed in the search box before the index is ready acts when the index is ready, as decision
  54's Enter does. It no longer acts after the reader has moved elsewhere, pressed Escape or kept
  typing (BEH-03). It counts only for words the reader typed. A box that was empty may yet be filled by
  a link's unknown name, which the reader never asked to open. Once the reader is elsewhere or has
  pressed Escape, no list opens; going back to the box brings it. Decision 53's sentence about this was
  wrong and now says what Enter does (BEH-04).
- "Search is ready" is said once, in the card's status (BEH-08). A link's unknown name filled in before
  the index exists no longer tells someone who typed nothing to wait. Its results come when the index
  does.
- Focus that is already in the card when the card arrives stays there and goes to the title, in place.
  This covers the skip link and the loading line's link (BEH-02, R04). The card is `aria-busy` until
  then, and a test now checks that.
- When the data fails, focus in the search box or on a Try link goes to the message, scrolled into
  view, because those controls go with the data (BEH-09).

*Messages and the address.*
- "No drug by that name" in the search status belongs to the link. It stops once a real card opens
  (BEH-05, R14).
- A plain fragment over a message, such as `#top`, puts the message's own address back, as it already
  did for a card. A reload then opens the same thing (R16).
- A link to the drug already open, with a different note (a wrong NDC, for example), redraws the card,
  so the note comes and goes with the link (R15).
- `#NAME&qty=45` reads as a bare name with a quantity. Before, it was refused (BEH-12). Control
  characters are taken out of a name, and a name of nothing else is "That link does not name a drug",
  not empty quotes.
- A 12-digit number's guessed NDC is a guess. Opening its result no longer carries it as the reader's
  own NDC (BEH-07).

*Links inside a sentence stay inline.* A 44 px box around a link in a message pushed its line apart
(BEH-11). The link is now inline with `padding-block: calc((44px - 1em) / 2)`. That gives a 44 px target
without changing the line height. Because it does not grow its line, a link's target can overlap the
lines above and below it by a few pixels. Nothing there is clickable.

*Two search bugs found while testing.* An arrow key in the 60 to 200 ms after a keystroke went to a
list that the waiting search then replaced, and the focus was lost. The arrow now runs that search
first. A drag that selects the box's text and ends outside the search area counted as a click
outside and closed the list. A press that begins in the search area no longer does that.

*Lines that did nothing were removed.* The review found three rules no test could break. Each was
covered by another rule. `QUERY_MAX_CHARS` was applied in prefill and in the search, but `parseHash`
already bounds a link's name and the box bounds typing (A77, A78). Typing cleared the miss in the
input handler, and the status already compares the text with the miss (A46). The panel's fill on a
click on its summary stays (A27): `toggle` fires after the panel has opened, so without that fill one
frame could be painted empty.

*The refresh gate checks what it was missing.* `check_refresh.py` passed six kinds of file it exists to
stop (R05). It now also fails in these cases:
- fewer than 90% of the previous NDCs are in the new file;
- the new NADAC as-of date is missing, or older than the previous one;
- `counts.rejected` is missing (it was read as 0);
- more than 5% of the shared NDCs moved 1.5× or more either way. `--accept-movers` overrides this,
  because it is the same kind of signal as the big movers;
- a row's NADAC value in either file is not a positive, finite number. Such a row is reported, never a
  traceback (R13).

The real diff from 2026-10-14 to 2026-11-04 passes. 99.65% of its NDCs were shared, and 55 of 29,926
(0.18%) moved 1.5× or more. The limits are as much starting points as decision 55's. A file whose
units all changed, EA to ML for example, still passes, because the check does not compare units.
Whether it should is the owner's call.

*The fetchers and the re-verifier.*
- A zip whose directory reads but whose deflate stream is broken raises `zlib.error`. That is now a
  reason (exit 4), with the cached file kept (R13).
- The NADAC check in `reverify_spotchecks.py`, and the CMS catalog read, ask again on a 503 or 504, as
  Part D's pages already did (R11). Any other error is not asked again.
- `verified_via` names the result it used, `results[i]`, the newest effective date, not
  `results[0]` (R12). A dry run says "Agreed with the API", without "and rewritten".

The pipeline harness now covers every case R06 and R10 listed:
- `--require-online` on every fetcher;
- a cached NADAC week past its age limit, kept because the network failed, is NOT REFRESHED and not
  FAILED;
- the other NADAC datasets with a year in their titles;
- a renamed link for a quarter already complete, or older;
- a broken stream, new and cached;
- the re-verifier's second result, second page, a 404, a non-API distribution, `5.521440`, and an NDC
  missing from the data.

`tools/mutate_pipeline.mjs` now holds 73 rules. Each one, broken, fails the suite, 12 of them by
stopping the harness rather than at an assertion. A run takes about two minutes.

*The deploy gate fails red.* When `git ls-remote` failed, or named no commit for `main`, the gate read
that as "main has moved on". It skipped the deploy and the run stayed green (R03). It now stops with
an error, so the run can be re-run. `tests/workflows.test.js` runs the gate's own script under bash
with a stand-in `git`. It also checks the rules the workflows' comments state (R07), such as the
permissions, the deploy's dependency on the build, `persist-credentials: false` and one SHA per Action.
Broken one at a time, each of 37 workflow rules fails a test.

*Tests that could not fail now can.* The J25 test's query gave Enter nothing to open, so it passed
whatever the rule did. It now uses an exact name that has other results (R02). The browser tests now
pin the rules R08 listed. The long-name test checks the exact `clipText` output. Search timing takes
each query's best of three and requires the slowest of those to be under 50 ms (R18). One slow query
fails; one slow run does not. The search rules R09 listed have unit cases, including the doc comment's
own "sertraline 5". Five references to decision 53 that meant 55 were corrected (R17), and
`SITE_CSP`'s comment is back on its constant (R19). Each new browser test was checked by breaking its
rule. Of 36 such mutants, 35 fail a test. The one left, `&& inBox` on the Enter acted on at ready,
cannot be reached since Enter on an empty box is not kept. It stays as a statement of the rule.

**Consequences.** The address, the boxes and the figures agree in every engine, whatever has the
focus. A reload opens at the top of the page. A refresh that replaces most NDCs, steps back a week,
drops its counts or shifts part of the file stops at `check_refresh.py`, not in review. A deploy gate
that cannot reach GitHub is red. The review's other surviving mutants were outside its fix list and
were not checked again here: A33, A34, A44, A49 and A54 in the page, and C5 to C7 in the styles
(print, wide screens and the busy paid result).

## 57. The stage 2 refresh, schema /4 and freshness tiers

**Context.** Recorded on 2026-11-08. Stage 2 began with a review by pharmacists on r/pharmacy on
2026-10-21, who found that the page said more than its files support (F1 to F4, decisions 58 to 61).
The audit of 2026-11-06 found the same kind of problem in more places, and found that the data was
three weekly files behind CMS: the page used the NADAC file of 2026-10-14, while CMS's newest was the
file of 2026-11-04 (fact nadac-26), and the page described a three-week-old file as the current week's (FX-03).
Every stage 2 figure is written for the 2026-11-04 file, so the refresh comes first.

**Decision.**

*The refresh, by hand, in decision 55's order.* `fetch_all.py --require-online`, `build_drugs.py`,
`check_refresh.py` against the committed file, then `reverify_spotchecks.py`. NADAC is the
11-04-2026 file: 44 weekly As of Dates from 2026-01-07 to 2026-11-04, 30,102 rows in the newest week
(fact nadac-28), in 5,955 products (from 30,031 rows in 5,936). The FDA NDC Directory is the file of
2026-11-06. Part D (data year 2024) and the Part B limits (October 2026 quarter) did not change on the
server. `check_refresh.py` passed every check: 176 NDCs new, 105 gone, 29,926 shared, median new/old
1.000, none at 5 times or more. The weekly file replaces the whole list (fact nadac-14), so the build
keeps the newest As of Date, as decision 1 says. Decision 12 holds: `reverify_spotchecks.py --all`
re-read 24 entries live from the government APIs (16 NADAC, 8 Part D) and they agreed. The negotiated
price file and the fee table have no API, so their ten entries were read by hand from the source files
by a route that does not go through the builder. There are now 71 spot checks, with a floor of 3 for
each of the two new sources. The weekly refresh workflow stays out of this stage.

*Schema openbill.drugs/4.* One bump for every new table: `row.mfp` and `mfp_without_nadac` (decision
60), `medicaid_dispensing_fees` (decision 61), `row.nadac_history` (decision 65),
`part_d_names[k].makers` (decision 66), `fda_names` (decision 67), and `row.part_d_unmatched` and
`row.part_b_unmatched` (decision 68), with their counts and source fields. Every number in them is a
provenance record. This build holds 99,610 records, all `filed`, and `data/drugs.json` is about
75.5 MB. Python still copies filed numbers and computes no median, spread or estimate.

*Freshness says how old, in two steps.* The masthead names the file ("NADAC file of 2026-11-04"),
never "this week". A NADAC file is `stale` after 14 days and `out of date` after 60, with a line that
says not to rely on the price (owner call 8, decision 69). The negotiated price file is stale after 92
days and the fee table after 183, because CMS updates them less often (facts mfp-37, mcd-14).

*The showcase stays.* Decision 45's reasons still hold on the new file: one pack total, a Part D
figure and one comparison that is not extreme. Aripiprazole 10 mg, 30 tablets: average invoice price
$3.56, Medicare Part D gross cost for 2024 $46.50, 13.1 times, `estimated`; NADAC + median Medicaid fee
$14.06. `tools/showcase.mjs` prints these for the refresh pull request, and `tests/readme.test.js`
holds the README to them whenever the README claims this data's NADAC file (FX-13).

**Sources.** nadac-14, nadac-26 ([NADAC methodology](https://www.medicaid.gov/medicaid-chip-program-information/by-topics/prescription-drugs/ful-nadac-downloads/nadacmethodology.pdf),
[data.medicaid.gov catalog](https://data.medicaid.gov/api/1/metastore/schemas/dataset/items?show-reference-ids=false));
nadac-28 ([NADAC 2026 datastore](https://data.medicaid.gov/api/1/datastore/query/fbb83258-11c7-47f5-8b18-5f8e79f7e704/0));
mfp-37 ([the 2026-11-02 file](https://www.cms.gov/files/zip/cms-negotiation-program-selected-drug-list-maximum-fair-price-data-file-20261102.zip));
mcd-14 ([State Prescription Drug Resources](https://www.medicaid.gov/medicaid/prescription-drugs/state-prescription-drug-resources)).
Credit: the r/pharmacy review, and the audit that followed it.

**Consequences.** Every count in the docs, methodology.html and DATA-QUALITY.md is of the
2026-11-04 build. A refresh still needs a person; until the workflow exists, the page goes stale
after 14 days and says so. Decisions 12 and 45 are amended.

## 58. NADAC is called the average invoice price (F1)

**Context.** The card's label for NADAC said it was the amount a pharmacy paid for the drug.
Pharmacists on r/pharmacy pointed out that NADAC is not that. It is a survey average of retail
pharmacies' invoice prices (facts nadac-01, nadac-25). Discounts and rebates that do not show on the
invoice line are left out (nadac-04), though a discount printed on the line is counted (nadac-05).
Because it is an average, some pharmacies buy below it and some above it (nadac-20). The owner approved
the change on 2026-10-21.

**Decision.** One name, everywhere: "Average invoice price (NADAC)", from one constant in
`src/core/words.js` that the card, the drug pages, the preview images, the press kit and the clip all
use. The card's hero note says it is from a CMS survey of retail pharmacies and that off-invoice
discounts are left out; the panel adds that it is an average. methodology.html says what the survey
is and what it leaves out, from the same facts. The old phrases, and every other sentence that said a
pharmacy paid a NADAC figure, are gone from reader-facing text, and tests check the README,
methodology.html, DATA-QUALITY.md and the wording module for them.

**Sources.** nadac-01, nadac-04 ([NADAC methodology](https://www.medicaid.gov/medicaid-chip-program-information/by-topics/prescription-drugs/ful-nadac-downloads/nadacmethodology.pdf));
nadac-05, nadac-20 ([NADAC overview](https://www.medicaid.gov/medicaid/prescription-drugs/downloads/retail-price-survey/nadac-overview-operations.pdf));
nadac-25 ([Retail Price Survey](https://www.medicaid.gov/medicaid/prescription-drugs/retail-price-survey)).
Credit: the r/pharmacy review (F1).

**Consequences.** The figure is described by what it measures, not by who pays it. The NADAC rule ids
and anchors did not change.

## 59. How the two compare, and who keeps the difference (F2)

**Context.** The card called Medicare's figure divided by NADAC "the spread" and stated it as a
multiple with no years. Pharmacists on r/pharmacy read it as a markup someone keeps. It is not. Part
D's figure is gross drug cost: ingredient cost, the dispensing fee and sales tax (fact pd-01), plan
and patient payments together (pd-02), before rebates CMS may not publish (pd-03). NADAC leaves out
off-invoice discounts and rebates (nadac-04). HHS's Office of Inspector General found plans' payments
to pharmacies at the counter above NADAC on its 2023 sample (pd-08), warned that those figures leave
out later adjustments (pd-10), and said the full effect of vertical integration is unknown (pd-11).
From 2027 plans must report pharmacy fees to CMS (pd-12).

**Decision.** The label is "How the two compare". The sentence names both figures, both years and
"times"; "13.1×" appears only as the hero value, in arithmetic and in the issue link. Every comparison
is `estimated`. methodology.html has a section, "Who keeps the difference" (`#who-keeps`), saying that
the gap does not show anyone's profit and that no public file says how it is split among the pharmacy,
the plan and its PBM, with the OIG figures and their limits. A wholesaler is not named in that list,
because its margin is inside the invoice price, not in the gap (owner call 17). The RULES id `spread`
and the `#spread` anchor stay, so old links work.

**Sources.** pd-01, pd-02, pd-03 ([Part D Spending by Drug methodology](https://data.cms.gov/sites/default/files/2026-06/d7e0a571-9d08-40ec-8278-1b2300f59424/DSD_PTD_RY26_20260603_Methodology_WDDSE_508.pdf));
nadac-04 ([NADAC methodology](https://www.medicaid.gov/medicaid-chip-program-information/by-topics/prescription-drugs/ful-nadac-downloads/nadacmethodology.pdf));
pd-08, pd-10, pd-11, pd-12 ([OIG, OEI-BL-24-00240](https://oig.hhs.gov/documents/evaluation/11667/OEI-BL-24-00240.pdf)).
Credit: the r/pharmacy review (F2).

**Consequences.** On this build, 19,047 Part D and 663 Part B comparisons, every one `estimated`. A
comparison says what it is and what it is not; it never says who kept a difference.

## 60. Medicare negotiated prices, by NDC-9, with no multiple (F3)

*Amended by [decision 80](#80-negotiated-prices-for-2028-from-the-cms-file-of-2026-11-25): CMS's file of 2026-11-25 prices the drugs selected for 2028, and each price after the next is shown the same way, as a future price.*

**Context.** Medicare's negotiated prices (CMS's maximum fair prices) are in force for ten drugs in
2026 and 21 from January 1, 2027 (fact mfp-08). CMS publishes them as a zip with a 30-day price and a
per-unit price for each NDC-9 (mfp-01, mfp-02) and tells the supply chain to apply the NDC-9 per-unit
price (mfp-25, mfp-33). The r/pharmacy review asked for them on the card.

**Decision.**

*Data.* `tools/fetch_mfp.py` reads the file of 2026-11-02. A row that ends before it starts is void and
ignored (mfp-28, mfp-38): 70 of the file's 556 rows. A price joins a NADAC row only through that row's
own NDC-9, never every NDC of a product. 189 NADAC rows carry the prices of 120 of the file's 210
NDC-9s, in 123 products; the 90 NDC-9s with no NADAC row are kept in `mfp_without_nadac` with their
reason (48 drugs NADAC does not list, 42 NDC-9s of a drug NADAC lists under another NDC-9). IPAY 2028
rows have no price yet (mfp-30, mfp-13), and the file states no licence (mfp-46).

*The card.* The price in force on the date (today on the card, the NADAC file's date on the static
pages) is "Medicare negotiated price, {year}": per unit to six decimals, as CMS files it, and times the
quantity. It leads the Medicare figure only when every NDC on the card has a price in force; otherwise
it is an alternate in the panel and Part D leads as before. On 2026-11-04, 76 NDCs have one, in 39
products, and 37 cards lead with it. CMS's 30-day figure is shown only as CMS's own number, never as a
package price (mfp-06). "Maximum fair price" is named once in the panel and in methodology.html, not on
the card front (owner call 10).

*No multiple against it* (owner call 5). The maker can make the price available by a refund after the
fill (mfp-18, mfp-20), which NADAC does not see (nadac-04), so a lower negotiated price does not show a
loss and a multiple either way would mislead. The panel says how a pharmacy is paid for the drug, from
CMS's guidance and FAQ (mfp-15 to mfp-24, mfp-39 to mfp-44).

*Eliquis 5 mg, 60 tablets*, the hand check: NADAC $331.29; negotiated price $248.70 ($4.145072 a
tablet, mfp-35), $4.257193 from 2027-01-01 (mfp-36); Part D's 2024 gross cost $578.22 as the alternate.

**Sources.** mfp-01, mfp-08 ([Selected drugs and negotiated prices](https://www.cms.gov/initiatives/medicare-prescription-drug-affordability/overview/medicare-drug-price-negotiation-program/selected-drugs-negotiated-prices));
mfp-02, mfp-06, mfp-28, mfp-30, mfp-35, mfp-36, mfp-38 ([the 2026-11-02 file](https://www.cms.gov/files/zip/cms-negotiation-program-selected-drug-list-maximum-fair-price-data-file-20261102.zip));
mfp-13, mfp-15, mfp-18, mfp-25, mfp-33 ([IPAY 2028 final guidance](https://www.cms.gov/files/document/ipay-2028-final-guidance.pdf));
mfp-20 ([MTF fact sheet](https://www.cms.gov/files/document/pharmacy-dispensing-entity-mtf-fact-sheet.pdf));
mfp-39 ([MTF FAQ](https://www.cms.gov/files/document/medicare-transaction-facilitator-pharmacies-other-dispensing-entities-frequently-asked-questions.pdf-0)).
Credit: the r/pharmacy review (F3).

**Consequences.** The reference order of decision 18 gains a first step. A negotiated price never
gets a multiple, a paid difference or a NADAC + median Medicaid fee comparison. The IPAY 2028 prices,
due by 2026-11-30, need a refresh of this file.

## 61. NADAC plus the median state Medicaid dispensing fee, in place of decision 39's estimate

**Context.** Decision 39 added NADAC with a markup and a flat fee, modelled on one company's published
pricing, and it was easy to read as a cash price. The r/pharmacy review objected, and the owner
approved the replacement on 2026-10-21. OpenBill copies, stores and shows no price from any cash-price
company or pharmacy site. State Medicaid programs publish one public figure that fits: the professional
dispensing fee, paid each time a drug is dispensed (fact mcd-20), in CMS's quarterly table (mcd-14).

**Decision.**

*The figure.* "NADAC + median Medicaid fee": the NADAC total for the amount shown, rounded half-up to
the cent, plus $10.50 once per fill. Always `estimated`, never called a cash price, and nothing is
compared with it as a multiple, because it is built from NADAC. `medicaidFeeMedian()` and
`medicaidFormula()` in `src/core/rules.js` compute it, and Python computes nothing.

*The median* (owner call 2). The table has 53 entries (mcd-01). The set is the 50 states and DC; Guam
and Puerto Rico are left out as territories, and Texas because it gives its fee only as a formula with
no dollar values (mcd-10, mcd-22), which leaves 50 fees. Where a state sets tiers, its lowest standard
tier. The median is $10.50 (mcd-25), a fee Kansas, South Carolina and South Dakota each set exactly; 27
fees are $10.50 or less and 26 are $10.50 or more. Lowest tiers run from $8.30 (Ohio) to $12.83
(Montana), and higher tiers reach $22.17 (Alaska, mcd-26). Illinois and Colorado pay their lowest
tier to most pharmacies (mcd-32, mcd-33).

*What it is not.* Not what Medicaid pays: each state sets its own rule for the drug's cost, often the
lowest of several figures (mcd-09), and the table describes fee-for-service terms, not what managed
care plans pay (mcd-16, mcd-19). Not a Medicare or insurance price. Not a quote.

*Withheld on a placeholder quantity* (owner call 12, decision 63): the fee is per fill, so 1 unit plus
$10.50 would mislead. At each product's starting quantity, 4,785 of 5,955 products have the estimate
and 1,170 hold it back. The showcase: $3.56 + $10.50 = $14.06.

**Sources.** mcd-01, mcd-09, mcd-10, mcd-22, mcd-25, mcd-26, mcd-32, mcd-33 ([the table, quarter ending September 2026](https://www.medicaid.gov/medicaid-prescription-reimbursement-quarter-ending-sep-2026.pdf));
mcd-14, mcd-16 ([State Prescription Drug Resources](https://www.medicaid.gov/medicaid/prescription-drugs/state-prescription-drug-resources));
mcd-19 ([CMS FAQ, July 2016](https://www.medicaid.gov/federal-policy-guidance/downloads/faq070616.pdf));
mcd-20 ([42 CFR 447.502](https://www.ecfr.gov/current/title-42/section-447.502)).
Credit: the r/pharmacy review (F4).

**Consequences.** Decision 39 is superseded; its constants, caveats and methodology section are gone,
and links to its methodology section now go to `#medicaid-fee-estimate`. The paid comparison has no line against this
figure (owner call 6). A new quarter's table needs a new transcription, checked by hand.

## 62. One name per Medicare figure, and every Part B comparison estimated (FX-06)

**Context.** The Medicare labels said the figures were Medicare's payments. Part D's figure is gross drug cost
per dosage unit, plan and patient together, before rebates, one average across every strength and
form of a name (facts pd-01 to pd-04, pd-20). Part B's is a payment limit, ASP plus 6% for most drugs
(pb-01), that includes the patient's coinsurance (pb-16), and ASP is net of many price concessions
that NADAC leaves out (pb-02). Part B covers insulin only with a covered pump, not pens (pb-18, pb-19,
pb-20).

**Decision.** "Medicare Part D gross cost, {year}" and "Medicare Part B payment limit", from the same
wording module as decision 58, with notes that say what each includes. Every Part B comparison is
`estimated`, single labeler or not, with a reason citing CMS's overview. A pen under the pump-insulin
code gets no Part B figure. "Medicare's price is not your price." follows every Medicare figure on
every screen.

**Sources.** pd-01 to pd-04, pd-20 ([Part D methodology](https://data.cms.gov/sites/default/files/2026-06/d7e0a571-9d08-40ec-8278-1b2300f59424/DSD_PTD_RY26_20260603_Methodology_WDDSE_508.pdf));
pb-01, pb-02 ([Part B payment limits overview](https://www.cms.gov/files/document/part-b-drug-payment-limits-overview.pdf));
pb-16 ([Claims manual, chapter 17](https://www.cms.gov/Regulations-and-Guidance/Guidance/Manuals/downloads/clm104c17.pdf));
pb-18 ([ASP pricing files](https://www.cms.gov/medicare/payment/part-b-drugs/asp-pricing-files));
pb-19, pb-20 ([Medicare and insulin](https://www.medicare.gov/coverage/insulin)).
Credit: the r/pharmacy review, whose F1 and F2 this completes.

**Consequences.** Decision 19's derived Part B spread is gone; the panel still says whether a code is
shared. Labels cannot drift between the card, the drug pages and the press kit.

## 63. A placeholder quantity shows no multiple, no estimate and no paid difference (FX-01)

*Amended by [decision 94](#94-owner-call-medicaids-average-fill-n4): a placeholder whose product has Medicaid's average fill starts at the fill instead, held in the same way (no multiple, no estimate, no paid difference) until the reader taps or types an amount.*

**Context.** A product with nothing to say how much one package holds started at 1 (decision 23), and
the card then computed a paid multiple and an estimate against that 1 and called it "this pack": a
reader who typed $400 for an inhaler saw 128 times where the real 60 doses give about 2 times.

**Decision.** That 1 is a placeholder. The card says so, shows the price for 1 unit, and shows no
multiple (Medicare's per-unit comparison included, owner call 14), no NADAC + median Medicaid fee
estimate (owner call 12) and no paid difference until the reader sets the amount on the label; the
line asks for it in the card's unit (owner call 13). `defaultQuantity` says whether the start is a
package FDA describes (`is_package`), and "this pack" is used only then. An ML or GM product starting
at one FDA amount offers that amount as a chip. The paid comparison is a difference in dollars from
unrounded totals, against NADAC only, for the stated quantity ("For 30 tablets, $12.00 is $8.44 more
than the average invoice price ($3.56)."), and on the starting number of 30 it asks whether that is how
many the reader got. A total under one cent shows per-unit figures, not a multiple.

On this build 1,170 products start on a placeholder (658 per EA, 284 per ML, 216 per GM, 12 mixed). No
card shows a multiple on one, and the paid difference is held on all of them; DATA-QUALITY.md holds
both as floors. No fact id: this is arithmetic on the quantity, not a source's claim. Credit: the
r/pharmacy review raised the multiples; the audit found these.

**Consequences.** Decisions 23, 40, 48 and 49 are amended. The reader always sees the price per unit;
a total waits for their amount.

## 64. A product starts at FDA's package count when it is under 30 (FX-02)

*Amended by [decision 94](#94-owner-call-medicaids-average-fill-n4): an oral solid that starts at FDA's count also shows Medicaid's average fill on a line; the fill never changes its start.*

**Context.** Oral solids started at 30 even when FDA lists a package of 1, 4 or 20, so a one-dose
antiviral opened at 30 doses and its paid comparison read 97% less.

**Decision.** When every NDC of the product that FDA's NDC Directory lists gives the same count in one
package, and that count is under 30, the card starts there ("FDA lists N tablets in one package") and
offers it first, before 30, 60 and 90. 229 products start this way (owner call 3; 198 if every NDC of
the product had to be listed). The one-month-supply sentence stays only where 30 is the start. No fact
id: FDA's package descriptions are the source. Credit: the audit; the r/pharmacy review's point about
quantities.

**Consequences.** Decisions 23, 48 and 49 are amended. A reader can still tap 30.

## 65. NADAC that moved threefold this year is not compared (FX-04)

**Context.** The comparison divides a 2024 Part D average by a 2026 NADAC. Where NADAC moved a long
way since, the multiple says nothing: a pen read 3.6 times where the same year gives about 1. CMS
links swings in generic rates to how many pharmacies answer the survey (fact nadac-29), and the cached
yearly NADAC file has every week of 2026 (nadac-28, od-06).

**Decision.** Every Part D sentence names both years. `row.nadac_history` keeps each row's lowest and
highest NADAC of the year, and the weekly series for the 76 NADAC descriptions whose lower median
could move 3 times. When any NDC, or the product's weekly lower median, moved 3 times or more across the
2026 weekly files (owner call 4), the hero says "Not compared", with the reason; the multiple is in
Sources and method only (owner call 11). 34 products are flagged, 160 rows moved 3 times or more.

With the quantity set, 13 of the 34 show this form. The others: 9 have no Medicare figure, 4 lead with
a negotiated price, 1 has a Part B figure, 1 is name-wide (decision 66), and 6 show the extreme-gap
headline with its multiple, because the extreme form is decided first (decision 25). Whether the time
gap should also withhold an extreme multiple is left to the owner.

**Sources.** nadac-28 ([NADAC 2026 datastore](https://data.medicaid.gov/api/1/datastore/query/fbb83258-11c7-47f5-8b18-5f8e79f7e704/0));
nadac-29, od-06 ([NADAC methodology](https://www.medicaid.gov/medicaid-chip-program-information/by-topics/prescription-drugs/ful-nadac-downloads/nadacmethodology.pdf)).
Credit: the audit; the r/pharmacy review's point that the figures are from different years.

**Consequences.** Only the 2026 file is read, so a price that moved in 2025 is not caught; that is
why every sentence also names both years.

## 66. A Part D average that does not fit the name's products is not compared (FX-05)

**Context.** Part D gives one per-unit average for a name, across every strength, form and maker,
weighted by claims (facts pd-04, pd-14, pd-17). One average made Austedo XR 6 mg read 2.7 times and
48 mg 55% less, and a `*` name mixes routes (pd-18). Decision 34's caveat looked at one side only.

**Decision.** `build_drugs.py` keeps CMS's per-maker rows (`part_d_names[k].makers`). The core tests
each name three ways (owner call 1): its products read in opposite directions against the one average
(above 1.05 and below 0.95), their median NADACs are 3 times or more apart, or the average is 1.5 times
or more the claims-median maker's. A flagged name's cards show "Not compared", both figures and the
name-wide reason; the multiple is in Sources and method only. Few claims alone withhold nothing: a
name with fewer than 100 claims that passes the tests keeps its multiple, with a line saying how few,
and a flagged one gets the same line (owner call 7). The extreme form is decided first (decision 25),
so an extreme gap under a flagged name keeps its multiple and the extreme headline: with the quantity
set, 69 of the 97 extreme Part D cards are under a flagged name. Whether the name-wide tests should
also withhold an extreme multiple is left to the owner, as for the time gap (decision 65).

On this build 267 of 1,490 tested names are flagged (223 by direction first, 36 by product medians, 8
by the maker test), over 1,052 products and 7,500 of 19,119 rows; 978 cards show the name-wide form with
the quantity set. The spec measured 255 names, 985 products and 7,248 rows before the join changes of
decision 68 added names and rows; 1,392 of the 1,395 names it measured agree.

**Sources.** pd-04, pd-17 ([Part D methodology](https://data.cms.gov/sites/default/files/2026-06/d7e0a571-9d08-40ec-8278-1b2300f59424/DSD_PTD_RY26_20260603_Methodology_WDDSE_508.pdf));
pd-14, pd-18 ([Part D data dictionary](https://data.cms.gov/sites/default/files/2026-06/Medicare%20Part%20D%20Spending%20by%20Drug%20Data%20Dictionary%2020260603_508.pdf)).
Credit: the r/pharmacy review, which asked what one average can say about one strength.

**Consequences.** Decisions 34 and 36 are amended: decision 36 still binds, and majority-route rows
keep the `*` average, but these tests can withhold its multiple. The `#part-d-name-outlier` section of
methodology.html is replaced by `#name-wide-average`.

## 67. Brand names search through FDA's names; a missing drug is said to be missing (FX-09)

**Context.** NADAC prices most brands only under the generic name, so a search for a common brand
found nothing, or suggested a different medicine with a similar spelling.

**Decision.** `fda_names` carries FDA's prescription proprietary names with the nonproprietary names
FDA lists under each (4,032). A brand NADAC does not price under its own name lists the generic's
products, says so, and Enter never opens one; the generic's price is never presented as the brand's. A
drug no NADAC product has is named as missing, with a line when a negotiated price is in force for it.
Suggestions say what they are, and a different medicine is labelled as one. Decision 54's ranking is
unchanged. No fact id: the source is FDA's [NDC Directory](https://www.fda.gov/drugs/drug-approvals-and-databases/national-drug-code-directory).
Credit: the audit; the r/pharmacy review's searches.

**Consequences.** The page grows by the size of the name table. A brand still never shows a figure
that is not its own.

## 68. Part D join changes, and a reason on every row without a Medicare figure (FX-11)

*Amended by [decision 75](#75-a-drug-name-with-no-row-in-part-ds-file-does-not-say-why-cms-left-it-out): the line for a name with no Part D row no longer says the drug is OTC or has few claims.*

**Context.** Join defects left top drugs with no Medicare figure, and 2,579 cards shared one
448-character paragraph listing every reason.

**Decision.** Six join changes, each run alone on the earlier rules so a build prints what it gains
and loses, and each hand-checked once in the spot checks (decision 12): a unit count that leaves out
units priced only after the data year (+17 rows), FDA's release check by substance (+135), the row
whose generic name is exactly FDA's (+402, refused where FDA's name cannot tell CMS's rows apart, for
meloxicam capsules, fentanyl citrate vials, zoledronic acid 5 mg/100 mL and Solu-Cortef vials), a
trade-name release marker (+125), CMS's cut generic names (+12), and presentation words, withheld when
the joined NADAC values differ 1.5 times or more (+49). An OTC row with no FDA record no longer skips
the monograph check (-1). Together +740 rows and -37: Part D joins 19,902 of 30,102 rows (66.1%) to
1,557 names, from 19,199 and 1,456. OTC drugs and names with fewer than 11 claims are not in CMS's file
(pd-05).

Each row without a Part D figure carries its own reason code (`row.part_d_unmatched`, three of them
new), and each row without Part B its own. A card says the reason most of its NDCs share, in one line,
with the detail in the panel. On this build 2,513 cards have no Medicare figure and every one gives its
reason; 11 of those lines run past the length cap. `counts.part_d_top` lists the 100 Part D names by
claims and by spending: 80 of the first and 60 of the second have NADAC rows joined, and the 20
unjoined top names are on a reviewed list with their reasons.

**Sources.** pd-05 ([Part D methodology](https://data.cms.gov/sites/default/files/2026-06/d7e0a571-9d08-40ec-8278-1b2300f59424/DSD_PTD_RY26_20260603_Methodology_WDDSE_508.pdf)).
Credit: the audit, and the r/pharmacy review's question why common drugs had no Medicare figure.

**Consequences.** Decisions 24 and 47 are amended. A join change needs its own hand check before it
lands.

## 69. The owner's calls in stage 2: the defaults and their alternatives

**Context.** The wording spec of 2026-11-08 left 20 questions to the owner, each with a default. Stage
2 ships the defaults so the page is consistent; each is the owner's to change, and changing one is a
new decision that amends this one.

**Decision.** These defaults, as built:

| # | Call | Default in this build | Alternatives |
|---|---|---|---|
| 1 | Name-wide Part D test (FX-05) | opposite directions, product medians 3× apart, or the average 1.5× the claims-median maker's: 267 names | a 2× product-median trigger (about half of all Part D rows); the maker test alone |
| 2 | Fee set and tier (F4) | 50 states and DC, Texas and the territories out, lowest standard tier: $10.50 | highest tiers, $10.755; all 52 entries with a figure, $10.495 (low) or $10.71 (high) |
| 3 | FDA count start (FX-02) | every FDA-listed NDC gives one count under 30: 229 products | every NDC of the product must be listed: 198 |
| 4 | Time-gap trigger (FX-04) | any NDC or the weekly lower median moved 3× in the 2026 files: 34 products | another factor; a longer span of files |
| 5 | Multiple against a negotiated price | none, on any card | show it |
| 6 | Paid comparison | dollar difference against NADAC only | a multiple; a line against the fee estimate |
| 7 | Few Part D claims | under 100 claims, a caveat, multiple kept | withhold the multiple |
| 8 | Freshness | `stale` after 14 days, `out of date` after 60 | other words or thresholds |
| 9 | Dates | ISO, except the Part B quarter ("Oct 1 to Dec 31, 2026") | ISO everywhere |
| 10 | "Maximum fair price" | off the card front; once in the panel and methodology | on the card |
| 11 | Suppressed multiples | "Not compared" in the hero, the multiple in Sources and method only | the multiple beside the headline |
| 12 | Fee estimate on a placeholder | withheld | shown for 1 unit |
| 13 | Placeholder sentence | "Enter the amount on your label, in {unit}, to compare." | the audit's wording |
| 14 | Placeholder scope | every multiple withheld, per-unit included | keep the per-unit multiple |
| 15 | Pump-cartridge products | the negotiated price leads; Part B's pump limit is an alternate | Part B leads |
| 16 | Static meta without a Medicare figure | no Medicare line | the line anyway |
| 17 | A wholesaler in the who-keeps line | left out | named |
| 18 | Intro sentence | below the card, at the top of the About block | above the search box |
| 19 | Preview images | no multiple; a fee-estimate row | the comparison row |
| 20 | High-tier median in the panel | "$10.76 (exactly $10.755)" | $10.76 alone |

Credit: the r/pharmacy review, whose points these defaults answer.

**Consequences.** The page states each default as fact today. An owner change moves numbers the docs
quote (decisions 61 to 66, methodology.html, DATA-QUALITY.md), so it lands with a rebuild.

## 70. The card shows the two prices, then how they compare, then the fee estimate

**Context.** Stage 2 added a third figure to the card: NADAC plus the median Medicaid dispensing fee
(decision 61). The card has to show the two prices, the comparison and its notes on a 360×780 phone
screen without scrolling.

**Decision.** The order is the two prices, then "How the two compare", then the fee estimate. The hero
notes stay. At 360×780 the notes end at 750 px (688 px on desktop). Every order that put the fee
estimate first ran past the bottom of the screen: 970, 897 and 862 px. If a later change pushes the
notes past the fold, `HERO_NOTES = false` in `src/app/app.js` hides them.

**Consequences.** The comparison sits next to the two figures it compares, and the fee estimate
comes after it. The press page's screenshots end above the fee estimate (decision 73).

## 71. Drug pages link the fee estimate's method instead of repeating it

**Context.** Every static drug page repeated the panel's paragraph on the fee estimate. With it, the
median share of text a page has in common with the others was 0.154, under the 0.17 floor in
`tests/site.test.js`.

**Decision.** A drug page's fee estimate paragraph links `methodology.html#medicaid-fee-estimate` in
place of the panel paragraph. The median share is then 0.194. The negotiated price links its own
source (`#source-mfp`).

**Consequences.** The method is written once, in methodology.html. Each drug page keeps its own
figures and its own formula.

## 72. A drug page's questions do not repeat the comparison

**Context.** One answer in a drug page's questions repeated a sentence the card's comparison already
says, for example on CELLCEPT.

**Decision.** An answer leaves out the sentences the card's comparison already gives.

**Consequences.** Amends [decision 52](#52-drug-pages-link-the-explanations-they-share-and-add-their-own-comparisons):
the questions answer only what the page does not already say, now including the stage 2 comparison
lines.

## 73. Picture alt text describes only what the picture shows

*Amended by [decision 83](#83-stage-3-stage-2s-leftovers-fx-12s-low-items-and-two-owner-calls): the README's screenshot alt text is held to the same rule; it ends at the comparison, in words.*

**Context.** The press page's screenshots and the reveal clip end above the fee estimate
(decision 70), but their alt text named it.

**Decision.** Alt text describes only what is drawn. The clip's and the screenshots' alt text leave
the fee estimate out, give the comparison in words ("13.1 times") and end with "Medicare's price is
not your price." The press page's negotiated-price example names FDA's brand in title case ("Eliquis
5 mg").

**Consequences.** Amends [decision 51](#51-launch-assets-a-press-kit-and-a-reveal-clip-built-on-every-deploy)
for the clip's alt text. A screen reader hears what a sighted reader sees.

## 74. Owner call: generic names in drug page titles under the 70-character limit

**Context.** The wording spec allows a drug page's title to add " | OpenBill" and the generic name
only when the title still fits in 70 characters (SEO-7).

**Decision.** This build follows the spec, as a default for the owner to confirm. On the 2026-11-04
build no title carries the generic name (1,972 titles could have one), " | OpenBill" fits on 129
titles (647 before stage 2), and 2,894 titles are over 70 characters (2,086 before).

**Alternatives.** Raise the limit, or let the generic name go in before " | OpenBill".

**Consequences.** Titles give the NADAC name without the generic name. Changing the rule is a new
decision and a site rebuild.

## 75. A drug name with no row in Part D's file does not say why CMS left it out

*Amended by [decision 91](#91-part-d-names-cms-cut-at-30-characters): a name CMS cut at 30
characters is now matched; the line's words stay.*

**Context.** `reason.partd.no_row` said Part D's file has no row under the name and that the file
leaves out over-the-counter drugs and drugs with fewer than 11 claims. The stage 2 review (claims
F-B) found 17 products where CMS does have a row, filed under a name CMS cut at 30 characters
(`Brnd_Name` and `Gnrc_Name` are at most 30 characters, 31 with CMS's `*`; 549 names are exactly
30). AMOX-CLAV is one: its rows have thousands to millions of claims. These are not OTC drugs and
are not rare.

**Decision.** The line now reads: "We found no row under this name in Medicare Part D's {pd_year}
file. CMS shortens some long names, and leaves out drugs with under 11 claims." (pd-05). It says what
OpenBill found, and no longer says which reason applies. On the 2026-11-04 build 319 cards give it.
Matching CMS's cut names would be a new join change. It needs its own hand check (decision 68), so
it is left for a later stage.

**Sources.** pd-05 ([Part D methodology](https://data.cms.gov/sites/default/files/2026-06/d7e0a571-9d08-40ec-8278-1b2300f59424/DSD_PTD_RY26_20260603_Methodology_WDDSE_508.pdf)).
Credit: the stage 2 review (claims F-B).

**Consequences.** Amends [decision 68](#68-part-d-join-changes-and-a-reason-on-every-row-without-a-medicare-figure-fx-11)
for this one line. The wording differs from the spec's `reason.partd.no_row`, as decision 77 lists.

## 76. NADAC explanation code 2 is shown as filed, not as carried forward

**Context.** The builder took the meaning of NADAC's explanation codes from an old CMS list. Code 2
was described as "the latest survey was within 2%", and the builder counted code 2 as carried forward.
CMS's current definitions say code 2 is not currently used (nadac-17). The 2% meaning was out of date
(nadac-18), and CMS removed it from 2024-04-17 (nadac-19). Code 4 is the carried-forward code
(nadac-16).

**Decision.** Codes 1 and 2 take CMS's current text. Only code 4 is carried forward
(`CARRIED_FORWARD = {"4"}` in `tools/build_drugs.py`, `NADAC_CARRIED_FORWARD_CODES` in
`src/core/sources.js`). A code 2 row is shown as filed, with the code as CMS lists it. On the
2026-11-04 build 795 rows are carried forward (851 before). 56 rows carry code 2, and none of them is
carried forward.

**Sources.** nadac-16 to nadac-19 (CMS's NADAC explanation codes).
Credit: the stage 2 review (claims F-A).

**Consequences.** `data/drugs.json` was rebuilt, and two builds from the same inputs give the same
sha256. The carried-forward counts in DATA_SOURCES.md, ARCHITECTURE.md and HAND-CHECK.md changed.

## 77. Where the stage 2 review moved the wording away from the spec

**Context.** The wording spec of 2026-11-08 is binding (decision 69). The stage 2 review found places
where the spec's words were wrong or missing for real cards. This decision lists each change, so the
owner can confirm or replace it.

**Decision.** These slots are in `src/core/words.js` and not in the spec, or differ from it:

| Slot | Why | Cards on 2026-11-04 |
|---|---|---|
| `compare.f2.partb` (new) | `compare.f2` named the plan and its PBM on Part B cards. Part B pays the provider, and no plan or PBM sits between them (pb-12). The rebates line is left off Part B cards (claims F-F). | 28 at the starting quantity |
| `panel.f2.partb` (reworded) | Same reason. It now says Part B pays the lesser of the charge and the limit, and that ASP is on a different basis from NADAC (claims F-F). | every Part B card with a multiple |
| `note.f4.otc` (new) | The $10.50 median is of prescription dispensing fees, and the fee table leaves out OTC fees, which can be lower (Minnesota's is $3.65). The fee estimate on an OTC product says so (claims F-L). **Owner call.** Default: show the estimate with this line. Alternative: withhold the estimate on OTC products. | 962 of the 1,209 products with an OTC NDC (the other 247 are placeholders) |
| `qty.kicker.package.inner`, `qty.phrase.inner`, `qty.reason.fda_amount.inner`, `qty.reason.fda_amount.inner.mixed`, `qty.chip.fda.inner`, `qty.chip.fda.inner.aria` (new) | On wholesale cases and multi-packs, the card said one inner unit was "one package". It now names the unit: "For 1 carton: 60 grams" (claims F-E). | 92 products: 79 with one count, 13 with packs that differ |
| `reason.ndc.none` (new) | Sources and method gave a hard-coded sentence for an NDC with no Medicare figure. It now gives the Part D and Part B reasons in one slot (claims F-K). | each NDC with no Medicare figure |
| `reason.partd.no_row` (reworded) | Decision 75. | 319 |

The FDA package chip's accessible name now starts with its visible text, for example "1 (FDA package):
1 tablet, one package as FDA lists it" (S2C-13, WCAG 2.5.3).

**Sources.** pb-12, mcd-14, nadac-16 to nadac-19, pd-05.
Credit: the stage 2 review.

**Consequences.** `tests/words.test.js` holds each new slot to a sample and a length cap, and each
slot's comment names its facts. A change to the spec that covers these cases replaces this table.

## 78. Owner call: a load budget for the page

*Amended by [decision 93](#93-owner-call-the-pages-gzip-budget-after-n7): the gzip budget is
1,122,932 bytes, plus 5%; the phone bounds are unchanged.*

*Amended by [decision 81](#81-the-final-stage-2-review-a-negotiated-price-starts-at-the-readers-midnight): WebKit reads the block as it arrives too, in these checks; the fallback tests run in every engine that does, and CI also checks the sha256 comparison and the slices.*

**Context.** The stage 2 review (behaviour F-B) measured the page on a phone profile with 6× CPU
slowdown and slow 4G. The time to the first card went from 8,634 ms at ada6232 to 12,056 ms. The
page as served grew from 1,267,835 to 1,718,693 bytes, and the longest main-thread task went from
771 ms to 1,058 ms. The causes are the stage 2 data (FDA packages, negotiated prices, fees and the
per-maker Part D rows) and the larger core modules. No budget was recorded.

**Decision.** One step is taken now. The page no longer works out the name-wide test (decision 66)
for every Part D name before its first card. It works out each name's test when a card first asks
for it, and the result is the same as before for all 19,902 rows with a Part D name. In Node,
`partDNameContext()` on the 2026-11-04 data went from 154 ms to 62 ms. The page itself was not
measured again on the phone profile. `openbill.html` is now 2,582,273 bytes, or 1,672,087 gzipped
(1,831,252 and 1,214,633 at ada6232).

The budget is an owner call. Default: no budget, so nothing fails on load time. Alternatives: a
budget for the time to the first card on that profile, checked in CI; or unpacking FDA's names and
building the search index after the first card paints.

**Resolution (2026-12-02).** The budget is set at what the page now reaches: the first card no
later than at ada6232, no main-thread task over 600 ms, layout shift under 0.1, and the fewest bytes
that allow it. Every figure, record, reason and sentence on every card is unchanged (below). Measured
on one machine in one run, Chromium at 360×780, 6× CPU slowdown and slow 4G (562.5 ms, 188,744
bytes/s), median of 5 loads, on the data of 2026-12-02 (so the times differ from the review's above):

| | ada6232 | Stage 2 (592ecfa) | Now | Budget |
|---|---|---|---|---|
| Bytes served | 1,267,835 | 1,742,404 | 1,129,061 | `openbill.html` gzipped at most 1,067,296 + 5% |
| First card, ms after navigation | 8,269 | 11,531 | 7,232 | no later than ada6232 |
| Longest task, ms | 607 | 791 | 217 | 600 |
| Layout shift | 0 | 0 | 0 | under 0.1 |
| Search ready, ms after navigation | 8,932 | 12,406 | 8,485 | none |

With no network slowdown (6× CPU alone) the first card comes at 1,642, 2,259 and 2,265 ms, and the
longest task is 506, 685 and 177 ms; on a desktop with no slowdown, 243, 324 and 333 ms, and 58, 95
and 82 ms. Search is ready later there than at stage 2 (3,366 ms against 3,016 with 6× CPU alone),
because the page now hands the main thread back while it builds the index.

What changed, with what each step did to `openbill.html` gzipped (1,680,639 bytes at 592ecfa):

| Step | Bytes gzipped | Change |
|---|---|---|
| build.js's encoder writes blocks with their own Huffman codes (`deflateRaw`), cut where the estimated size is least; it leaves out 3-byte matches, and 4-byte matches more than 1,024 bytes back, which cost more than they save. Still deterministic, and zlib inflates it. | 1,381,384 | −299,255 |
| The page's script without its comments (`stripComments`; the build runs the result against an empty page) | 1,319,327 | −62,057 |
| `openbill.pack/3`: an item writes once what it repeats (the package NDC's dashes, a quoted name as a mark, and the year's lowest and highest NADAC and their dates as `true` where they are the current ones) | 1,032,416 | −286,911 |
| The packed items in chunks of 2,000, one chunk a line | 1,064,817 | +32,401 |
| The page reads the data block as it arrives, and does its start-up work in slices | 1,067,296 | +2,479 |

The data block now comes after the script. Where it can (over a network, in Chromium and, in these checks, WebKit), the script
inflates the base64 that has arrived and unpacks each chunk it completes while the rest downloads,
so on slow 4G most of the unpacking is done when the last byte comes. Nothing read that way is used
until the whole block's length and sha256 have been checked; if anything is not as the block says,
or the whole block was there at the first look, or the browser does not hand the block over as it
arrives (from file://, for one), the page reads it whole as before. Unpacking and the search index run in slices
of at most 80 ms, with the index after the first card. Chunks of 2,000 items cost 32 KB against one
chunk, and buy over a second: with one chunk, read whole, the first card came at 9,817 and 9,881 ms
in two runs where ada6232's came at 9,283 and 8,926. Chunks of 4,000 and 8,000 items saved 12.5 KB
and 21 KB more, and came at 8,901 and 8,949 ms against 8,576 for 2,000 and 9,300 for ada6232 in one
run.

The cards are proved unchanged: for all 5,950 products at the starting quantity, the core's output
(summary, records, reasons, comparison lines) from the page's own data block hashes the same before
and after, as do the search screens of 3,508 queries; every card and its Sources and method panel,
opened in Chromium, hashes the same; `tools/sweep_rules.mjs` prints the same counts; and the static
site's 5,950 drug pages, 327 class pages and 27 A–Z pages are byte-identical.

**Consequences.** `tests/perf.test.js` fails if `openbill.html` gzipped grows past the budget by
more than 5%, if the work before the first card costs more than 15 parses of the data text (about
7.5 now), or if one slice of unpacking or of the index costs more than one; it measures against
parsing the same text in the same run, so a slower or busy machine moves both alike.
`tests/browser/load.spec.js` checks that the card read as the block arrives is the card read whole,
and that a damaged early read is set aside. The layout-shift check at 6× CPU on slow 4G stays. The
phone times need throttling that CI cannot hold steady, so they are measured by hand: a change that
moves them is measured again against ada6232 and recorded here.

## 79. Help paying: official routes only, read on government pages (N6)

*Amended by [decision 81](#81-the-final-stage-2-review-a-negotiated-price-starts-at-the-readers-midnight): the $35 insulin figure claims no period, the line keeps the page's "Other costs may apply.", the three Afrezza kits carry it by FDA's name (75 products), the help page's description says "help you pay", and decision 81 lists the quotes behind the figures.*

**Context.** A card says what a drug costs Medicaid and Medicare, but not where a person can get help
paying for it. Commercial routes (coupons, discount cards, pharmacy and maker programs) are left out
by the house rules. Government programs have limits and phone numbers that change each year, and a
wrong one would send a person to the wrong place.

**Decision.** Each card has a closed "Help paying for this" block after the figures, and the site has
one page, `/help/`, linked from every drug page and the footer. Both are built from one table,
`src/core/help.js`. It holds seven routes: Extra Help, the Part D limits, the Medicare Prescription
Payment Plan, insulin with Medicare (the page and insulin cards), SHIP counseling, Medicaid, and
asking for a generic or a lower-cost drug. Every sentence says what these pages say, and every figure and
phone number was read on them on 2026-12-02. Each figure keeps the sentence it was read from:

| Route | Page |
|---|---|
| Extra Help | https://www.medicare.gov/basics/costs/help/drug-costs |
| Part D limits | https://www.medicare.gov/health-drug-plans/part-d/basics/costs |
| Payment Plan | https://www.medicare.gov/prescription-payment-plan |
| Insulin | https://www.medicare.gov/coverage/insulin |
| SHIP | https://www.shiphelp.org/ |
| Medicaid | https://www.medicaid.gov/about-us/where-can-people-get-help-medicaid-chip |
| Generics | https://www.fda.gov/drugs/generic-drugs/generic-drugs-questions-answers |
| Orange Book | https://www.fda.gov/drugs/drug-approvals-and-databases/approved-drug-products-therapeutic-equivalence-evaluations-orange-book |

The figures as read: Extra Help limits in 2026, $23,940 income and $18,090 resources for one person,
$32,460 and $36,100 for a married couple; the Part D out-of-pocket limit, $2,100 in 2026 and $2,400
in 2027; the highest Part D deductible, $615 in 2026 and $700 in 2027; covered insulin, no more than
$35 for a one-month supply of each product. Each is a published price record (`validateRecord`) with
its page, its year and the date it was read. The phone numbers are the two on the Extra Help page:
1-800-MEDICARE (1-800-633-4227, TTY 1-877-486-2048) for people who think they pay the wrong amount,
and LI NET (1-800-783-1307, TTY 711) for temporary coverage.

The rules:

- No checker. Nothing asks for income or says who qualifies. The block says "You may qualify", gives
  the limits, says Alaska and Hawaii have higher income limits, and names the territories where Extra
  Help is not available.
- A figure whose year has passed carries the stale chip from January 1 of the next year and stays
  shown. The card judges this on the reader's date, the static pages on the data's date.
- A route that shows a Medicare limit says "Medicare's price is not your price."
- The insulin line is on cards and drug pages whose FDA class is exactly `Insulin [EPC]` or
  `Insulin Analog [EPC]`: 72 products when this was written. Never by name, and never a GIP agonist
  (Mounjaro and Zepbound, 18 products). The three Afrezza kits have no FDA class and get no line.
- Links go only to medicare.gov, cms.gov, medicaid.gov, ssa.gov, hrsa.gov, fda.gov, acl.gov and
  shiphelp.org, over https. A phone link is shown only for a number read on the route's own page.

Left out: the SSA application route (ssa.gov refused the automated reads, so its wording could not be
checked; the Extra Help page links it itself); the HRSA health center finder (a script-driven page
that could not be read); the SHIP technical assistance line (it is not a counseling line); the Alaska
and Hawaii figures (the line says they are higher instead); the 2027 Extra Help copays and limits (not
in this route, and the limits were not published yet); maker and pharmacy programs and TrumpRx (house
rules).

The yearly review: `tests/help.test.js` fails when the data's NADAC file is from a later year than the
date the pages were read. A data refresh in January then needs every page above read again, with the
figures, quotes and `HELP_RETRIEVED` updated.

Two stage 2 leftovers go with this. The negotiated price's freshness line said "New CMS Medicare
negotiated price files come out as CMS updates it". It now says they "come out when CMS adds, changes
or ends a price", and a test holds every source's line to agree in number. The wrong-price issue
template named the figures with a retired label; it now uses the card's stage 2 labels.

**Sources.** The eight pages above, read on 2026-12-02.

**Consequences.** `openbill.html` grows by the table and its renderer. The site gains one page and a
sitemap entry. A change to a program's figures shows as stale until someone reads the pages again;
the figures are never updated from memory.

## 80. Negotiated prices for 2028, from the CMS file of 2026-11-25

*Amended by [decision 81](#81-the-final-stage-2-review-a-negotiated-price-starts-at-the-readers-midnight): every future price is in the Medicare figure, `note.mfp.later` names itself ("Medicare's negotiated price from 2028-01-01: …"), and the card judges the price on the reader's own date.*

*Amended by [decision 82](#82-negotiated-prices-a-drugs-leaving-date-and-each-cycles-figures-come-from-the-data): `note.mfp.ends` and `note.mfp.left` take the leaving date from the data in any year, `MFP_CYCLES` has 2028, and the first future price names itself too ("Medicare's negotiated price from 2027-01-01: …").*

**Context.** Decision 60 read CMS's negotiated price file of 2026-11-02, whose rows for the drugs
selected for 2028 had no price yet; the card said CMS had until 2026-11-30 to post them, and after
that date that our file did not have them. CMS posted them in a file of 2026-11-25 (mfp-49). The
landing page now links it at an address with no date
(`https://www.cms.gov/files/zip/selected-drug-list-mfp-data-file.zip`), served as
`cms_negotiation_program_selected_drug_list_and_maximum_fair_price_data_file_20261125.zip`; the CSV
has 18 columns (three new HCPCS columns) and writes dates without leading zeros. Of the 15 drugs
selected for 2028, 12 have prices from 2028-01-01, Tradjenta (selected for 2027) has a renegotiated
2028 price filed under IPAY 2028, and Xeljanz and Xolair were dropped before a price was set: their
21 rows have no dates and no price (mfp-50). Farxiga, Januvia, Janumet, Ofev and Pomalyst are
deselected, their prices ending 2027-12-31 (mfp-51). The file prices 28 drugs on 2028-01-01.

**Decision.**

*Data.* `tools/fetch_mfp.py` takes the page's one link to the file, dated or not. A link with no
date in its address must print one, and the name the server gives the file must be the dated data
file's name with that same date. It is cached as `selected-drug-list-mfp-data-file-YYYYMMDD.zip`,
because the served name makes a path longer than Windows allows, and `sources.mfp.served_name`
keeps the served name. A row with no start date is allowed only with no end date and no price: it
never applies, and the builder counts it (`counts.mfp_file_undated_rows`,
`counts.mfp_ndc9_undated_only`) and leaves it out. An NDC-9 filed under two IPAYs (Tradjenta) keeps
the first as its entry's `ipay`, and each price's reason names its own row's IPAY. The builder
still decides nothing about which price is in force.

*The card.* A price that starts after the date is a future price, never today's. The first one is
`note.mfp.next` beside a price in force, or `note.mfp.upcoming` when none is in force yet; each one
after it is `note.mfp.later`, said the same way: "From 2028-01-01: $4.40044 per tablet, $132.01 for
30 tablets." (Eliquis 5 mg). `MFP_IPAY2028_DUE` and the two 2028 lines that switched on 2026-11-30
are gone. A selection with a start date but no price in the file, in any year, says
`note.mfp.unpriced`, which names no CMS deadline; on 2026-12-02 no row says it. No multiple against
a negotiated price, as decision 60 has it.

*Counts* (the 2026-12-02 build). 736 file rows, 70 that end before they start, 21 with no start
date; 200 NDC-9s with a row that applies. 186 NADAC rows in 120 products carry the prices of 117
NDC-9s (39 of IPAY 2026, 57 of 2027, 21 of 2028); 83 NDC-9s are in `mfp_without_nadac` (44 of drugs
NADAC does not list, 39 of drugs it lists under another NDC-9). On 2026-12-02, 37 cards lead with a
negotiated price, 61 products show a 2028 price after their next one, and 24 products of drugs
selected for 2028 say when theirs starts.

**Sources.** mfp-49, mfp-50, mfp-51 ([the 2026-11-25 file](https://www.cms.gov/files/zip/selected-drug-list-mfp-data-file.zip),
sha256 `70b90c5daa3e733dc7a906f303dc2e6d7e1cd15ca2b58fafe22d494caa62fced`, 60,269 bytes, read
2026-12-02 with Python's zipfile and csv: Remarks "Added for IPAY 2028 announcement", "Selected for
renegotiation in IPAY2028", "MFP not established due to deselection determination", and "NDC
deselected from negotiation program with end date of 12/31/2027").

**Consequences.** Decision 60's last line is done. `tests/spotchecks.json` pins five 2028 prices
to the file (Eliquis, Trulicity twice, Rexulti, Tradjenta). The panel and the drug pages show
`note.mfp.later`; the card's hero shows only `note.mfp.next`. Two things wait for a later file or
decision: `note.mfp.ends` names only 2026-12-31, so in 2027 the five drugs leaving on 2028-01-01
get no such line, and from 2028-01-01 their ended price would read as out of date rather than
ended; and the panel's line on Part D's older figure (`panel.mfp_vs_partd`) takes its cycle from
`MFP_CYCLES` in the front, which has 2026 and 2027 only, so from 2028-01-01 it is left out for a
2028 price.

## 81. The final stage 2 review: a negotiated price starts at the reader's midnight

*Amended by [decision 82](#82-negotiated-prices-a-drugs-leaving-date-and-each-cycles-figures-come-from-the-data): the two items this decision left open are closed.*

**Context.** Four reviews of 30f5087 (numbers, load time, claims, code and tests) found 18 issues.
The numbers they checked by hand from the raw files all agreed: the showcase, Eliquis at 60, every
row of `data/drugs.json`, the 186 negotiated-price rows and the fee median. What they found was where
a figure is said, and when.

**Decision.**

*The reader's date (NUM-01).* The card took today from `isoDate(new Date())`, the UTC calendar date
(decision 29), and judged the negotiated price on it. So on the evening of 31 December in every US
time zone it showed next year's price as today's: Eliquis 5 mg read "Medicare negotiated price,
2027" at 20:00 in Chicago, and Tradjenta led with a price that had not started. The card now judges
which negotiated price is in force, and the search line about a negotiated price for a drug NADAC
lacks, on the reader's own calendar date, `localIsoDate()` in `src/core/dates.js`. Ages stay on the
UTC date, as decision 29 has it. Not the earlier of the two dates: Medicare covers places from
UTC−11 (American Samoa) to UTC+10 (Guam, the Northern Mariana Islands), a price that starts on
1 January starts at each place's midnight, and the earlier date would show a reader in Guam 2026's
price for the first ten hours of 2027. A device clock or time zone set wrong moves it, as it moves
an age. The static pages have no clock and keep the NADAC file's date.

*Future prices (NUM-03).* A 2028 price on a card that leads with a negotiated price came after
NADAC's notes, with no name, and read as a future NADAC figure; on the drug page it followed Part D's
paragraph. Every future price now sits in the Medicare figure, before its source line: `note.mfp.next`,
then each `note.mfp.later`. `note.mfp.later` names itself, "Medicare's negotiated price from
2028-01-01: $4.40044 per tablet, $264.03 for the 60 tablets you set.", so it also reads alone where
it follows `note.mfp.upcoming` among the notes (Tradjenta, Biktarvy).

*methodology.html (NUM-02).* It said the 110 joined NDCs without a price in force on 2026-12-02 have
one that "starts later, has ended, or is not published yet". All 110 start later. It now counts them
by `mfpStatus()` and names only the reasons the build has: "…not in force on that date: it starts
later."

*The README (NUM-04, C1).* The README, its slots in `src/core/words.js`, its screenshots and
ARCHITECTURE's showcase still gave the 2026-11-04 figures. They now give the 2026-12-02 ones: $3.71
(30 × $0.12366), Part D 2024 $46.50, 12.5 times, NADAC + median Medicaid fee $14.21, and the
negotiated price file of 2026-11-25. `tests/readme.test.js` holds every figure now that the README
claims this data's file.

*Drug pages (C3).* Drug pages whose own product has no Medicare figure showed a sibling's Part D,
Part B or negotiated figure in "Other strengths, forms and brands", and said "Medicare's price is not
your price." only in their `<head>`. The review counted 976 with a pattern for one way of writing a
unit; the whole site has 991 (a Part D figure on 949, Part B on 114, a negotiated price on 10). The
table now says it under itself on those pages. A whole-site
test renders every drug page and fails on any whose body shows a Medicare figure without the line.

*Help paying (C2, C4 to C7).*
- The help page's description said its programs "may lower what you pay"; the Payment Plan does
  not. It now says "may help you pay", and a test keeps "lower" and "save" out of its title and
  descriptions.
- Medicare.gov's insulin page gives no year or date for the $35 limit, but the figure claimed
  "eff. 2026-01-01 to 2026-12-31". It now claims no period: its effective and as-of dates are the day
  it was read, and its reason says the page gives no start or end date. Its year, 2026, only says
  when the yearly re-read is due.
- The insulin line keeps the page's qualifier: "Medicare limits covered insulin to no more than $35
  for a one-month supply of each product. Other costs may apply."
- The three Afrezza kits FDA lists with no class are "INSULIN HUMAN", and the page says Part D may
  cover "Insulin that's inhaled". A product with no FDA class at all is an insulin when every FDA
  name on it is one FDA classes as an insulin elsewhere in the data (`insulinNames()`, derived from
  the data, no hand list). 75 products carry the line (72 by class, 3 by name); a product with any
  other class, such as a GIP agonist, never does.
- The quotes behind the figures, as read on 2026-12-02 (help.js keeps each in its record's reason):

| Figures | Page | Quote |
|---|---|---|
| Extra Help 2026: $23,940, $18,090, $32,460, $36,100 | Extra Help | "Income and resource limits in 2026: Individual $23,940 $18,090; Married couple $32,460 $36,100" (the page's table, read row by row) |
| Part D out-of-pocket limit: $2,100 (2026), $2,400 (2027) | Part D costs | "until your out-of-pocket spending on covered Part D drugs reaches $2,100 in 2026 ($2,400 in 2027)" |
| Highest Part D deductible: $615 (2026), $700 (2027) | Part D costs | "No Medicare drug plan may have a deductible more than $615 in 2026 ($700 in 2027), and some plans have no deductible." |
| Insulin: $35 | Insulin | "No more than $35 for a one-month supply of each Part B- and Part D-covered insulin product (other costs may apply)" and "The cost of a one-month supply of each Part B- and Part D-covered insulin product is no more than $35, and you don’t have to pay a deductible for insulin." |

*Load (LT-1).* WebKit also reads the block as it arrives at the tests' pacing (Playwright 1.63's
WebKit on Windows, 2026-12-02). The fallback tests in `tests/browser/load.spec.js` now run in every
engine whose plain load reads early, and say why they skip where it does not; Firefox was not
checked here. They also close the browser contexts they open. A context a test opens itself
outlives the test, with its page and the whole data unpacked; with three load tests in WebKit,
eight stayed open in each worker's browser, and later WebKit tests on that worker ran out of time
(a different one to four tests in each full run, every one passing alone).

*Tests the reviews showed missing (CT-1 to CT-5).*
- The sha256 comparison is the only check that proves an early read is the block. A new test makes
  the early read inflate cleanly to bytes of the same length that differ in one digit; the page must
  set it aside. With the comparison deleted it fails in Chromium and WebKit.
- Decision 78's slices had no test. At 6× CPU the longest task must be under 0.4 of the unpacking
  and indexing work (0.16 measured; 0.68 with one slice).
- The encoder's window test never wrote a distance: its needles sat in noise, which is stored. A new
  test with compressible filler checks that a match 32,768 bytes back is written and one 32,769 back
  never is.
- The card's help routes are pinned (the insulin route only on `/help/`), and a GIP agonist's card
  is checked for it.
- `packedTextReader()`'s last check fires only for a tail with a second "chunks" key; its message
  now says so, and both refusals are tested.

**Sources.** The four review reports; Medicare.gov's insulin page as saved on 2026-12-02 (the lead
line, the Costs paragraph and "Insulin that's inhaled"); the build of this decision's commit.

**Consequences.** On 31 December and 1 January a reader's card and a reader in another time zone can
show different negotiated prices for a few hours; each is right for its own place. Drug pages and
cards with a future price changed (61 cards with a 2028 price). The help page and the insulin cards
changed. Two items from decision 80 stay open: `note.mfp.ends` names only 2026-12-31, and
`MFP_CYCLES` has 2026 and 2027 only.

## 82. Negotiated prices: a drug's leaving date and each cycle's figures come from the data

**Context.** Decisions 80 and 81 left two items open. `note.mfp.ends` named only 2026-12-31, so in
2027 the drugs whose 2027 price is their last (Farxiga, Januvia and Janumet among NADAC's products)
would have said nothing, and from 2028-01-01 their last price would have read as out of date.
`MFP_CYCLES`, copied in `app.js` and `drugpage.js`, had 2026 and 2027 only, so the card of a 2028
price would have lost the whole of `panel.mfp_vs_partd`, its warning included. And the first future
price said "From 2027-01-01: …" beside a second that said "Medicare's negotiated price from
2028-01-01: …" (decision 81).

CMS's fact sheet for the 2028 prices says how a drug leaves: in its example, a drug that is
deselected stops being a selected drug on a 1 January, and its negotiated price applies through the
year before (mfp-52). CMS's file closes a continuing drug's price only when it adds the next one, so
a price that ends on a 31 December with none starting after it is the drug's last. The same fact
sheet lists 13 prices for 2028 and estimates that, had they applied in 2025, net spending would have
been about 45% lower (mfp-53; about 33% with Manufacturer Discount Program spending counted, which
the card does not repeat).

**Decision.**

- `mfpStatus()` reads the leaving date from the data, in any year. A price that ends on a 12-31 with
  none starting after it gives `leaves`, the 1 January after it (`leavesAfter()` in `rules.js`), and
  `note.mfp.ends` says: "This drug leaves Medicare's negotiation program on {mfp_leave}, so this
  price applies only through {mfp_end}."
- After that day the status is `left`, and the card says `note.mfp.left`: "This drug left Medicare's
  negotiation program on {mfp_leave}. Its negotiated price applied through {mfp_end}." `ended` stays
  for a price that ends on any other day, with the out-of-date chip: there CMS's file is behind.
  **Owner call.** Default: `left` carries no chip, since a drug leaving on schedule is not stale
  data. Alternatives: an "ended" chip on `left`, or the out-of-date chip as before.
- `MFP_CYCLES` is one table in `rules.js` (2026: ten prices, 22%; 2027: fifteen, 44%; 2028:
  thirteen, 45%), read through `mfpVsPartDText()` by the card and the drug pages. A cycle missing
  from it cuts only CMS's estimate from `panel.mfp_vs_partd`, never the warning. `tests/data.test.js`
  holds every cycle in `data/drugs.json` to the table, and each count to the drugs the file prices
  for that cycle (10, 15, 13).
- `note.mfp.next` reads as `note.mfp.later` does: "Medicare's negotiated price from 2027-01-01:
  $4.257193 per tablet, $127.72 for 30 tablets." (Eliquis 5 mg at 30), then "Medicare's negotiated
  price from 2028-01-01: $4.40044 per tablet, $132.01 for 30 tablets."

**Counts** (the data of 2026-12-02: 120 products with a negotiated-price row, each at its starting
quantity). On 2026-12-03, 23 products (Entresto, NovoLog, Fiasp and their insulin aspart, Stelara,
Xarelto) say `note.mfp.ends` with 2027-01-01. From 2027-01-01 those 23 say `note.mfp.left`, and 10
(Farxiga, Januvia, Janumet) say `note.mfp.ends` with 2028-01-01. From 2028-01-01, 35 say
`note.mfp.left`; two of them are dapagliflozin products whose one NDC with Farxiga's price made them
`partial` before.

**Sources.** mfp-52, mfp-53: CMS, [Medicare Drug Price Negotiation Program: Negotiated Prices for
Initial Price Applicability Year 2028](https://www.cms.gov/files/document/fact-sheet-negotiated-prices-ipay-2028.pdf),
6 pages, read 2026-12-03: its footnote 2 ("Only 13 prices are listed below"), "Estimated Medicare
Net Savings in 2025" (about 45%, and about 33% with MDP spending) and its answer to "How long do
these negotiated prices apply?" (the drug ceases to be selected on Jan. 1, 2029, and the price
applies for 2028, in its example). The leavers and their last prices: CMS's file of 2026-11-25
(mfp-51).

**Consequences.** Closes the two items decisions 80 and 81 left open. The 2027 pins in
`tests/rules.test.js` change to the new wording; the `ended` cases that used a 2026-12-31 end are
`left` now, a new case pins `ended` on a 2026-09-30 end, and others pin `left` and the 2028 leaver.
`tools/quality.js` counts `left`, and the methodology page names it when a product has it. A cycle
CMS adds needs one row in `MFP_CYCLES`, with its facts; the data test fails until it has one.

## 83. Stage 3: stage 2's leftovers, FX-12's low items, and two owner calls

**Context.** Stage 2 left six items open; the negotiated-price leaving dates and cycles are decision
82. The audit's FX-12 list holds eleven low items (W13, W15, W17, W18, W20, W22, W23, W24, OB-15,
SITE-17, J11). Each was read on the current page before it was changed.

**Decision.**

*Tests that checked nothing.*
- Decision 49's shipping-case pin named TACLONEX 0.005%-0.064% SUSPENSION, which left NADAC, so the
  test returned before its checks. It now pins ESTRACE 0.01% CREAM: FDA's NDC Directory lists NDC
  00430-3754-14 as 36 cartons of one 42.5 g tube each, so the card starts at one carton (42.5 grams),
  and the drug page's FAQ gives the shipping case.
- The two omeprazole spot checks skipped because NDC 00781286810 left NADAC. They use 00781286892, an
  OMEPRAZOLE DR 20 MG CAPSULE in the file of 2026-12-02, checked by hand on 2026-12-03 against the
  NADAC API ($0.03116 per EA, effective 2026-11-18, code 1), openFDA (Sandoz omeprazole 20 mg,
  capsule, delayed release, prescription) and the Part D API (Omeprazole, 2024, $0.1715680411 per
  unit). All 84 spot checks run and none skip; decision 12's floor of ten live checks holds.
- Two regular expressions in the tests held a backspace character where `\b` was meant, so their
  clauses could never match.
- The test fixture names CMS's negotiated-price file as the pipeline records it since decision 80:
  the undated link, the cached name and the served name.

*The README's picture.* Amends [decision 73](#73-picture-alt-text-describes-only-what-the-picture-shows):
the README's screenshot (`docs/img/card-360.png`, 360×780) ends at "How the two compare" (decision
70), and its alt text named the fee estimate below it. The alt text now leaves the estimate out,
says "for 30 tablets" and gives the multiple in words: "How the two compare: 12.5 times, estimated."
`tools/showcase.mjs` checks the README against the multiple in words.

*FX-12.*

| Item | What the page said | Now |
|---|---|---|
| W13 | NADAC "a weekly survey" | Already fixed in stage 2: a monthly survey, posted weekly. No change. |
| W15 | "Codes 4 mean the price was carried forward" | Code 2 was fixed by decision 76; one code is now said in the singular, "Code 4 means". |
| W17 | The kit note and the extreme-gap note read as developer text | Already fixed in stage 2: `qty.placeholder` and `compare.extreme.headline`. No change. |
| W18 | "Every number on the card shows its state, source, file, effective date and retrieved date" | README, ARCHITECTURE and the methodology page say which figures carry the full line: those read from a file; a calculated figure shows its state and each input's own date or period; a search result and the paid line show a state. |
| W20, SITE-17 | No page said who runs OpenBill or that it has no ads | Every footer: `footer.who`, "OpenBill is an independent open-source project by Destin Jones, not a government site. No account, no ads, no tracking, no paywall. Not a lead-gen funnel." |
| W22 | "The others' reasons are …" of one NDC | `card.coverage.other`, `card.coverage.one.other`, `note.mfp.partial.none.other`, `note.mfp.partial.none.many.other`: "The other's reason is in Sources and method.", "The other has none." 83 products. |
| W23 | "New FDA NDC Directory files come out every day." | `fresh.fda`: "FDA NDC Directory file of {date}: {n} days old. OpenBill takes only names, forms and package sizes from it." The Part D half was fixed in stage 2. |
| W24 | Part D "is not specific to this NDC" on a card of many NDCs | "… not specific to any one product or package code (NDC)." |
| OB-15 | "30 × $72.19217" beside $2,165.76 (that product is $2,165.77) | `workingUnitPrice()`: the fewest decimals, from 5 (6 for a negotiated price) up to 10, that reproduce the total: "30 × $72.1921665". 36,630 ends checked, none off; at most 8 decimals. |
| J11 | Search rows: "NADAC $0.01451 to $0.016 per EA" | `startingPrice()`: the card's opening total, then the per-unit prices in the card's unit word: "$0.44 – $0.48 for 30 tablets · filed · NADAC $0.01451 to $0.016 per tablet" (fixture metformin). Every one of 5,950 products' totals equals its card's; 12 priced in more than one unit show only their prices. |

**Owner calls.**
1. Naming the owner on every page. Default: `footer.who` names Destin Jones, as `CITATION.cff` and
   `GOVERNANCE.md` do. Alternatives: "an independent open-source project" with no name, or a link to
   `GOVERNANCE.md` in place of the name.
2. No `publisher` in the drug pages' JSON-LD (SITE-17). Default: none, as before; structured data
   would carry the owner's name into search results, which is the owner's to choose. Alternative: a
   `publisher` node (a `Person` with the GitHub profile as its `url`) on every drug, class and help
   page.

**Sources.** The FX-12 findings; the NADAC, openFDA and Part D APIs as read on 2026-12-03 for the
omeprazole checks; FDA's NDC Directory of 2026-12-02 for ESTRACE.

**Consequences.** The search row's markup gains `.result-pack` before the chip; its per-unit text
keeps `.result-price`. Two new slots for it, `result.pack` and `result.unit`. Every page's footer
gains one line. The cards' working lines may show up to 8 decimals where 5 did not reproduce the
total.

## 84. A brand's generic on file, under its name (N1)

*Amended by [decision 89](#89-the-final-stage-3-review-what-each-screen-and-sheet-says-and-where): on a class A row the do-not-switch line is in the row, under the link, except where it would push "Medicare's price is not your price." below the first screen; the source line stays in the notes.*

**Context.** On many brand rows, CMS's NADAC file also lists the average invoice price of a
corresponding generic, in its column Corresponding Generic Drug NADAC Per Unit (`generic_nadac`, a
filed record with its own effective date; 989 of 30,157 rows on 2026-12-02). The drug pages
printed it in a paragraph and the card did not show it. A reader looking at a brand's card could not see, at the top, what CMS
lists for its generic, nor reach that generic's card. The spec (N1) measured its classes on the
file of 2026-10-14; they were measured again here on the file of 2026-12-02.

**Decision.**

*What the row says.* A row directly under the card's title, before the first figure, on every
product with no generic (`G`) and no biologic (`B-BIO`) row (`genericOnFile()` in
`src/core/rules.js`, `genericOption()` in `src/core/related.js`):

| Class | When | The row | Cards on 2026-12-02 (spec, 2026-10-14) |
|---|---|---|---|
| A, linked | CMS lists a value on the brand's rows, and one product in the file is an exact generic sibling, priced per the same unit, whose own NADAC prices span every value CMS lists | One link, at least 44 px tall, to `#drug=<generic>&qty=<the card's quantity>`: "Generic, a different product: ATORVASTATIN 20 MG TABLET. Average invoice price (NADAC) $0.85 for 30 tablets" and the `filed` chip | 452 (445) |
| B, filed | CMS lists a value; no product fits | The same figure, no link, and "CMS lists a corresponding generic on this product's row. We could not match it to one product in the file." | 232 (238) |
| C, none | CMS lists no value | "The NADAC file of 2026-12-02 lists no corresponding generic for this product. That does not prove none exists." | 987 (1,015) |
| no row | any `G` or `B-BIO` row | nothing | 4,279 |

An exact generic sibling (`exactGenericSiblings()`, moved here from `src/build/drugpage.js`, which
still exports it): every NDC `G`; FDA's dosage forms (a coating set aside), routes and strengths
the same as the brand's; NADAC's names agree on release (ER, XR, DR, ODT and the like) and device
(pen, vial, cartridge, syringe), and the generic's name carries every number in the brand's. When
several fit, the one with the most NDCs is linked, then the first by `cmpNatural()`. A sibling with
no value from CMS is never named as the brand's generic (ARMOUR THYROID is not linked to NIVA
THYROID, nor EDLUAR 10 MG SL to a zolpidem tablet that is swallowed). The figure is
`unitTotal()` of each value for the card's quantity, so it stays `filed` (decision 17), as a range
when the rows list more than one, and per unit when the quantity cannot be read or the values are
per different units; its source line names the NADAC file and the value's own effective date. A
value that breaks the record contract is never the figure (Sources and method says it is not
valid); with no valid one, the card has no row and makes no claim either way. When the brand's highest NADAC is below the lowest
value CMS lists, the row adds "In this file the brand's average invoice price is lower than the
generic's." (10 cards; the spec counted 12, and LOVENOX 40 MG/0.4 ML has left the file). The row
never says same medicine, equivalent, interchangeable, switch to, save or cheaper option
(`tests/generic.test.js` greps every slot it uses and every row).

*The multiple.* Rule `generic-gap` (`genericGap()`, methodology.html `#generic-gap`): the brand's
lowest NADAC per unit over the highest value CMS lists, both from the same file and per the same
unit, so it is `derived`. It is given only when the brand's lowest is above it and the quantity is
not a placeholder (decision 63): 572 cards, from 1.0005 times (DEPO-MEDROL) to 859 times (NORVASC
5 MG). LIPITOR 20 MG is 671 times; ZOLOFT 50 MG, 420 times.

*Where it goes.* On the card, the do-not-switch line ("Ask your pharmacist or prescriber; do not
switch on your own."), where the figure comes from with its source line, and the multiple with its
inputs' dates open the notes below the figures (owner call 1). Search results for classes A and B
add a second line with the figure at the quantity the card opens with, and its chip. A drug page
has the same row under its `h1`, a plain link to the generic's page, with the do-not-switch line and
the source line in it, and no script; its paragraph on the generic's NADAC stays, followed by the
multiple. Its questions at the counter name a generic only for class A: before, they named the
first exact sibling of any brand, 493 pages; now 452, the same generic on 442 of them. 41 name
none (34 of them CMS lists no generic for, such as the insulins, ARMOUR THYROID and EDLUAR; 5 class
B, among them NEXIUM DR 20 MG, which named an over-the-counter store brand; 2 SEMGLEE biologics),
and 10 name the generic whose prices span CMS's value (MEDROL 4 MG TABLET now names
METHYLPREDNISOLONE 4 MG TABLET, not the dose pack).

*The bundle.* The card needs `siblings()` and `genericOption()`; `src/core/related.js` also holds
the drug pages' class tables. The bundler keeps only the top-level declarations that the names the
page imports from a module in `PRUNED` reach (`pruneModule()` in `build.js`), and `related.js` is
the one such module: the page carries 7.1 KB of it (comments stripped) instead of 12.0 KB. The
page is 1,075,029 bytes gzipped, 5,840 more than before, inside decision 78's budget (1,067,296 +
5%).

*The fold.* Measured with Playwright (Chromium) at 360×780, `isMobile`, light, the clock at
2026-12-03 12:00 UTC: every one of the 1,671 cards with a row, opened in one page by setting its
hash, the bottom of each element read as `getBoundingClientRect().bottom + scrollY` (checked
against fresh page loads, which gave the same values). Rows are 78 px tall at the median for class
A (61 to 128), 98 px for B (98 to 148) and 59 px for C, which is three lines at 360 px; the link
is at least 53 px; no card scrolls sideways. The hero figure ends above the fold on every card (548
px at most). Before the row, "Medicare's price is not your price." ended above the fold on all
1,320 of these cards that show it; with the row it does on 1,303. On 17 it ends 10 to 54 px below
(790 to 834 px), all with a placeholder quantity, whose hero is the NADAC figure: ADVAIR HFA (3),
ALPHAGAN P, BIMZELX, COMBIGAN, INCRUSE ELLIPTA, LUMIGAN, PERFOROMIST, SPIRIVA HANDIHALER, SYMBICORT
(2), TRAVATAN Z, TUDORZA PRESSAIR, VENTOLIN HFA, VYZULTA and ZEGALOGUE. Their Medicare figure
itself ends above it (at most 748 px), so on those cards the line comes one short scroll after the
figure it qualifies (owner call 2). `tests/browser/openbill.spec.js` holds the default card and one
card of each form (Part D plain, name-wide, Part B, negotiated price, placeholder) to decision 70.

*The pharmacist's check.* **No clinical review has been done.** No pharmacist, doctor or other
clinician has read any pair the row links. `docs/GENERIC-CHECK.md` lists thirty class A pairs drawn
with a fixed seed (`node tools/generic_check.mjs --seed 84 --n 30`) with an empty verdict column;
the owner arranges the reading (owner call 3). methodology.html says no pharmacist has yet read the
pairs.

*Tests that name products the data no longer holds.* The spec's class B case MEDROL 4 MG TABLET is
class A on the file of 2026-12-02 (its generic's prices now span CMS's value), so COSOPT EYE DROPS
holds the class B case beside it; LOVENOX 40 MG/0.4 ML has left the file, so SPIRIVA HANDIHALER 18
MCG CAP holds the brand-lower case alone. Each test says so.

**Owner calls.**
1. The do-not-switch and source lines on the app card. Default: at the top of the notes, below the
   figures; in the row they pushed "Medicare's price is not your price." below a 360×780 screen on
   more cards. Alternatives: in the row, as on the drug pages; right after the first figure; in a
   closed `details` in the row.
2. The 17 placeholder cards above. Default: leave them; their hero is the NADAC figure, so decision
   70 holds. Alternatives: row text at 12 px on every card; "Medicare's price is not your price."
   directly under the Medicare value on every card (it moves the README picture's contents, decision
   73); no row on a placeholder card.
3. The row before the reading. Default: the row is built, and the worksheet, this decision and the
   methodology page say no clinical review has been done. Alternatives: hold the links (class A) until
   a pharmacist has read the thirty pairs, showing every filed figure unlinked; hold the whole row.
4. The multiple's place. Default: below the figures, in the notes on the card and after the
   generic's paragraph on a drug page, so the row stays short and never reads as a saving.
   Alternatives: in the row beside the figure; nowhere.
5. Class C's words. Default: the spec's, three lines at 360 px. Alternative: a shorter line, such as
   "No corresponding generic in the NADAC file of 2026-12-02; that does not prove none exists."
6. The drug pages' row keeps its do-not-switch and source lines in it (no fold rule binds a drug
   page). Alternative: the app's order.

**Sources.** NADAC's file of 2026-12-02 (column Corresponding Generic Drug NADAC Per Unit) and FDA's
NDC Directory of 2026-12-02, as in `data/drugs.json`.

**Consequences.** Seventeen new slots (`generic.*`, `result.generic*`, `panel.group.generic_gap`,
`method.rule.generic*`). The panel lists the multiple's inputs under "The brand's lowest NADAC over
the generic's highest". `PAGES_REWRITTEN` moves to 2026-12-03. `tests/site.test.js` pins two more
pages (ADVAIR 250-50 DISKUS and ARMOUR THYROID 30 MG TABLET), so its sample is 62, not 60. A later
data refresh can change any class; the sweep in `tests/generic.test.js` checks every link against
the data it is given.

## 85. Told a price: your number among the card's figures, and what to ask at the counter (N2)

*Amended by [decision 89](#89-the-final-stage-3-review-what-each-screen-and-sheet-says-and-where): the insurance line is right under the ladder's rows too; an amount at a range's end is "the same, to the cent, as" that end; `paidLadder()` has no `qtyState`, and methodology.html's example is built with it.*

*Amended by [decision 94](#94-owner-call-medicaids-average-fill-n4): at Medicaid's average fill the paid difference and the ladder are held, as on a placeholder.*

**Context.** The card's field "What were you charged?" gave one sentence: the reader's amount as a
dollar difference from the average invoice price (NADAC) for the same quantity ([decision
69](#69-the-owners-calls-in-stage-2-the-defaults-and-their-alternatives), call 6). It did not show
where the amount sits among the other figures on the card, and it said nothing about what to do
next. The drug pages had questions to ask at the counter in their prose; the card had none (W07,
J09). The spec (N2) moves the field and the quantity above the figures, which [decision
70](#70-the-card-shows-the-two-prices-then-how-they-compare-then-the-fee-estimate) does not allow on
a 360×780 phone.

**Decision.**

*The ladder* (`paidLadder(paid, summary, generic)` in `src/core/rules.js`). For the card's quantity, the
figures the card has, lowest first:

| Row | Figure | Note under it |
|---|---|---|
| generic | the corresponding generic's NADAC total, when `genericOption()` has CMS's figure (decision 84, classes A and B), `filed` | "Generic, a different product: ATORVASTATIN 20 MG TABLET." |
| nadac | this product's NADAC total, with its state | none |
| f4 | NADAC + median Medicaid fee, `estimated` | `note.f4.hero`: "Our estimate for one fill. Not a cash price and not a quote." |
| medicare | the Medicare figure, under its own label: Part D gross cost with its year, a negotiated price, or "Medicare Part B payment limit, Oct 1 to Dec 31, 2026" | what it includes, so it is not built like the other rows (FX-06), and "Medicare's price is not your price." |
| yours | the amount typed, chip "your number" | none |

Rows sort by their low bound. Equal figures keep the order generic, NADAC, estimate, Medicare,
yours (`LADDER_ORDER`), so the reader's number comes last among equals. A range across NDCs is
written "$3.48 – $3.61". Every row looks the same: no colour, rank or word marks a row as high or
low. A figure the card does not have is listed after the rows as "We don't know yet: <reason>". On
the file of 2026-12-02, at each product's starting quantity, that is the Medicare figure on 1,922
cards and the generic on 736: decision 84's class C cards that are not held back (the other 251
are).

One sentence, in a polite live region, gives the difference in dollars from the average invoice
price: this product's, and the generic's when the card has one. "For 30 tablets, $587.00 is
$586.15 more than the generic's average invoice price and $15.25 more than this product's."
(LIPITOR 20 MG TABLET). Against a range it reads "$x to $y more than", "$x to $y less than", or
"between $x less and $y more than". The differences are worked out from unrounded totals and shown
to the cent (decision 17). Decision 69's call 6 stands: no multiple, and no difference from the
estimate or from a Medicare figure. On the starting number of 30 the card still asks whether that
is how many the reader got. The ladder and its sources sit outside the live region, so a screen
reader hears one sentence for each change. On a placeholder quantity, or with no pack total, there
are no rows and no sentence, only the line that says why (decision 63). That holds back 1,170
cards. The other 4,780 open with 2 rows (1,822 cards), 3 (2,480) or 4 (478) before the reader's.

The real data, file of 2026-12-02:
- ARIPIPRAZOLE 10 MG TABLET, 30, $12: NADAC $3.71, yours $12.00, estimate $14.21, Part D 2024
  $46.50. "$12.00 is $8.29 more than this product's average invoice price."
- LIPITOR 20 MG TABLET, 30, $587: generic $0.85, Part D 2024 $471.28, NADAC $571.75, estimate
  $582.25, yours $587.00.
- AMIODARONE 150 MG/3 ML VIAL, 1 vial (3 mL), $100: NADAC $1.56, Part B limit $1.92 (`derived`),
  estimate $12.06, yours. "$98.44 more than this product's average invoice price."

*"Told a price?"* A link at the end of the quantity line under the title. It scrolls to the field
and focuses it.

*What to ask* (`src/core/counter.js`: `counterQuestions()` and `askAtCounter()`, moved from
`src/build/drugpage.js`; W07, J09). Every card shows it after the field, and every drug page shows
it right after its card. The two lists are the same. Questions, in this order, with how many cards
ask each at their starting quantity:

| # | Question | When | Cards |
|---|---|---|---|
| 1 | cash price for the quantity (`n2.q.cash`), or for the amount prescribed | always | 4,780 + 1,170 |
| 2 | the generic by name (`n2.q.generic.linked` + `generic.ask`), or "is this the brand or a generic" | generic row linked, or filed | 452, 232 |
| 3 | which package (NDC), with the per-unit range | the NDCs' prices differ in one unit | 451 |
| 4 | "Do you fill part of a prescription, if I ask? If you do, what would part of it cost?" | a counted tablet or capsule at a known quantity | 3,567 |
| 5 | how much is in the package | priced per mL or gram | 1,213 + 499 |
| 6 | the shelf price | sold over the counter | 1,192 |
| 7 | the reader's Part D share (the average is not what you pay), share under a negotiated price for its year, or Part B coverage and share | by the Medicare figure | 3,262, 37, 147 |
| 8 | the $35 insulin limit | an insulin (`isInsulin()`) | 75 |
| 9 | the Medicare Prescription Payment Plan, which "does not lower the cost" | Part D or negotiated price | 3,299 |

They are followed by "Insurance, coupons and discounts change what people pay, so this is a
question to ask your pharmacy, not proof of a mistake." and a line that says they are not medical
advice. The questions ask. None says a price is wrong, and none says a pharmacy must do anything.
The partial-fill question asks whether the pharmacy does partial fills at all, because not every
pharmacy does. "Copy these questions" (44 px) uses `navigator.clipboard.writeText`. Where that is
missing or refused, it copies a selected off-screen `textarea` with `document.execCommand('copy')`.
If that fails too, it says "This browser did not let the page copy. Select the questions above and
copy them." "Share these questions" appears only where `navigator.share` exists, and it shares the
text without a URL. The copied text is the product's name, the quantity, the NADAC file's date,
the numbered questions and the not-advice line. `askAtCounter()` takes no amount, so the reader's
own number can never be in it.

*The quantity's privacy.* The spec keeps `PAID_PRIVACY` and extends it to the quantity. The
quantity rides in the address after # as the amount does (`&qty=`), so the quantity's hint now
ends with the same sentence, word for word (`qty.privacy`): "OpenBill never sends or saves it; it
is kept in this page’s address after the #, so your browser’s history keeps it like any other page
you visit."

*Methodology.* methodology.html has a section, "What to ask at the counter" (`#what-to-ask`), with
each question's condition (`method.ask.when`) and what copying and sharing carry. "What OpenBill
shows" links to it, and each drug page's questions end with "How the questions are chosen", a link
to it.

*The 2018 laws.* No question cites a law, and no wording says a pharmacist may or must mention a
lower cash price. The 2018 laws on telling patients about a lower price were not read on
congress.gov for this stage, so they are not cited.

*Drug pages.* The card on each page has the ladder without the reader's row. A drug page has no
script, so the reader's number cannot be added there. Under the rows is a link at least 44 px
tall, "Check a price you were told", to the app card at the same quantity (`appHash(name, qty)`).
A placeholder page has only the link. "What to ask" comes right after the card, and the old
section after the fee estimate is gone.

*Where the field goes on a phone* (measured with Playwright, Chromium, 360×780, `isMobile`, light,
the clock at 2026-11-08 12:00 UTC; the bottom of each part, in px from the top of the page):

| Card | Form | Title | "Told a price?" | Hero | Medicare | Not your price | Compare | Field (top) | What to ask |
|---|---|---|---|---|---|---|---|---|---|
| ARIPIPRAZOLE 10 MG TABLET | default | 212 | 245 | 296 | 496 | 593 | 749 | 1,827 | 1,882–2,461 |
| 12HR NASAL DECONGEST ER 120 MG | no Medicare figure | 237 | 270 | 321 | 520 | – | 642 | 1,510 | 1,565–2,020 |
| 24H NASAL ALLERGY 55 MCG SPRAY | the same, placeholder | 219 | 252 | 303 | 502 | – | 624 | 1,137 | 1,192–1,646 |
| ABIRATERONE ACETATE 250 MG TAB | Part D extreme | 237 | 270 | 321 | 521 | 618 | 774 | 1,894 | 1,949–2,528 |
| ABILIFY 10 MG TABLET | Part D name-wide, generic row | 212 | 329 | 380 | 580 | 676 | 822 | 1,711 | 1,766–2,517 |
| DAPAGLIFLOZIN-METFORMIN ER 10-1,000 MG TABLET | Part D time gap | 237 | 270 | 321 | 521 | 618 | 764 | 1,578 | 1,633–2,211 |
| ACETYLCYSTEINE 10% VIAL (NOT FOR INJECTION) | Part D placeholder | 219 | 252 | 303 | 523 | 600 | 746 | 1,282 | 1,337–2,016 |
| AMIODARONE 150 MG/3 ML VIAL | Part B | 219 | 252 | 303 | 503 | 600 | 826 | 2,036 | 2,091–2,570 |
| CELLCEPT 250 MG CAPSULE | Part B extreme, generic row | 212 | 329 | 380 | 580 | 676 | 902 | 2,092 | 2,147–2,773 |
| ABILIFY MAINTENA ER 300 MG SYR | Part B placeholder | 219 | 317 | 368 | 568 | 664 | 880 | 1,465 | 1,520–1,922 |
| ELIQUIS 2.5 MG TABLET | negotiated price | 212 | 310 | 361 | 561 | 705 | 851 | 1,713 | 1,768–2,322 |
| ELIQUIS DVT-PE TREATMENT 30-DAY STARTER 5 MG PACK | negotiated price, placeholder | 219 | 317 | 368 | 568 | 712 | 858 | 1,554 | 1,609–2,112 |
| LIPITOR 20 MG TABLET | linked generic | 212 | 329 | 380 | 580 | 676 | 822 | 1,711 | 1,766–2,517 |
| GLUCAGON 1 MG EMERGENCY KIT | kit, placeholder | 237 | 270 | 359 | 641 | 763 | 978 | 1,563 | 1,618–2,120 |

ABACAVIR 300 MG TABLET (Part D plain) matches the default card down to the comparison; its
field starts 62 px higher, as less text comes before it. "Told a price?" adds no height. Its text
is 12 px so that it fits on the quantity line beside "For 30 capsules, our starting number", and
its padding makes a 44 px target. On all 5,950 cards it ends at 424 px at
most (decision 86's sweep). No card scrolls sideways.

**Owner calls.**
1. Where the field goes. Default: the field stays after the figures and the quantity, and a
   "Told a price?" link on the quantity line under the title jumps to it. Alternatives: a compact
   field row under the title, which adds 70 px and moves the comparison on the default card from
   749 to about 820 px; the spec's order, with the field and the quantity above the figures, which
   puts the hero below the fold and breaks decision 70.
2. Sources under a drug page's ladder. Default: one line under the rows, "Each figure's source,
   state and dates are given with it on the card above.", because every row is a figure the card
   shows a few lines higher with its full source line (`tests/site.test.js` checks each row's lines
   are there). Writing them out again under the rows cut the pages' own prose to a median 17.8% (10th
   percentile 11.7%); with the one line it is 18.3% (12.1%), against floors of 17% and 11% (decision
   52). Alternative: each row's source lines under the rows.
3. Sharing. Default: the questions are shared as text with no URL, because the card's address
   can carry the reader's amount (`&paid=`). Alternative: share the card's address without `paid`.
4. The generic's difference in the sentence. Default: given when the card has a generic row,
   because it is still a difference from an average invoice price (call 6). Alternative: this
   product's average invoice price only, as before.

**Sources.** The NADAC file of 2026-12-02, Part D's 2024 file, the Part B file of October 2026 and
CMS's negotiated-price file, as in `data/drugs.json`. The counts come from `counterQuestions()` and
`paidLadder()` run over all 5,950 products at their starting quantity on 2026-12-03.

**Consequences.** New: `src/core/counter.js`; `paidLadder()` and `LADDER_ORDER` in
`src/core/rules.js`. `paidComparison()` stays, for the methodology example, DATA-QUALITY.md and
`tools/sweep_rules.mjs`. 45 `n2.*` slots, `qty.privacy` and three `method.ask.*`. The paid
field's label is now "What were you quoted or charged? Optional." With the questions, a card is
450 to 750 px taller at 360 px. The browser test that a crafted quantity does not grow the card now
measures against the same card at 30, not a fixed 2,500 px. methodology.html: the what-you-paid
rule describes the ladder, "What OpenBill shows" adds what to ask, and `#what-to-ask` is a new
section, also in the drug pages' `LINKED_ANCHORS`.

## 86. Every card's first screen, after the sweep (F-C); FX-12's last items

*Amended by [decision 89](#89-the-final-stage-3-review-what-each-screen-and-sheet-says-and-where): a link to another strength carries the quantity only, never the amount (owner call 3), and the WebKit sweep finishes: WebKit blocks a page's navigations after the 200th, so the sweep opens a fresh page every 150 cards.*

*Amended by [decision 94](#94-owner-call-medicaids-average-fill-n4): the sweep holds with the fill cards, whose two totals are set smaller and whose brand's generic is per unit until the reader sets the amount; the do-not-switch line leaves the row on TRUVADA 200 MG-300 MG TABLET alone.*

**Context.** The stage 2 behaviour review (F-C) found two problems at 360×780. "Medicare's price is
not your price." ended below the first screen on GLUCAGON 1 MG EMERGENCY KIT. How the two compare
ended below it on 519 cards. Decision 84's generic row then moved the line below the fold on 17
placeholder cards. Its owner call 2 left them, because their hero is the NADAC figure. Decision 70
wants the figures, and the line that qualifies the Medicare one, on the first screen of every
card. FX-12 still had J10/W08, W06, J17 and OB-14 open; this stage's decision 85 covers W07 and J09.

**Decision.**

*The placeholder line moves.* On a placeholder quantity the card printed "We don't know how much
one package holds. Enter the amount on your label … to compare." right under the title, above the
figures. It is now in "How the two compare" (`compareSummary()`), where the comparison it holds
back is. This saves 48 to 69 px on each of the 1,170 placeholder cards. Because it ends "to
compare", it is there only where the amount on the label lets the card compare: a Part D or Part B
figure (583 cards). With no Medicare figure (582 cards) the section says "There is no Medicare
figure to compare with.", and with a negotiated price (5 cards) it gives the negotiated-price lines,
which compare no multiple at any amount; under either, "Enter the amount on your label … to
compare." would promise a comparison no amount brings, so those sections keep their own lines. On
those cards the kicker still says the quantity is "not a package", the fee estimate says it needs
the amount on the label, and a typed amount is held with the placeholder line (decision 63).

*The sweep* (`node tools/fold_sweep.mjs`). It opens `openbill.html` from a file and visits all
5,950 cards in one page by changing the hash, at 360×780 in Chromium. `--engine=webkit` is
accepted, but on the Windows machine this was built on WebKit had not finished its first 250 cards
after 15 minutes, so every count here is Chromium's; WebKit's fold is checked by the browser test
below, on the default card, one card of each form and GLUCAGON. For each card it records where the hero figure, the Medicare figure, "Medicare's price is
not your price.", the comparison and "Told a price?" end. It exits 1 if any of the first three ends
below 780 px.

| Below 780 px | Before (with decision 84) | Now | Lowest now |
|---|---|---|---|
| Hero figure | 0 | 0 | 500 px, SYSTANE |
| Medicare figure or its "We don't know yet" | 1 | 0 | 737 px, SYSTANE |
| "Medicare's price is not your price." | 18 | 0 | 777 px, SPIRIVA HANDIHALER |
| How the two compare | 1,653 | 1,422 | 981 px, PERFOROMIST |
| "Told a price?" | – | 0 | 424 px |

This replaces decision 84's owner call 2: none of its 17 cards, and not GLUCAGON, are left. The
comparison is still lower on 1,422 cards: 1,225 of them have a generic row above the figures;
123 more are Part B cards without one, so every Part B card is among them; the other 74 are 45
plain Part D cards with a longer title or figure, 15 whose Part D figure covers the whole name, 12
placeholder cards, and 2 whose comparison carries a further caution. The hero and the line
that qualifies the Medicare figure are what decision 70 holds to the first screen, and the
comparison stays after the two prices it compares. `tests/browser/openbill.spec.js` checks the
default card, one card of each form and GLUCAGON on a phone.

*J10, W08* (checked on the page as built):

| Item | Before | Now |
|---|---|---|
| One sentence on what the page is | `app.intro`, under the card at the top of "How to read a card" (decision 69, call 18) | No change |
| The default card labelled as an example | the "Example" tag beside the title (`tag.example`) | No change |
| NDC and NADAC spelled out once | Neither was spelled out on the visible page; NADAC only in the closed Sources and method panel | `app.terms` under `app.intro`: "NADAC is CMS's National Average Drug Acquisition Cost. An NDC, a National Drug Code, is the code a drug package is listed under." It costs the first screen nothing. |
| Chips explained | "How to read a card", and every chip on the card points at its meaning with `aria-describedby` | No change |
| One unit word | the card and the search rows say "per tablet" and "per mL" (decision 83, J11) | No change |

*W06, the press kit's base rate.* `multipleBaseRate()` in `src/core/rules.js` works it out from
the products themselves, and the press page fills `press.base_rate` from it. Nothing is copied by
hand. Every product whose page shows a Part D multiple counts once, at its starting quantity, by
the low end of its multiple. On the file of 2026-12-02 that is 1,847 products. The middle one is 1.3
times. 33 of them (2%, rounded up) are at or above the showcase's 12.5 times, and 397 are below 0.95
times, where Part D's figure is the lower one. The sentence "not so large that the two may not
measure the same thing" is gone.

*Part B cards.* The task was to shorten the Part B figure so that its value and "Medicare's price
is not your price." sit on the first screen. On all 147 Part B cards they already do (765 px at most,
measured below), so the Part B figure is unchanged. What shortening it would move is the
comparison, which stays below the first screen on every Part B card (owner call 2).

*J17, other strengths on the card.* Done, cheaply, because `siblings()` is already in the page
for the generic row (decision 84). A closed `details` right after the quantity, "Other strengths,
forms and brands (11)" on METFORMIN HCL 500 MG TABLET, lists the products that share an FDA
nonproprietary name with this one, in the drug pages' order and up to their limit
(`SIBLING_LIMIT` − 1, 23; past it, as on METHYLPHENIDATE ER(LA) 10 MG CP with 64, "41 more share
that name; search for them above."). Each is a 44
px link to its card. A link keeps a quantity and an amount the reader set, and only to a product
priced in the same NADAC unit; a starting quantity is never carried, since the other card has its
own. The links follow the quantity and the amount as they change, and the list stays open. It
shows names only: each figure, with its state and source, is on the other card. 5,298 of the 5,950
products have at least one; 494 have more than 23.

*OB-14, products priced in more than one unit.* Not done. The 12 such products show their price
for each unit and say why there is no total, as decisions 23 and 39 record; the audit's own
verification calls it a feature gap, not a wrong number. A unit picker would add a unit to the
address, with its own crafted-link checks, and would have to narrow every block built from the
summary (the figures, the ladder, the questions, the generic row and the panel) to one unit's NDCs.
That is more than this stage's fold work leaves room for; it is an open item.

*The load budget (decision 78).* Measured on this commit's `openbill.html` from a local server
that gzips like GitHub Pages, in Playwright's Chromium, median of 5, against N1's page in the same
run:

| | Bound | N1's page | Now |
|---|---|---|---|
| Phone (6× CPU, slow 4G): first card, from navigation | 8,395 ms | 8,019 ms | 8,103 ms |
| Phone: longest task | 600 ms | 364 ms | 483 ms |
| Phone: CLS | 0.1 | 0 | 0 |
| `openbill.html` gzipped (level 9) | 1,120,660 B | 1,075,029 B | 1,081,548 B |

The stage's first build measured 8,433 ms and a 675 ms task. The cause was `siblings()`, which the
card now calls for "Other strengths, forms and brands": its index of names read every product's
classes, strengths and forms too, about 250 ms of the first card's task at 6× CPU. The index now
reads the names alone (`namesIndex()` in `src/core/related.js`), about 65 ms; the siblings, and
their order, are the same.

**Owner calls.**
1. The placeholder line's place. Default: the first line of "How the two compare". Alternatives:
   under the title, as before, with the 18 cards whose not-your-price line falls below the fold;
   in the quantity field's message only.
2. The comparison below the fold on 1,422 cards. Default: leave it there; the two figures and
   Medicare's line are on the first screen. Alternatives: shorter Medicare notes on Part B cards,
   or the notes in a closed `details`.
3. What a link to another strength carries (J17). Default: a quantity and an amount the reader set,
   to a product priced in the same unit. Alternatives: the quantity only; nothing, so every other
   card opens at its own start.
4. The placeholder line on a card with no Medicare figure or a negotiated price. Default: left out
   of "How the two compare", since no amount brings a comparison there. Alternative: a variant
   without "to compare" ("Enter the amount on your label to see its total.").

**Sources.** `node tools/fold_sweep.mjs` on this commit's `openbill.html` (Chromium, 360×780, the
clock at the NADAC file's retrieved date); the NADAC file of 2026-12-02 for the base rate.

**Consequences.** `tools/fold_sweep.mjs` is new (Playwright, about four minutes, not part of
`npx playwright test`). Run it after any change above the comparison. `.qty-placeholder` is gone
from the card. Four `others.*` slots; `othersHtml()`, `otherHash()` and `syncOthers()` in app.js.
`tests/told.test.js` holds every placeholder card's comparison to the rule above, and
`tests/browser/openbill.spec.js` the other-strengths list on METFORMIN HCL 500 MG TABLET.

## 87. Use this number: a quote that survives scrutiny (N8)

*Amended by [decision 89](#89-the-final-stage-3-review-what-each-screen-and-sheet-says-and-where): a dated link's note comes after the figures (owner call 3), a negotiated price's "You can say" gives its last day, and the cash line claims only OpenBill's own files.*

**Context.** People quote the card: in a post, a news story, a letter to a plan, a paper. A quote
that drops the state, the file's date or the line "Medicare's price is not your price." says more
than the files do. The card had every figure's source line and "Shareable page", but no sentence
ready to quote, no citation, and no way for a reader to check a figure against the government's
own record without finding the file.

**Decision.** One rule in `src/core/cite.js`, DOM-free, gives "Use this number" for a card:
`citeNumber(summary, { build_id, page_url })`. It works out no new number. Every figure in it is a
record the card already shows, with its state and dates, and every word is a slot in `words.js`
(`cite.*`).

*The figures, in words.* The average invoice price with its state, the NADAC file's date and its
effective date: "The average invoice price (NADAC) of ARIPIPRAZOLE 10 MG TABLET is $0.12366 per
tablet, $3.71 for 30 tablets (filed; CMS NADAC file of 2026-12-02, effective 2026-11-18)." Then
Medicare's figure with its year, state and file, ending "Medicare's price is not your price.", or
the card's reason when it has none. Then the comparison: the card's own line when it shows a
multiple (the plain form), with "That comparison is OpenBill's estimate from two files, not a
figure either file gives."; on an extreme comparison `EXTREME_HEADLINE` and "So OpenBill gives no
multiple of one over the other to cite."; otherwise "Not compared:" and the card's reason. There is
never a multiple against a negotiated price or against the NADAC + median Medicaid fee estimate,
and the estimate itself is not quoted (owner call 9).

*You can say, you cannot say.* They state what the figures are, not what any law allows ("Not
because a rule forbids it: these figures do not show it."). "You can say" gives the NADAC figure as
of its file, what NADAC is, Medicare's figure as its file gives it, and the multiple where the card
shows one. "You cannot say" lists, by the card's figures: "This is what you will pay.", "This is a
cash price.", "This is what Medicare spent on your fill." (or "on your dose" for Part B; the old
wording with "paid" is banned), "This is Medicare's figure for this strength." (Part D), "Pharmacies
keep the difference." (Part D and Part B), "Medicare's figure is so many times this price." (where
the card gives no multiple for a reason that holds at any quantity), "The pharmacy loses money on
it." (a negotiated price below NADAC) and "NADAC + median Medicaid fee is a price.", each with its
reason. The reasons have no placeholder, so methodology.html lists every one as a card words it
(`CANNOT_KEYS`).

*Cite it.* A dated link, a footnote, an APA reference and a BibTeX entry. Each names the source
files with their effective, as-of and retrieved dates, the page's build id and OpenBill's DOI,
`10.5281/zenodo.23457871`. Author, version, release date and DOI are `CITATION` in `config.js`,
which `tests/citation.test.js` holds equal to CITATION.cff. The BibTeX entry escapes `\ { } & % $
# _ ~ ^` and the straight double quote in one pass (`bibtexEscape`), so an escape is never escaped
again, and its key is `openbill-<name>-<file date>`. Its `url` is the product's drug page. On the
screen every part goes through `esc()`.

*The dated link.* `#drug=<name>&qty=<n>&asof=<NADAC file date>`: never the amount, never an NDC.
`asof` is a new key in `HASH_KEYS`, read as written and checked with `isIsoDate()`. When the page
holds that file, a note above the figures says so: "This link names the NADAC file of 2026-12-02,
the file this page holds, so the figures below are the ones it cites." When it holds another, the
note gives both dates, "We don't know yet what this file said." and that file's record for the
card's NDC on data.medicaid.gov, through that year's dataset (`NADAC_DATASETS` in `sources.js`;
each id was queried live on 2026-12-03 for NDC 00003089421 and answered with that year's weekly
files: 52, 52, 52, 52, 53 and 48 rows for 2021 to 2026). The page never works out an old figure.
A date that is not a date is left out of the address and said back as text, cut to 40 characters.
When the reader sets a quantity, the note goes and the date leaves the address, because the note
spoke of the figures the link cited.

*Check it yourself.* Plain links, opened only by the reader, in a new tab. The page sends no
request to any of them. Each says what to look for, written the way that record writes it:

| Link | Built from | Says |
|---|---|---|
| NADAC, data.medicaid.gov datastore | `/api/1/datastore/query/<dataset>/0?conditions[0]…=ndc&…=<NDC>&conditions[1]…=as_of_date&…=<date>`, for the NDCs at the range's ends | `nadac_per_unit` to five decimals, `pricing_unit`, `effective_date` |
| FDA NDC Directory, api.fda.gov | `ndc.json?search=packaging.package_ndc:"<package NDC>"`, encoded | `brand_name`, `labeler_name`, the package NDC |
| Part D, data.cms.gov | `/data-api/v1/dataset/<PARTD_API_DATASETS[year]>/data?filter[Brnd_Name]=…&filter[Gnrc_Name]=…&filter[Mftr_Name]=Overall`, names encoded as RFC 3986 asks (`* ( ) ! '` too), up to 3 names | `Avg_Spnd_Per_Dsg_Unt_Wghtd_<year>` as the API writes it (trailing zeros trimmed) |
| Negotiated price, cms.gov | the CMS page the data came from | the ZIP's NDC-9, effective date (M/D/YYYY) and "NDC-9 MFP per Unit Price" with six decimals and thousands grouped |
| Part B, cms.gov | the CMS payment limit page | the file, HCPCS code and "Payment Limit" to three decimals, per its dosage |

On the file of 2026-12-02, at each product's starting quantity: every card has a NADAC link
(6,413 links), 5,355 an FDA link, 3,262 a Part D link, 147 a Part B link and 37 a negotiated-price
link. Of the 5,950 quotes, 1,846 give a multiple, 103 the extreme headline and 1,497 "Not
compared"; 2,504 give the card's reason for having no Medicare figure. Every Medicare sentence
ends "Medicare's price is not your price.", no quote or "You can say" line has a multiple
the card does not show, and none has a banned phrase (`tests/cite.test.js`, over every product at
its starting quantity).

*Opened live on 2026-12-03* (Node's fetch from this machine; each answer compared with what the
link says to look for):

| Kind | Opened | Result |
|---|---|---|
| NADAC, file of 2026-12-02 | 13 links: ARIPIPRAZOLE 10 MG TABLET 0.12366; ELIQUIS 5 MG TABLET 5.52099; METFORMIN HCL 500 MG TABLET 0.01482; BUPROPION HCL SR 150 MG TABLET 0.08195 and 0.27146; ACETIC ACID 2% EAR SOLUTION 1.45582 (ML); AFREZZA 10.37935; ABIGALE 0.54885; AVONEX 8776.28688; JARDIANCE 10 MG 11.18790; ENTRESTO SPRINKLE 11.61871; STELARA 90 MG/ML 29792.78667 (ML); ABILIFY MAINTENA ER 300 MG 2139.70663 | all HTTP 200, one row each, value, unit and effective date 2026-11-18 as said; 0.2 to 3.2 s |
| NADAC, a dated link to 2026-11-25 | the same 12 products | all HTTP 200, the row of the 2026-11-25 file |
| FDA | 12 links: Aripiprazole (Major Pharmaceuticals), ELIQUIS (E.R. Squibb & Sons, L.L.C.), Metformin Hydrochloride (Mylan), Bupropion Hydrochloride SR (Actavis, 2 packages), Acetic Acid (TruPharma), AFREZZA (Mannkind), AVONEX (Biogen), Jardiance (Boehringer Ingelheim), ENTRESTO (Novartis), STELARA (Janssen), ABILIFY MAINTENA (Otsuka) | all HTTP 200, one product each, brand and labeler as said |
| Part D 2024 | 7 links: Aripiprazole 1.5499353611; Metformin HCl 0.056431518; Bupropion HCl SR / Bupropion HCl 0.2323915968; Acetic Acid* 0.7486241463 (a star in the name); Afrezza / Insulin Regular, Human 8.9819693392 (a comma); Estradiol-Norethindrone Acetat / Estradiol/Norethindrone Acet 1.4607127341 (a slash); Avonex (4 Pack) / Interferon Beta-1a 8227.4159316 (parentheses) | all HTTP 200, exactly one Overall row, the value as said |
| Negotiated price | the CMS page, from 4 cards (ELIQUIS 5 MG, JARDIANCE 10 MG, ENTRESTO SPRINKLE, STELARA 90 MG/ML) | HTTP 200; its ZIP 60,269 bytes, last modified 25 Nov 2026 (a HEAD request; the file was not downloaded). All 37 cards' values match the file the data was built from, as "$8,980.144587" for STELARA |
| Part B | the CMS page, from ABILIFY MAINTENA ER 300 MG SYR | HTTP 200. All 149 links' values match the file the data was built from, as J0401 7.456 per 1 MG |

*One way to copy.* `copyText()` in app.js is the only copy path: "Copy these questions" (decision
85) and the five buttons here. It tries `navigator.clipboard.writeText` and, when that is missing
or refused, selects an off-screen `textarea` and runs `document.execCommand('copy')`, giving the
focus back to the button. Pressed for real on 2026-12-03 with no stub, Playwright's Chromium
refused the clipboard (`NotAllowedError`) and the older command copied; WebKit allowed the
clipboard. The status names what was copied ("Copied the footnote."), so a second copy is read out
too. What is copied never holds the reader's amount.

*The card.* "Use this number" is a closed `details` in the card's foot, after "Shareable page" and
"Wrong? Tell us" and before "Sources and method", with a 44 px summary like the panel's. It is
built when it opens (`fillCite()`), and again when the quantity changes while it is open. Every
copy button is 44 px tall. Long links and the BibTeX entry wrap, and no card scrolls sideways at
360 px. Print shows it only when it is open.

*Drug pages.* The same block, closed, after "What to ask" (`citeSection()` in
`src/build/drugpage.js`), as plain text and links: no buttons, no script. The citations name the
build of `openbill.html` that `tools/site.mjs` deploys beside them (`appBuildId()`). To keep each
page's own prose above decision 52's floors, what every page would say alike is a link: the claims
"You cannot say" are listed without their reasons, with "Why each of these cannot be said" to
methodology.html#use-this-number, and the card's intro, NADAC's definition and the line about new
tabs are left out. Measured over all 5,950 pages (`src/build/uniqueness.js`):

| Pages | Median unique share | 10th percentile | Page-specific words, median | 10th percentile |
|---|---|---|---|---|
| without the block | 18.2% | 12.1% | 233 | 120 |
| with the card's block in full | 16.6% | 12.2% | 301 | 184 |
| with this block | 17.8% | 13.2% | 300 | 184 |
| floor | 17% | 11% | 180 | 95 |

*Methodology.* A section, "Use this number" (`#use-this-number`), after "What to ask at the
counter": its parts (`method.cite.parts`), every "You cannot say" claim with its reason, and what a
dated link does.

*The load budget (decision 78).* Measured on this commit's `openbill.html` from a local server
that gzips like GitHub Pages, in Playwright's Chromium, median of 7, against N2's page in the same
run:

| | Bound | N2's page | Now |
|---|---|---|---|
| Phone (6× CPU, slow 4G): first card, from navigation | 8,395 ms | 7,303 ms | 7,352 ms |
| Phone: longest task | 600 ms | 293 ms | 260 ms |
| Phone: CLS | 0.1 | 0 | 0 |
| `openbill.html` gzipped (level 9) | 1,120,660 B | 1,081,548 B | 1,090,668 B |

The page grew 9,120 bytes gzipped (36,593 bytes before gzip): the script, its words and its styles.
The data block is the same bytes. "Use this number" is built only when it opens, so the first card
does no more work for it. With 6× CPU and no network slowdown the first card came at 2,327 ms (N2)
and 2,659 ms (now) in that run, and at 2,229 and 2,253 ms in a second run of 9 loads each with the
order swapped, so the first gap was the machine; on a desktop with no slowdown, 327 and 325 ms.

**Owner calls.**
1. Where the control goes. Default: a closed `details` with a 44 px summary bar in the card's foot,
   after "Wrong? Tell us" and before "Sources and method", built when it opens. Alternatives: a
   button in the row with "Shareable page" and "Wrong? Tell us" that widens when it opens; the
   block open on the card, which adds about 4,000 px at 360 px.
2. The author in the citations. Default: the person CITATION.cff names (Jones, D.). Alternative:
   "OpenBill" as a corporate author.
3. Where a dated link's note goes. Default: above the figures, as "Your NDC" does (decision 54).
   Alternative: inside "Use this number" only, where a reader who did not open it would miss it.
4. What "the same file" means. Default: the NADAC file the page holds; an older date is not
   matched against the weekly values the page keeps for the time gap (decision 65), and the note
   says "We don't know yet what this file said." Alternative: carry each week's figure for every
   NDC so an older dated link shows its own figure, which adds to the page's weight (decision 78).
5. A past year's NADAC records. Default: the year's datastore query, from the ids in
   `NADAC_DATASETS`, checked live on 2026-12-03; a year not listed gets the dataset page the data was
   built from. Alternative: always the dataset page, which needs no table but cannot open the row.
6. BibTeX's double quote. Default: `{"}`, which every font encoding accepts. Alternative:
   `\textquotedbl{}`, which needs the T1 encoding.
7. Sharing. Default: no share button for "Use this number"; the dated link is copied like the
   rest. Alternative: a share sheet with the dated link, as "Share these questions" has for text.
8. What the dated link carries. Default: the drug, the quantity and the NADAC file's date; never
   the amount or an NDC. Alternative: `&ndc=` when the reader came with one.
9. The fee estimate. Default: not quoted; "You cannot say" says it is not a price. Alternative: a
   sentence for it, `estimated`, with its fee table.
10. Drug pages. Default: the claims without their reasons, which methodology.html gives (the table
    above). Alternative: the reasons on every page, which takes the median under decision 52's floor.
11. The copy status. Default: it names what was copied ("Copied the BibTeX entry."). Alternative:
    "Copied." each time, which a screen reader does not read out again after a second copy.

**Sources.** The NADAC file of 2026-12-02, Part D's 2024 file, the Part B files of October 2026
and CMS's negotiated price file of 2026-11-25, as in `data/drugs.json`; the live answers of
data.medicaid.gov, data.cms.gov and api.fda.gov, and HEAD requests to the two cms.gov pages, on
2026-12-03; CITATION.cff.

**Consequences.** New: `src/core/cite.js`; `CITATION` in `config.js`; `NADAC_DATASETS` and
`PARTD_API_DATASETS` in `sources.js`; `asof` in `hash.js`; 68 `cite.*` slots and four
`method.cite.*`. app.js: `copyText()`, `citeHtml()`, `fillCite()`, `copyCite()`, `asofHtml()` and
`dropAsof()`. `tools/site.mjs` reads `openbill.html` before the drug pages, for the build id. A new
`PARTD_API_DATASETS` id is needed when Part D's data year moves: `tests/cite.test.js` fails until it
is added. The drug pages' `PAGES_REWRITTEN` stays 2026-12-03.

## 88. My list: one list, one sheet to bring (N3)

*Amended by [decision 89](#89-the-final-stage-3-review-what-each-screen-and-sheet-says-and-where): a stand-in amount is labelled on paper and in copied text and left out of the sum (owner call 8); a link cut before its end was read gives no count (owner call 7); every printed page uses dark ink.*

**Context.** Most people who look up one medicine take more than one. A card shows one medicine at a
time, so a reader going to the pharmacy counter had to open each card again, and had nowhere to
write down what the counter quoted. OpenBill keeps no account and stores nothing in the browser, so
a list has to live where a card's own state lives: in the page's address.

**Decision.** One rule in `src/core/list.js`, DOM-free, reads, writes and shows a list:
`listView(entries, { find, summarize, asOf, today })` gives every row, figure, state, date and line
the screen and the printed sheet show, and the page renders what it returns. Every word is a slot in
`words.js` (`list.*`, 45 slots, and `method.list.*` and `method.rule.list*`, 7).

*Where the list lives.* Only in the address, after the #: `#list=<name>*<qty>~<name>*<qty>`. A row
is keyed by its NADAC name, the product's name on its card, not by an NDC, so a name that leaves
the NADAC file stays on the list and says so. Names and amounts are percent-encoded as
`encodeURIComponent()` does, and `* ~ ! ' ( )` too, since `*` and `~` separate the parts
(`listPart()`); a lone surrogate becomes U+FFFD. A row with no amount of its own is the name alone
and shows its card's starting amount. The part after # is never sent to a server, and nothing is
kept in `localStorage`, a cookie or anywhere else. The screen says so, on the screen and not only
here: "Your list lives only in this page's address. We never see it. Anyone you send the link to
can read it, and medicine names can say a lot about your health."

*A link is untrusted text.* `parseList()` reads at most 6,000 characters (`LIST_MAX_CHARS`, cut
back to the last whole row; twenty of the longest names at 9999 fit in 2,000), keeps at most 20
rows (`LIST_MAX_ROWS`), takes control characters out of a name and cuts it to 200 characters
(`QUERY_MAX_CHARS`), drops an amount longer than `QTY_MAX_CHARS` (the row keeps its starting
amount), and keeps a name once. Each thing it leaves out is said above the list: "This link had 7
more medicines than the 20 a list can hold, so they were left out.", "… could not be read …",
"… more than once …" and "This link was too long, so only its first part was read." Every part
the screen shows goes through `esc()`. The address is then rewritten (`replaceState`) to name
exactly what the screen shows, each name as its card writes it, so a copied link never carries
what was left out. Every amount is checked by `quantityProblem()`, the card's own quantity guard: a
row with an amount it refuses shows why, is marked `aria-invalid`, and has no total.

*On the card.* "Add to my list", a 44 px button after "Other strengths, forms and brands" (which
decision 86 keeps right after the quantity; after the quantity on a card without it), adds the
card's medicine at the card's amount and opens the list screen as a new history entry: Back returns
to the card, Forward to the list. A medicine on the list already has its amount set instead
("ELIQUIS 5 MG TABLET is on your list already; its amount is now 90 tablets."). Once the list holds
anything, "My list (n)" sits beside the search box, in the flow: it narrows the box, never covers
the card or moves it down, and is `aria-current="page"` on the list screen. Measured at 360 px: no
sideways scroll, and the card's top is where it was before the list had anything.

*The list screen.* In the card's place, with the title "My list: OpenBill", never a medicine's name.
From the top: "My list", the privacy line, what a link left out, an add box with its own search
(`runListSearch()`: Enter adds the medicine the status line names when the search is sure of one,
the arrows move through the results, Escape clears them; each result is a button "Add <name>" that
adds at the card's starting amount), "3 medicines on the list.", then a row per medicine:

| Part | What |
|---|---|
| Name | a link to its card at the row's amount, as an `h2` |
| Amount | a 16 px number box, checked as a card's quantity is; a stand-in amount says so |
| Average invoice price (NADAC) | the total for the amount, with its chip and "NADAC file of 2026-12-02" |
| Medicare's figure | its own label ("Medicare Part D gross cost, 2024", "Medicare negotiated price, 2026", "Medicare Part B payment limit, …"), with its chip; or "Medicare figure: We don't know yet" when the card has none, never a zero |
| Remove | a 44 px button, "Remove <name> from my list" to a screen reader |

A name the file no longer has is a row too: "We don't know yet: OLDDRUG 10 MG TABLET is not in the
NADAC file of 2026-12-02.", with "Search for it" (which puts the name in the add box) and Remove.
After the rows, "Medicare's price is not your price." once, when any row has a Medicare figure. Then
the sum, "Copy link", "Copy text" and "Print", and the sources with their dates, the build id and
the honesty lines.

*The one sum.* `listTotal()`, rule `list-total` in `RULES`: the average invoice price totals the rows
show, each for its own amount, added up exactly (`sumDecimal()` in `money.js`), through
`deriveRecord()`, so its state is the weakest its inputs allow: derived when every total is filed,
published or derived, estimated otherwise. A row whose NDCs differ in price has a range, so the sum
is a range: the low ends added up, and the high ends. It is labelled "Your own arithmetic: the
average invoice prices above, added up for these amounts. 2 of 3 medicines.", then "Left out of the
sum: names not in this NADAC file, and medicines with no total for their amount." when any were,
then "Only average invoice prices are added up. Medicare's figures are not: a total of them would
read like a bill. Nothing here is multiplied out to a year." There is no Medicare total and no
monthly or yearly figure anywhere on the screen or the sheet.

*What it says.* The status line (`#card-status`) says each change once the screen is up: "Added
ELIQUIS 5 MG TABLET. 2 medicines on the list.", "Removed …", the amount set, or "Your list holds 20
medicines, the most a list can. Remove one to add another." Removing a row moves the focus to the
row that took its place, or the one before it, or the add box when the list is empty. A page that
opens on a drug page's `#add=` before its search is ready says the addition with "Search is ready."
in one message, so neither replaces the other. Changes on the list screen replace the address rather
than add history entries, so Back still leaves the list screen.

*Copy.* "Copy link" copies the list's address on the website (`listLink()`, `SITE_URL` + `#list=…`),
and its status says "Copied the link. Anyone who opens it sees these medicines." "Copy text" copies
`listText()`: a heading with the NADAC file's date, a line per medicine with its total and state, and
the sum with its state. Both go through `copyText()`, decision 87's one copy path; when the browser
refuses, the status says where the link or the list is instead. No share button.

*On paper.* Printed, the list screen is a letter sheet (`@page list-sheet { size: letter; margin:
0.5in }`, scoped by `html[data-screen='list']`): the title, a table of the medicines (Medicine,
Amount, Average invoice price (NADAC) with its chip, Medicare figure with its chip and year) with two
blank columns, "Cash price they quote" and "My plan's copay", and "Fill in the last two columns at
the pharmacy. They stay on this paper: OpenBill never asks for them." Then "Medicare's price is not
your price.", the sum, the sources with their dates, the build line ("OpenBill build <id>. NADAC
file of 2026-12-02.") and the honesty lines. The search box, the buttons, the privacy line and the
screen's rows are not printed. Each blank is at least 0.42 in tall. The table's head repeats on a
second page, and a row is never split. Printed from Chromium (`page.pdf`, letter) with the showcase,
ELIQUIS, a departed name and then the longest names in the file:

| Rows | Pages |
|---|---|
| 8 | 1 |
| 14 | 2 |
| 20 | 2 |

*Drug pages.* After "Check a price you were told", a plain link, "Add to my list", to
`../../#add=<name>&qty=<starting amount>` (`addHash()` in `src/build/drugpage.js`): the app opens with
that medicine on a list at the page's amount. A static page runs no script and reads no storage, so it
cannot know a list the reader already has: its link starts a list. After `</main>` and before the
footer, a print-only sheet (`sheetHtml()`) is the same table with one row and the same blanks, the
note, "Medicare's price is not your price." when the page has a Medicare figure, and the build line.
`@media print` in `src/site/site.css` (for a body holding the sheet) shows the title, the sheet and
the footer's sources and honesty lines, on one letter page (`page.pdf`, the showcase's page). The
sheet is outside `<main>`, so decision 52's measure does not count it: over all 5,950 pages the
median unique share is 17.8% and the 10th percentile 13.1% (17.8% and 13.2% in decision 87; the
link's four words are on every page), against floors of 17% and 11%; page-specific words, median
300 and 10th percentile 184, as before.

*Methodology.* A section, "My list" (`#my-list`), after "Use this number": where the list lives,
what a link can hold, what is added up and what is not, the drug pages' link and sheet, and the rule
"My list's sum" (`#list-total`).

*The load budget (decision 78).* Measured on this commit's `openbill.html` from a local server that
gzips like GitHub Pages, in Playwright's Chromium, median of 7, against N8's page in the same run:

| | Bound | N8's page | Now |
|---|---|---|---|
| Phone (6× CPU, slow 4G): first card, from navigation | 8,395 ms | 7,465 ms | 7,498 ms |
| Phone: longest task | 600 ms | 284 ms | 288 ms |
| Phone: CLS | 0.1 | 0 | 0 |
| `openbill.html` gzipped (level 9) | 1,120,660 B | 1,090,668 B | 1,102,059 B |

The page grew 11,391 bytes gzipped (46,895 bytes before gzip): the script, its words and its styles;
the data block is the same bytes. With 6× CPU and no network slowdown the first card came at 2,512
ms (N8) and 2,467 ms (now); on a desktop with no slowdown, 328 and 346 ms. Opened from a `#list=`
link with ARIPIPRAZOLE 10 MG TABLET, ELIQUIS 5 MG TABLET and a departed name, the list screen came
at 7,589 ms on the phone profile (median of 3), and from a drug page's `#add=` link at 7,175 ms,
each with CLS 0 and a longest task under 200 ms. The list screen does its work for the medicines on
it only; the search index is built as before, after the first screen.

**Owner calls.**
1. Where "My list (n)" goes. Default: beside the search box, in the flow, shown once the list holds
   anything. Alternatives: a sticky bar at the foot of the screen, which covers content at 360 px
   and can hide the focused control; a link in the masthead, which moves the hero down (decision 70).
2. Where the card's button goes. Default: after "Other strengths, forms and brands", which decision
   86 keeps right after the quantity. Alternatives: inside the quantity group; in the card's foot
   with "Shareable page".
3. What the card's button does. Default: adds the medicine and opens the list screen as a new
   history entry, so the reader sees what was added and Back returns to the card. Alternative: stay
   on the card and say "Added", with "My list (n)" the way to the list.
4. Where the add box goes. Default: at the top of the list screen, before the rows. Alternative:
   after the rows, where a long list pushes it off the first screen.
5. The amount a search adds at. Default: the card's starting amount, which the row's box then
   changes. Alternative: ask for an amount before adding.
6. How many medicines. Default: 20 (`LIST_MAX_ROWS`), and 6,000 characters of a link
   (`LIST_MAX_CHARS`); 20 rows print on two letter pages. Alternatives: 12, which prints on one; 50,
   which makes a link too long for some messaging apps.
7. A link with rows left out. Default: the address is rewritten to what the screen shows, and the
   screen says what was left out. Alternative: keep the address as it came, so a copied link
   carries rows the screen never showed.
8. The sum. Default: the average invoice price totals only, labelled as the reader's own arithmetic,
   with a derived or estimated state through `deriveRecord()`. Alternatives: no sum at all; a
   Medicare sum too, which would read like a bill.
9. The NADAC file's date on the printed sheet. Default: once, in the build line and the sources,
   not on every row (every row has the same file), so 8 rows fit one page. Alternative: on every
   row, which takes 8 rows to two pages.
10. Where "Medicare's price is not your price." goes on the list screen. Default: once, after the
    rows. Alternative: under each row with a Medicare figure, which repeats it up to 20 times. The
    line in "How to read this" below the card stays, as on every screen.
11. The drug pages' link. Default: it starts a list with that medicine; a static page has no script
    or storage to know the reader's list. Alternative: no link on the drug pages.
12. A drug page on paper. Default: only the title, the one-medicine sheet and the footer's sources
    and honesty lines, with the sheet outside `<main>`. Alternative: the whole page printed, with the
    sheet at its end, which takes several pages.
13. Where the focus goes after Remove. Default: the row that took its place, or the one before it,
    or the add box when the list is empty. Alternative: the list's heading.
14. Sharing. Default: "Copy link" and "Copy text"; no share button. Alternative: the system share
    sheet, as "Share these questions" has, which hands the medicine names to another app at once.

**Sources.** The NADAC file of 2026-12-02, Part D's 2024 file, the Part B files of October 2026 and
CMS's negotiated price file of 2026-11-25, as in `data/drugs.json`. No new data.

**Consequences.** New: `src/core/list.js`; `list` and `add` in `HASH_KEYS` and `parseHash()`'s kinds,
and `QUERY_MAX_CHARS` and `cleanName` exported from `hash.js`; `sumDecimal()` in `money.js`; the rule
`list-total` in `RULES`; 52 slots. app.js: the list screen (`renderList()`, `renderListBody()`,
`routeList()`, `routeAdd()`, `addFromCard()`, `setListQty()`, `removeListRow()`, `runListSearch()`,
`copyList()`), `#my-list` in `index.html`, and `markCardShown(screen)`, which sets
`data-screen='list'` for the printed sheet. `src/build/drugpage.js`: `addHash()` and `sheetHtml()`.
Tests: `tests/list.test.js`, `tests/browser/list.spec.js`, and new tests in `tests/site.test.js` and
`tests/quality.test.js`. The drug pages' `PAGES_REWRITTEN` stays 2026-12-03, the day the link and the
sheet were added.

## 89. The final stage 3 review: what each screen and sheet says, and where

**Context.** The final review of stage 3 (5c37b23) found 30 issues in five passes: claims (H1 to
H8), numbers (R-NUM-1 to 3), behaviour and layout (BLL-1 to 8), code (F1 to F5) and mutation
testing (M1 to M5). Each was reproduced on 5c37b23 first. Each change a reader sees, and the
bundler's, has a test that fails on 5c37b23's page or code and passes now. The sweep's change was
checked by running it. Two parts of two findings are declined, with the reason.

**Decision.**

*A stand-in amount (H1, R-NUM-1).* 1,170 products have a package whose amount OpenBill cannot read
(an inhaler, a cream, a kit), so their card starts at 1 unit, a stand-in that nothing on a package
backs. The card holds back every figure built on that amount (decision 63). My list did not. Its
one sum added the stand-in total as if it were the reader's amount. The printed sheet and "Copy
text" gave that total with no word that the amount was a stand-in, because the screen's line under
the row is not printed. Now a stand-in row keeps its figures, as its card does, and is left out of
the sum. `list.sum.left` names it: "medicines with no total, or only a stand-in amount". On paper
and in copied text its amount reads "1 gram (a stand-in amount, not read from a package)"
(`list.qty.standin`), and the drug pages' one-medicine sheet says the same. Any other amount the
reader types makes it a real row.

*A negotiated price's last day (H2).* "You can say" gave "Medicare's negotiated price for ENTRESTO
24 MG-26 MG TABLET is $5.226585 per tablet from 2026-01-01." with no end. On 23 of the 37 cards
that lead with a negotiated price, the card's own note says the drug leaves the program on
2027-01-01. CMS's file gives each price an end date, and the sentence now names it: "... per tablet
from 2026-01-01 through 2026-12-31." (`cite.can.mfp.through`, on all 37). Where a product's
NDCs end on different days, the earliest is used, so the sentence claims no day a price does not
cover. `cite.can.mfp` stays for a price the file gives no end.

*The insurance line beside the ladder (H3).* "Insurance, coupons and discounts change what people
pay, so this is a question to ask your pharmacy, not proof of a mistake." came only as the first
line of "What to ask", after the ladder and its sentence. `paidLadder()` returned it as
`context`, and the card never showed it there. It is now right under the ladder's rows
(`.paid-context`, the class F5 found unused). It sits outside the live region, so it is not read
out on every keystroke. "What to ask" keeps its copy, for the copied and shared questions.

*What a link to another strength carries (H4).* "Other strengths, forms and brands" carried the
amount the reader typed (`&paid=`) to another product's card. That card then listed it as "your
number" among figures the reader was never quoted against, and its sentence gave a difference from
them ("$546.47 less than ..." on ABILIFY). A link now carries a quantity the reader set, within one
NADAC unit as before, and never the amount (`others.keeps`: "One priced per tablet, like this one,
keeps a quantity you set."). The card a reader opens this way keeps the quantity as the reader's own
(`set`). A start of 30 the reader chose is not asked about as if it were the card's start. The same
address opened again later is read as any address is.

*methodology.html's example (H5, F1).* Its "What you were quoted or charged" example quoted stage
2's sentence, "... $8.29 more than the average invoice price ($3.71).", built with
`paidComparison()`. It is now built with `paidLadder()` and the card's generic row
(`exampleGeneric()` in `src/build/methodology.js`), so it quotes what the card says: "For 30
tablets, $12.00 is $8.29 more than this product's average invoice price." `paidComparison()` stays,
for DATA-QUALITY.md, `tools/sweep_rules.mjs` and their tests (decision 85).

*The cash line (H6).* `cite.cannot.cash` said "No government file publishes cash prices". That is a
claim about every government, and the review found one that does: New York's Office of the
Professions publishes a "Retail Price List" for the 150 most commonly prescribed medications. The
line now claims only what OpenBill knows: "None of these figures is one: none of the files OpenBill
uses publishes cash prices." Its facts line names those files' facts.

*The do-not-switch line (H7).* On a class A row, "Ask your pharmacist or prescriber; do not switch
on your own." sat at the top of the notes, 2,355 px below the link to the generic's card. A reader
who followed the link never passed it. It is now in the row, under the link and outside it, at
0.75 rem. `placeGenericAsk()` moves it to the top of the notes, where it was, on a card where it
would push "Medicare's price is not your price." below the first screen. At 360×780 that is 2 of
the 452 class A cards, in Chromium and WebKit alike: SPIRIVA HANDIHALER 18 MCG CAP and TRUVADA 200
MG-300 MG TABLET. The browser test holds SPIRIVA to the notes on a phone and to the row on a
desktop. The row's source line stays in the notes (decision 84, owner call 1).

*The README (H8).* Item 7 of its list of what a card shows still said "the state, source, file,
effective date and retrieved date of every number". It now says "the state of every number, and for
each figure read from a file its source, file, effective date and retrieved date". A search result,
the generic's second line, "your number", My list's rows and its sum show a state and leave the
dates to the card (decision 83).

*The ladder's sentence at its edges (R-NUM-2, F3).* When a product's NDC totals both round to one
cent, the sentence said "$0.01 to $0.01 more" beside a row showing one figure. It decided one figure
or a range on the unrounded totals. It now decides on the totals as the row shows them, so it gives
one figure. An amount typed as one end of a range, to the cent, took the "between" branch and said
"between <$0.01 less and $4.84 more". It now says "the same, to the cent, as the low end of" (or
"the high end of") the average invoice price (`n2.d.same.low`, `.high`). Two differences that read
the same are said once. `tests/told.test.js` runs every product at its start and at 1 unit, at
$0.01, $1.00, $20.00 and each end of a range: no sentence says "$x to $x", "$0.00" or "<$0.01".

*The fee estimate's working (R-NUM-3).* On a NADAC total under half a cent the working read "$0.00
NADAC + $10.50 ... = $10.50", beside a NADAC total of "<$0.01". It now writes the total as the card
does: "<$0.01 + $10.50 = $10.50" (decision 17). The same working in Sources and method
(`f4.formula`) had the same rounding, and now reads the same way.

*Paper (BLL-1, BLL-3).* `@media print` never reset the colours, so a phone in dark mode printed the
dark scheme's near-white ink on white paper. This hit the list sheet, the drug pages' sheet and the
card alike. Every printed page now takes the light scheme's values, in `styles.css` and `site.css`.
A printed card carried controls that do nothing on paper. `.told { display: none }` lost to
`.card a.told` on specificity, and "Add to my list" and "Other strengths" (up to 60 links) were not
hidden at all. All three are left off paper now.

*A dated link's note (BLL-2).* A dated link (`&asof=`, from "Use this number") put its note above
the figures (decision 87, owner call 3). At 360×780 that pushed "Medicare's price is not your
price." below the first screen on most cards, the showcase included. The note now comes right after
the figures, and its slots say "the figures above". The sweep below runs each card with each kind of
dated link.

*"Told a price?" and the generic link (BLL-4).* The padding that gives "Told a price?" its 44 px
reached 16 px above its line. It covered the bottom 10 px of a class A row's link, so a tap by the
"filed" chip jumped to the paid box. The padding now goes below the line only, over the first
figure's label, which takes no taps.

*An early Enter in My list (BLL-5).* The list's "Add a medicine" box lost an Enter pressed before
the search index was ready. The main search box keeps one (decisions 54 and 56). The list's box now
does the same. Once the index is built, it adds what Enter would have added, if the reader is
still in the box and has not typed since or pressed Escape. The status then says what was added,
then "Search is ready."

*A link too long to read (BLL-6, F4).* A `#list=` link over `LIST_MAX_CHARS` (6,000 characters) is
cut before it is read. `list.over` gave a count of the part that was read as the link's total. A
4,000-entry link said it had 1,165 more medicines than 20, when it had 3,980 more. A link cut this
way now says "This link had more medicines than the 20 a list can hold, so the rest were left out.",
with no count. And a link that `parseList()` read whole could come back cut after the page rewrote
the address. A fragment may hold ! $ , as they are, and `listPart()` escapes them at three times
the length. `parseList()` now also bounds the rows it keeps by the length `listHash()` writes them
back at.

*The WebKit sweep (BLL-7).* `tools/fold_sweep.mjs --engine=webkit` could never finish. WebKit blocks
every navigation after the 200th in one page ("Excessive navigation attempts blocked."), and the
sweep changed the hash 250 times in each. It is not slowness, as decision 86 thought. The sweep now
opens a fresh page every 150 cards, so WebKit finishes. It also takes `--suffix=&asof=...` to sweep
dated links, and closes its page and context.

*The disclosures' names (BLL-8).* The + and − that `styles.css` draws after each disclosure's
summary became part of its name. A screen reader heard "Use this number +" and "Other strengths,
forms and brands (11) +". The glyphs now have empty alternative text (`content: '+' / ''`). A
browser without that form keeps the first declaration, which is drawn as before.

*The bundler (F2).* `pruneModule()` could drop a declaration still in use, with no build error. A
name used only after a spread (`...NAME`) did not count as a use. A `const A = 1, B = [2];` was kept
or dropped whole by its first name. A spread now counts as a use. A `const` or `let` of more than
one name is refused (`declaresMore()`). No shipped module tripped either. `tests/build.test.js`
bundles both cases and runs them.

*Dead and copied code (F5).* (a) `.paid-context` has a user again (H3). (b) `paidLadder()`'s
`qtyState` is gone; no caller passed it. (c) Its `gaps.sort` is gone, since the gaps are pushed in
`LADDER_ORDER`. (d) My list's copies of the card's per-unit helpers are gone: `unitWordFor()`,
`unitRangeWords()` and `unitGroupsWords()` are exported once from `rules.js`, for the card, the list
and the drug pages.

*Tests that real readers' text depends on (M1 to M5).* Each surviving mutant that changes text a
reader sees now fails a test.
- M1, the ladder: `tests/told.test.js` covers an amount away from the midpoint
  (METFORMIN x30 at $0.47), generic totals that round to one cent (FLEET ENEMA), the generic
  difference from unrounded totals (BRIVIACT 25 MG at $10.00), and both range ends.
- M2, the questions at the counter: a per-gram product asks the package size, a product priced in
  two units asks no NDC question, and an oral solid with no quantity asks no partial-fill question.
  Fixture cases cover NDC prices that differ only past the fifth decimal, and two NADAC file dates.
- M3, the citations: a time-gap card's "cannot" line, STELARA's grouped thousands, NADAC's five
  decimals, a page address or build id that is not ours, and fixtures for X4, X6, X9 and X10.
- M4, the list: a list at the cap is full, a raw "+" reads as a space, a list with no Medicare
  figure has no line about one, and a Part B row names its quarter. Fixtures cover mixed states
  and sources of different ages.
- M5, the generic row: a brand whose filed values do not all fit a sibling's span is `filed`, not
  `linked`, and a sibling with one brand-rated row is not linked. Each guard is tested on a fixture
  the shipped data does not reach.

*Declined.* (1) M5's other fix, dropping `pa.length - pb.length ||` from `cmpNatural()` as dead.
It is not dead. "A1B" and "A01B2" agree part by part, the part count puts the shorter first, and
without it the plain text order puts it last. The reviewer's fuzz never met "1" against "01".
`tests/related.test.js` now pins that pair. (2) F5's fix to delete `.paid-context`. H3 gives it a
user.

*The first screen, swept again.* `node tools/fold_sweep.mjs` on this commit's `openbill.html`, at
360×780, with the clock at the NADAC file's retrieved date:

| Sweep (5,950 cards) | First figure below | Medicare below | Not-your-price below (lowest) | Comparison below |
|---|---|---|---|---|
| 5c37b23, Chromium | 0 | 0 | 0 (777 px) | 1,422 |
| Now, Chromium | 0 | 0 | 0 (777 px) | 1,425 |
| 5c37b23, a dated link to an older file (the review's sweep) | not given | 392 | 3,126 (966 px) | not given |
| Now, `&asof=2026-11-25` (an older file) | 0 | 0 | 0 (777 px) | 1,425 |
| 5c37b23, a dated link to the same file (the review's sweep) | not given | 3 | 388 | not given |
| Now, `&asof=2026-12-02` (the same file) | 0 | 0 | 0 (777 px) | 1,425 |
| Now, WebKit (`--engine=webkit`) | 0 | 0 | 0 (778 px) | 1,425 |

No card was left unshown or scrolled sideways in any sweep. The comparison's count rose by 3. The
450 cards whose class A ask moved into the row (owner call 2) moved down 33 or 34 px below the row,
and three of them (CLEOCIN 2% VAGINAL CREAM, ENEMEEZ MINI ENEMA and PROCENTRA 5 MG/5 ML SOLUTION)
now end their comparison at 783 to 790 px. Decision 86's owner call 2 leaves the comparison below
the first screen. "Told a price?" ends at 438 px at worst (424 px before).

*The load budget (decision 78).* Measured on this commit's `openbill.html` from a local server that
gzips like GitHub Pages, in Playwright's Chromium, median of 5, against ada6232 and 2e242ae in the
same run:

| | Bound | ada6232 | 2e242ae | Now |
|---|---|---|---|---|
| Phone (6× CPU, slow 4G): first card, from navigation | 8,395 ms | 8,265 ms | 7,392 ms | 7,531 ms |
| Phone: longest task | 600 ms | 605 ms | 285 ms | 316 ms |
| Phone: CLS | 0.1 | 0 | 0 | 0 |
| `openbill.html` gzipped (level 9) | 1,120,660 B | 1,206,070 B | 1,067,870 B | 1,103,324 B |

This stage's last page (5c37b23) was 1,102,059 bytes gzipped; the fixes add 1,265 bytes (4,238
before gzip), all script, words and styles. With 6× CPU and no network slowdown the first card came
at 1,745 ms (ada6232), 2,561 ms (2e242ae) and 2,562 ms (now); on a desktop with no slowdown, 234,
324 and 344 ms. CLS was 0 in every run. `tests/perf.test.js` holds the gzipped size.

**Owner calls.**
1. What a link to another strength carries (H4). Default: the quantity only, decision 86's owner
   call 3 changed to its first alternative. The card it opens keeps the quantity as the reader's.
   Alternatives: the quantity and the amount, as before, whose ladder lists an amount the reader
   was never quoted for that product; nothing, so every card opens at its own start.
2. Where class A's do-not-switch line goes (H7). Default: in the row under the link, and at the top
   of the notes where the row would push "Medicare's price is not your price." below the first
   screen. This changes decision 84's owner call 1 for that line on class A rows only. Alternatives:
   always in the row, which breaks decision 70 on those 2 cards; the notes only, as before; also
   on the generic's card the link opens.
3. A stand-in amount in My list (H1, R-NUM-1). Default: the row keeps its figures, says on paper and
   in text that the amount is a stand-in, and is left out of the sum. Alternatives: added to the
   sum with the label; its figures dropped, as the card's ladder drops them.
4. A negotiated price's end (H2). Default: "through {mfp_end}", the earliest end across the
   product's NDCs. Alternative: the year only ("for 2026").
5. The cash line (H6). Default: a claim about OpenBill's own files only. Alternative: no cash line
   in "You cannot say".
6. An amount at a range's end (F3). Default: "the same, to the cent, as the low end of" (or the high
   end). Alternative: that, plus the difference from the other end.
7. A dated link's note (BLL-2). Default: right after the figures, which changes decision 87's owner
   call 3 (above the figures). Alternatives: one short line above the figures and the rest after
   them, which still pushes the not-your-price line below 780 px on some cards; inside "Use this
   number" only, where a reader who did not open it would miss it.
8. A link cut before it was read (BLL-6). Default: no count. Alternative: "at least N more", N being
   the part that was read.
9. The insurance line (H3). Default: right under the ladder's rows, and in "What to ask" as before.
   Alternatives: above the ladder's title; in "What to ask" only, as before.
10. A card on paper (BLL-3). Default: "Told a price?", "Add to my list" and "Other strengths" are
    left off. Alternative: the other strengths printed when the reader opened the list.
11. Colours on paper (BLL-1). Default: the light scheme's values on every printed page, whatever the
    screen's. Alternative: the screen's scheme with `print-color-adjust: exact`, which prints a page
    of dark ink.

**Sources.** The NADAC file of 2026-12-02, Part D's 2024 file, the Part B files of October 2026 and
CMS's negotiated price file of 2026-11-25, as in `data/drugs.json`. No new data. For H6, the
review's reading of New York State's Office of the Professions page "Retail Price List" and
Public Health Law § 278; OpenBill takes no figure from either. The counts come from the core run
over all 5,950 products at their starting quantity on 2026-12-03, and from the sweep above.

**Consequences.** Four slots added: `n2.d.same.low`, `n2.d.same.high`, `cite.can.mfp.through` and
`list.qty.standin`; `list.over` has a third form. Changed: `others.keeps`,
`cite.cannot.cash`, the three `cite.asof.*` notes and `list.sum.left`. `paidLadder(paid, summary,
generic)` loses its fourth argument. `rules.js` exports `unitWordFor()`, `unitRangeWords()` and
`unitGroupsWords()`. `build.js` exports `declaresMore()`. app.js: `placeGenericAsk()`,
`app.setNext` and `app.listEnterWaiting`. `tools/fold_sweep.mjs` takes `--suffix` and opens a fresh
page every 150 cards. The drug pages' `PAGES_REWRITTEN` stays 2026-12-03. Firefox is not run on
this Windows machine; CI runs it on Linux.

## 90. Stage 3's open issues, and a copy of the page for offline use

**Context.** Stage 3 ended with three open issues. (1) A link with `&ndc=` put its "Your NDC" note
above the figures, which pushed "Medicare's price is not your price." to 805 px on the showcase at
360×780. (2) In My list, a 1 typed for a product whose card starts at a stand-in amount still read
as the stand-in. (3) `placeGenericAsk()` ran only when a card was drawn, so turning a phone kept
the place chosen for the old width. The audit plan's FX-14 (a slow first load and missing failure
states) listed fourteen findings. Each was checked against the code on da89001 before any change:
all but J21 had already been fixed, as the table below says. J21 asked for a web app manifest and a
service worker on the website only. Each change a reader sees has a test that fails on da89001 and
passes now.

**Decision.**

*"Your NDC" after the figures.* A card opened with `&ndc=` (from the panel's NDC list, a search by
NDC, or a shared link) says which package the link named, or that it is not a package of this drug.
That note sat above the figures, as the dated link's note did until decision 89 moved it. It now
comes right after the figures, before the dated link's note. Its words do not change. `tools/fold_sweep.mjs --ndc`
opens every card with its own first NDC, and `--ndc=foreign` with another product's, so the note
is on all 5,950 cards. On da89001 the note pushed the first screen's figures down on most cards:

| Sweep, 360×780 (5,950 cards) | First figure below | Medicare below | Not-your-price below (lowest) | Comparison below |
|---|---|---|---|---|
| da89001, its own `&ndc=` | 1 | 1,070 | 3,121 (1,134 px) | 5,910 |
| da89001, another product's `&ndc=` | 2 | 47 | 133 (1,064 px) | 3,759 |
| Now, no `&ndc=` | 0 | 0 | 0 (777 px) | 1,425 |
| Now, its own `&ndc=` | 0 | 0 | 0 (777 px) | 1,425 |
| Now, another product's `&ndc=` | 0 | 0 | 0 (777 px) | 1,425 |
| Now, WebKit, its own `&ndc=` | 0 | 0 | 0 (778 px) | 1,425 |

No card was left unshown or scrolled sideways in any sweep. On the showcase with its own NDC the
not-your-price line ends at 593 px (805 before), the same as with no `&ndc=`.

*An amount on My list is the reader's own.* Decision 89 leaves a stand-in amount out of the list's
sum and labels it on paper. The list decided "stand-in" by comparing the row's amount with the
product's starting amount, so it could not tell a 1 the reader typed for their one inhaler from the
card's stand-in 1. Now an amount in a row means the reader gave it: typed in the row, or kept in
the link. Such an amount, 1 included, is added to the sum, and no stand-in words are printed beside it.
Only a row with no amount is a stand-in. So whatever puts a stand-in on a list writes no amount:
the card's "Add to my list" on a card at its stand-in start, a drug page's `#add=` link (`addHash()`)
and the drug page's printed sheet. Emptying the row's box gives the stand-in back. A row's link to
its card carries "set", as "Other strengths" does (decision 89). So the card opened from a row
with 1 keeps 1 as the reader's amount and shows its figures, where a stand-in start holds them
back. `listView()` asks `summarize(product, qty, own)` with that flag. A list link from stage 3
that holds `NAME*1` for a stand-in product now reads as the reader's 1 (owner call 1). The drug pages'
`PAGES_REWRITTEN` stays 2026-12-03: what they say is unchanged. Only the "Add to my list" link on the
1,170 stand-in pages loses its `&qty=1`.

*The do-not-switch line when the screen turns.* `watchAskPlace()` runs `placeGenericAsk()` again
when the window's width changes, and when the orientation changes. A change of height alone does not
move it: a phone's toolbar sliding away, or its keyboard opening, changes only the height. Then the
line would jump while the reader scrolls or types. Turning a phone fires both events. The second
finds the size the line was placed for and does nothing, so the line moves at most once per turn.
The rule is decision 89's: the line is in the row unless that pushes the not-your-price line below
the first screen and moving it to the notes brings that line back. The browser test turns SPIRIVA
HANDIHALER 18 MCG CAP between 1280×800, 360×780 and 780×360, and changes the height alone. The line
is placed for each size, and moves once per change of size. In Chromium the page records no layout
shift that the resize did not cause.

*A copy of the page for offline use, on the website only (J21).* Once the card is ready, at the
browser's next idle moment (5 s at most), the page registers `sw.js` (`keepForOffline()`). Then it
names `manifest.webmanifest` with a `<link rel="manifest">`. It does this only where the page is
not a file, the context is secure (https, or a server on this machine) and the browser has service
workers. From `file://` it registers nothing, names no manifest and asks for nothing. The browser
test checks that, and that the page asks for `sw.js` once, after it is ready.

`sw.js` (`src/site/sw.js`, copied as it is by `tools/site.mjs`) is network-first for a navigation to
the page's three addresses: the site's root, `index.html` and `openbill.html`.
- With a network, the reader gets what the website serves, every time, and the worker keeps that copy
  in place of the last. So a new deploy is picked up on the next visit, and the worker needs no
  version of its own.
- With no network, the worker gives back the copy it kept. The copy is a whole build, so it shows its
  own NADAC file date and build id, as a saved copy does. With no copy, the browser shows its own
  offline page, as it would with no worker.
- A 404, a 500, a redirect or another site's answer is passed on and never kept.
- It keeps one copy, under one key, in one cache (`openbill-page-1`). On install, it fetches the page
  the reader has open (without the part after `#`, which never leaves the browser), so the first
  visit is already kept. On activate, it drops any older `openbill-` cache and takes the open page.
- It answers nothing else. The drug pages, `methodology.html`, `data/drugs.json`, the stylesheet and
  the fonts go to the network as they would with no worker. Where the browser has static routes
  (Chrome), install sends those folders straight to the network, so the worker is not even started
  for them.
- The page registers it with `updateViaCache: 'none'`, so the browser checks `sw.js` itself against
  the website, not its HTTP cache.

The manifest gives the page's name, its description (`app.meta`, with "Medicare's price is not your
price."), `start_url` and `scope` of `./`, `display: "browser"` and the light scheme's paper as its
colours. It has no icons (owner calls 4 and 5).

`openbill.html`'s CSP adds `worker-src 'self'; manifest-src 'self'`: the website's own files and
nothing else. Every other directive is as before, `methodology.html`'s CSP is unchanged, and no page
has `unsafe-inline`. `tests/build.test.js` pins the directives page by page, and `SECURITY.md` gives
both strings. The deploy refuses a site without `sw.js` or `manifest.webmanifest`, which the page
asks for. The README's "Run it" says what the browser keeps.
`method.list.parts` said "OpenBill keeps no account and stores nothing in the browser", which a copy
of the page would make false. It now says "stores nothing you type in the browser".

`tests/offline.test.js` runs `sw.js` in a stand-in worker scope. `tests/browser/offline.spec.js` serves the
site's root files from a local server. After one visit, it drops every connection and opens the page,
by each of its three addresses and in a new tab, and searches and opens a card. Then it comes back
online with a new build id, and checks that the next visit shows the new build and that the copy is
then the new build.

*FX-14, checked against da89001.*

| Finding | What it found | Already fixed by | Its test |
|---|---|---|---|
| A5, J22 | The search box was disabled until the data unpacked, up to 33 s on a slow phone, and text typed meanwhile was lost | Decision 53: the box is live from the start, "Search starts when the data loads" is its placeholder, and early text runs when the index is ready; an early Enter acts then (decisions 54, 56) | `openbill.spec.js`: "typing before the page has loaded keeps the text, and shows results when it has"; "Enter pressed while the data is unpacking opens an exact name once it has" |
| A4 | `setOwn()` defined every key as a property, which made unpacking slow | Decision 53: `setOwn()` assigns directly except for `__proto__` (`src/core/pack.js`), and `start()` yields between its stages | `pack.test.js`: a `__proto__` key is kept as data; the load budget (decision 78) |
| A8, SITE-05 | The card's arrival moved the page by a CLS of 0.63 | Decision 53: `.card-pending` reserves the card's height; CLS 0 since (decision 78's table) | `openbill.spec.js`: "the card arriving does not move the page: layout shift under 0.1, at 6× CPU on slow 4G"; `load.spec.js` |
| A3, SITE-15, A6 | With no script, or when the data failed, the page linked a relative A–Z page, kept dead controls and showed the engine's text | Decision 53: absolute links to the website's A–Z index, search and Try hidden, `PlainError` for a reader's sentence | `openbill.spec.js`: "with JavaScript off: a heading, a plain sentence and the plain pages, with no dead controls"; "when the data cannot load: a plain sentence, announced, no dead controls, and a way to the plain pages"; `money.test.js`: "an engine error while reading a quantity becomes a plain sentence" |
| A2 | A lookbehind in `report.js` stopped the script from parsing in Safari below 16.4 | Decision 53: `report.js` uses the replacement FX-14 gives; `bundle()` and the page check refuse `(?<=` and `(?<!` | `build.test.js`: "the bundle refuses a regular expression lookbehind" |
| A15 | The closed panel was rewritten on every change | Decision 53: the panel is built when it opens, and kept current only while open | `openbill.spec.js`: "the panel is built when it opens, kept current while open, and left alone while closed" |
| A16 | The stamp reloaded the 1.8 MB page | Decision 53: the stamp is `#` on the page itself (`stampHtml()`) | `build.test.js`: "the stamp stays on the page from the page, and goes to it from anywhere else"; `openbill.spec.js`: "the stamp returns to the default card without loading the page again" |
| A20 | A saved copy had 11 relative links to files not beside it | Decision 53: from `file:`, links to `methodology.html` and `data/` go to the website | `openbill.spec.js`: "a saved copy, alone in a folder, has no link that needs a file beside it" |
| A23 | Blocks with their own Huffman codes would save about 188 KB | Decision 78: `deflateRaw()` in `build.js` | `pack.test.js` and `build.test.js` |
| J21 | No manifest and no service worker | This decision | `offline.test.js`, `offline.spec.js` |

*The load budget (decision 78).* Measured on this commit's `openbill.html` and da89001's, from a
local server that gzips like GitHub Pages, in Playwright's Chromium, median of 5, in the same run:

| | Bound | da89001 | Now |
|---|---|---|---|
| Phone (6× CPU, slow 4G): first card, from navigation | 8,395 ms | 7,433 ms | 7,434 ms |
| Phone: longest task | 600 ms | 275 ms | 279 ms |
| Phone: CLS | 0.1 | 0 | 0 |
| `openbill.html` gzipped (level 9) | 1,120,660 B | 1,103,324 B | 1,104,059 B |

The changes add 735 bytes gzipped (2,110 before gzip), all script. The worker registers after the
first card, at an idle moment, so it adds nothing before it. With 6× CPU and no network slowdown the
first card came at 2,576 ms (da89001) and 2,326 ms (now); on a desktop with no slowdown, 336 and
340 ms. CLS was 0 in every run.

**Owner calls.**
1. What an amount on My list means. Default: any amount in a row is the reader's, 1 included. Only a
   row with no amount is a stand-in, so whatever puts a stand-in on a list writes no amount.
   Alternatives: a 1 equal to the stand-in stays a stand-in, which is stage 3's bug; a mark in the
   link for an amount the reader typed, which keeps stage 3's links as they read but adds syntax to
   every list link.
2. Where "Your NDC" goes. Default: right after the figures, as the dated link's note (decision 89).
   Alternatives: one short line above the figures and the rest after them, which still pushes the
   not-your-price line past 780 px on some cards; in Sources and method only, where a reader who
   followed an NDC link would not see that it was read.
3. When the do-not-switch line is placed again. Default: when the width or the orientation changes,
   not on a change of height alone. Alternatives: on every resize, so the line jumps as a phone's
   toolbar slides; never, as before.
4. The manifest's `display`. Default: `"browser"`, since the reader's card lives in the address and a
   browser window keeps it visible, shareable and Back-able. Alternatives: `"standalone"` or
   `"minimal-ui"`, app-like windows that hide or shrink the address bar.
5. The manifest's icons. Default: none, as the page has none (its favicon is empty), so a home-screen
   shortcut shows the browser's own. *Since [decision 97](#97-static-pages-discovery-titles-structured-data-and-dates-fx-17)
   the page has a favicon, an SVG inside the page; the manifest still names no icon file.* Alternatives: an SVG of the stamp; PNGs rendered like the press
   kit's wordmark, which add files and a step to the site build.
6. Where the page registers its worker. Default: any secure context that is not a file, which is the
   website, and a server on this machine as the tests use. Alternatives: the website's origin only,
   which no test could reach; never on a server that is not the website, which leaves a local
   server's copy without one. A file cannot have a service worker in any browser.
7. What the worker keeps. Default: the page only, network-first. Alternatives: also `methodology.html`
   and the drug pages, which makes a stale copy of each likelier and the cache far larger;
   cache-first with an update in the background, which shows a reader an old build on a visit with a
   network.

**Sources.** No new data: the NADAC file of 2026-12-02, Part D's 2024 file, the Part B files of
October 2026 and CMS's negotiated price file of 2026-11-25, as in `data/drugs.json`. FX-14 is the
audit plan's finding list. The sweeps above ran on this commit's `openbill.html` and on da89001's.

**Consequences.** `cspFor(scripts, styles, { offline })` in `build.js`. `src/site/sw.js` is new, and
`tools/site.mjs` writes it and `webManifest()`. `src/core/config.js` exports `OFFLINE_WORKER` and
`MANIFEST_FILE`. app.js: `keepForOffline()` and `watchAskPlace()`. `listSummary()` and the
`summarize` that `listView()` calls take a third argument, the reader's own amount. One slot changed: `method.list.parts`.
`tools/fold_sweep.mjs` takes `--ndc` and `--ndc=foreign`. `.github/workflows/pages.yml` checks for
`sw.js` and `manifest.webmanifest`. Firefox is not run on this Windows machine. CI runs it on Linux,
where `offline.spec.js` checks only where the page registers its worker, and the offline round trip
is left to Chromium and WebKit (open issue).

## 91. Part D names CMS cut at 30 characters

**Context.** Decision 75 left one join for later. CMS writes `Brnd_Name` and `Gnrc_Name` at most
30 characters long, or 31 when a brand name ends in CMS's `*`. In the 2024 file, 84 Overall rows
have a `Brnd_Name` exactly that long and 510 have a `Gnrc_Name` exactly that long. A long name is cut
mid-word, as in `Triamterene-Hydrochlorothiazid` and `Amoxicillin-Clavulanate Potass`. FDA and
NADAC never cut a name that way, so the join by name found no row for those products. Their cards
said "We found no row under this name in Medicare Part D's 2024 file" (`reason.partd.no_row`, 321
cards on the 2026-12-02 build).

**Decision.** A new join change, `cut_name` (`JOIN_CHANGES` in `tools/build_drugs.py`). A product
that no Part D row carries by name may join a row whose name CMS cut, when all of these hold:
- The row's `Brnd_Name` is exactly 30 characters long (31 with `*`), or its `Gnrc_Name` is exactly
  30 (`cut_names()`).
- That name is FDA's or NADAC's name for the product, word for word, with only its last word
  shortened (`cut_prefix()`). Both names have the same number of words, every word but the last is
  the same, and the full last word starts with the cut one. A cut that drops a whole word drops a
  substance, so it does not count: `Drospirenone-Ethinyl Estradiol` is not FDA's
  `Drospirenone/Ethinyl Estradiol/Levomefolate Calcium`. FDA's "and" between substances is read as
  CMS's `-` or `/`. NADAC's name is read without its release markers and trailing form words, and
  with no abbreviation expanded (`nadac_words()`).
- For a generic product, the names are FDA's nonproprietary name and NADAC's. The row qualifies by
  its `Brnd_Name`, which CMS then writes as the generic name. A generic-labelled row also qualifies
  by its `Gnrc_Name`. A trade-name row whose `Gnrc_Name` is cut, such as Atacand HCT, never
  qualifies. For a brand, the names are NADAC's and FDA's proprietary name, and only a trade-name
  row's `Brnd_Name` counts.
- The release markers are the same, and exactly one Overall row qualifies.
- The row then passes every check that a row found by name must pass: route and the `*` rule; OTC
  (an OTC NDC never joins this way); the substance and salt checks; the presentation and
  salt-family rules; and the unit mix (rule 5: a unit that covers at least 90% of the name's NDCs).

When more than one row qualifies, none is used, and the row records why: `ambiguous_cut_name`, "no
Part D row carries this product's name, and more than one row whose name CMS cut at 30 characters
could be it". No row in the 2026-12-02 build has this code.

*What it joins.* On the 2026-12-02 build the change gains 95 rows under 5 names and loses 8 rows
under 1 name. Each join below was read against the raw CSV
(`DSD_PTD_RY26_P04_V10_DY24_BGM.csv`, the Overall row and its maker rows) and against FDA's product
records. For each name, the table compares the labelers of the NDCs with CMS's makers under the
name.

| CMS's `Brnd_Name` and `Gnrc_Name` | OpenBill's names (NADAC; FDA nonproprietary) | NDCs (products) | FDA labelers and CMS's makers | 2024 average per unit; claims |
|---|---|---|---|---|
| `Triamterene-Hydrochlorothiazid`, `Triamterene/Hydrochlorothiazid` | TRIAMTERENE-HYDROCHLOROTHIAZIDE 37.5-25 MG CP, 37.5-25 MG TB and 75-50 MG TAB; "Triamterene and Hydrochlorothiazide" | 30 (3) | 8 of the 9 labelers are among CMS's 10 makers; the ninth is American Health Packaging, a repackager; 3 NDCs have no FDA record | $0.1220538304 per tablet or capsule; 2,790,633 |
| `Telmisartan-Hydrochlorothiazid`, `Telmisartan/Hydrochlorothiazid` | TELMISARTAN-HYDROCHLOROTHIAZIDE 40-12.5 MG TB, 80-12.5 MG TB and 80-25 MG TAB; "Telmisartan and Hydrochlorothiazide" | 18 (3) | all 4 labelers (Alembic, Aurobindo, Glenmark, Solco) are among CMS's 5 makers; 6 NDCs have no FDA record | $0.9571269017; 248,789 |
| `Candesartan-Hydrochlorothiazid`, `Candesartan/Hydrochlorothiazid` | CANDESARTAN-HYDROCHLOROTHIAZIDE 16-12.5 MG TB, 32-12.5 MG TB and 32-25 MG TAB; "Candesartan Cilexetil and Hydrochlorothiazide" | 13 (3) | the 4 labelers are CMS's 4 makers (ANI, Macleods, Mylan, Solco) | $1.6770468594; 116,229 |
| `Butalbital-Acetaminophen-Caffe`, `Butalb/Acetaminophen/Caffeine` | BUTALBITAL-ACETAMINOPHEN-CAFFEINE 50-300-40 MG CAPSULE, 50-325-40 MG CAPSULE and 50-325-40 MG TABLET; "Butalbital, Acetaminophen and Caffeine" | 33 (3) | 11 of the 16 labelers are among CMS's 19 makers; the others are Amici, Aurolife (Aurobindo's), AvPAK (a repackager), Dr. Reddy's and Sun; 3 NDCs have no FDA record | $0.5215981725; 777,029 |
| `Bismuth-Metronidazole-Tetracyc`, `Bismuth/Metronid/Tetracycline` | BISMUTH-METRONIDAZOLE-TETRACYCLINE 140-125-125 MG CAPSULE; no FDA record for this NDC | 1 (1) | labeler code 61269, H2-Pharma's, one of CMS's 3 makers (H2 Pharma LLC) | $4.4374389573; 4,536 |

The product's other three NDCs have FDA records, whose nonproprietary name, "Bismuth Subcitrate
Potassium, Metronidazole and Tetracycline Hydrochloride", fails the substance check against
`Bismuth/Metronid/Tetracycline`. They stay without a figure, now as `generic_name_disagrees`
instead of `no_generic_name`. A card shows a Medicare figure when some of its NDCs have one, as
before, so the capsule's card shows Part D's average.

*What it loses.* The cream and the lotion share CMS's
`Clotrimazole-Betamethasone|Clotrimazole/Betamethasone Dip` row:
- Its `Gnrc_Name` is cut, and it is generic-labelled. So CLOTRIMAZOLE-BETAMETHASONE LOT (51672130803,
  priced per mL) now joins it.
- The NDCs joined to the name are 8 per GM and 1 per ML. GM covers 89% of them, under rule 5's 90%.
  So all 9 NDCs get `mixed_units`, and CLOTRIMAZOLE-BETAMETHASONE CRM loses the Part D figure it had
  (8 rows).
- CMS's one average for the name already mixed grams of cream with millilitres of lotion. The rule
  now sees that mix. See owner call 1.

The 7 AMOX-CLAV products' 89 NDCs join `Amoxicillin-Clavulanate Potass|Amoxicillin/Potassium Clav`
by its cut name. CMS's one average covers their tablets (EA) and suspensions (ML), so they get
`mixed_units` and still show no figure. Their cards now give that reason instead of "no row".

*The recount, on the 2026-12-02 build, before and after.*

| | before | after |
|---|---|---|
| NADAC rows with a Part D figure | 19,937 (66.1%) | 20,024 (66.4%) |
| Part D names in `part_d_names` | 1,554 | 1,558 |
| Cards with no Medicare figure | 2,504 | 2,492 |
| Of them `reason.partd.no_row` | 321 | 300 |
| Of them `reason.partd.mixed_units` | 460 | 469 |
| "Not compared" because there is no Medicare figure (`none`) | 2,504 | 2,492 |
| Plain multiples at the start, then with the quantity set | 1,846, 2,291 | 1,856, 2,300 |
| Name-wide cards, then with the quantity set | 865, 978 | 868, 981 |
| Placeholder starts with no multiple | 583 | 582 |

On these cards:
- 13 cards gain a Part D figure: the three products of each of the four combinations, and the
  bismuth capsule.
- 8 move from `no_row` to `mixed_units`: the 7 AMOX-CLAV products and the clotrimazole lotion.
- 1 card, the clotrimazole cream, moves from a Part D figure to `mixed_units`.

All join changes together, on this build: +836 rows (125 names) and -44 rows (11 names); 19,232 rows
before them and 20,024 after (`counts.part_d_join_changes`). `cut_name` alone: +95 (5 names), -8
(1). The FX-05 name-wide test now tests 1,492 names and flags 270 (1,488 and 269 before).
`tools/sweep_rules.mjs` gives the same FX-11 tally as `docs/DATA-QUALITY.md`: 2,492 cards, no
`reason.fallback`, and the same 11 reason lines over their cap. `tools/fold_sweep.mjs` at 360×780,
in Chromium and in WebKit, finds no card whose first figure, Medicare figure or not-your-price line
is below the first screen. The lowest of each is 500, 737 and 777 px (778 in WebKit). The comparison
is below the first screen on 1,437 cards, 1,425 at decision 90.

*Spot checks (decision 12).* `tests/spotchecks.json` adds 13 checks. They were read on 2026-12-09
through CMS's data API (dataset `7e0b4365-fd63-4a29-8f5e-e0ac9f66a81b`, the same file as the CSV)
and the NADAC API:
- Each of the five names' 2024 average per unit and claims (`partd-cut-*`).
- Three rows' joins (`join-cut-*`): triamterene-HCTZ capsule 00527163201, the bismuth capsule
  61269038512, and clotrimazole-betamethasone cream 00168025815, now `mixed_units`.

`tools/reverify_spotchecks.py` re-reads them on every refresh.

**Owner calls.**
1. The clotrimazole-betamethasone cream. Default: rule 5 holds, so the cream loses the Part D figure
   that mixed its grams with the lotion's millilitres. Alternatives: bar a cut-name join onto a name
   that rows already join by name, which keeps the cream's figure from an average that mixes units;
   or leave the lotion out of the unit count, which hides the mix.
2. Which names may be cut. Default: only a name exactly as long as CMS writes one (30, or 31 with
   `*`), with only the last word shortened. Alternatives: any prefix, which would let
   `Drospirenone-Ethinyl Estradiol` stand for a three-substance product; or an abbreviation table
   (`Butalb`, `Metronid`), which would be a list kept by hand.
3. Two possible rows. Default: none is used, and the row says so (`ambiguous_cut_name`).
   Alternative: the one with more claims, which would guess.

**Sources.** CMS Medicare Part D Spending by Drug, data year 2024
(`DSD_PTD_RY26_P04_V10_DY24_BGM.csv`, published 2026-06-25), its Overall and maker rows; CMS's data
API for the same dataset, read on 2026-12-09. The NADAC file of 2026-12-02. FDA NDC Directory of
2026-12-02. Credit: the stage 2 review (claims F-B) and decision 75.

**Consequences.** Amends [decision 75](#75-a-drug-name-with-no-row-in-part-ds-file-does-not-say-why-cms-left-it-out):
a cut name is now matched, and `reason.partd.no_row` keeps its words.
- `tools/build_drugs.py`: `CUT_NAME_LEN`, `cut_names()`, `cut_prefix()`, `nadac_words()` and
  `PartD._cut_name()`; the reason code `ambiguous_cut_name`; and the join path `cut_name` in
  `counts.part_d_by_join` (95 rows).
- The methodology's join rules add the cut name (`#cut-names`).
- `tests/data.test.js` and `tests/pipeline.test.js` test the rule on the real file and on the
  pipeline fixture.
- `tools/mutate_pipeline.mjs` adds five mutants (T01 to T05), all killed.

## 92. Owner call: what Part D spent under a name (N7)

*Amends [decision 8](#8-the-part-d-join-is-by-name-helped-by-the-fda-ndc-directory-precision-over-recall)
for one figure: the name's total, never a figure for a product.*

*Amended by [decision 99](#99-the-final-stage-4-review-whose-total-it-is-one-fill-for-one-kind-of-count-and-a-year-that-turns): a name CMS files both plain and starred has no entry, a product whose own Part D row could not be picked has no total, a flagged average is said beside the total, and the note says what the total covers. Now 2,004 names (1,503 on the page), and 2,292 cards under 1,074 names.*

**Context.** Part D Spending by Drug gives each Overall row more than an average per dosage unit:
- the year's total spending (`Tot_Spndng`), claims (`Tot_Clms`) and beneficiaries (`Tot_Benes`);
- two averages, per claim and per beneficiary;
- each of these for five data years side by side.

OpenBill used only the newest year's average and claims. N7 asked what Part D spent under a name,
including for a drug NADAC does not list. REVLIMID is one: CMS files $4,179,511,486.30 under it for
2024, and the search said only that NADAC does not have it. Decision 8 ties every Part D figure to
a product. A total is a figure for a name: every strength, form, maker and route CMS files under it.

**Decision.**

*The data (schema `openbill.drugs/5`).* `part_d_totals` holds one entry per Part D name, keyed by
CMS's `Brnd_Name` exactly as written.
- *Which names.* An entry is built only for a name that is exactly an FDA proprietary name (a key of
  `fda_names`), or the FDA proprietary name of a prescription NDC in the NADAC file. "Exactly" means
  letter for letter, spacing and case aside. The name must have exactly one Overall row and a
  positive `Tot_Spndng` in the data year.
- *Left out.* A name with several Overall rows (`several_rows`, 30 names, such as Cipro, Dilantin,
  Geodon, Orencia and Zyvox) is left out: adding them up would be OpenBill's sum.
- *Records.* Each entry holds `brand_name`, `generic_name` and five `filed` records for the data
  year: `spending` (usd, no `per`), `claims` (per "claim"), `beneficiaries` (per "beneficiary"),
  `per_claim` and `per_beneficiary`.
- *Years.* `years` holds `[year, Tot_Spndng, Tot_Clms, Tot_Benes]` for each of the file's five years
  as values, with `null` where CMS leaves a cell blank. `sources.partd.totals_columns` names those
  columns.
- *Today.* 2,021 names, 387 of them generic names, since CMS files a generic under its generic name.
  105 names have no beneficiaries figure: CMS suppresses small counts.

*The card.* `partDTotal(rows, totals)` in `src/core/rules.js` gives a product a total only when all
of these hold:
- every NDC on the card is a prescription drug;
- every NDC with an FDA record carries the same FDA proprietary name, and an entry is under that
  name;
- every NDC joined to a Part D figure is joined to that same name;
- not every NDC was first marketed after the data year.

The block comes after the card's own figures, the comparison and the F4 estimate. It holds the label
"Medicare Part D total cost, 2024", the amount as CMS files it with its `filed` chip, "Medicare's
price is not your price.", "All strengths and forms under the name {name}. Gross, before rebates.
Includes what patients paid.", and its source line.
- Its `data-figure` is `partd-total`, never `medicare`.
- It is never divided into a per-unit or per-pack figure, never in a multiple or the comparison,
  never added up in My list, and never in a drug page's JSON-LD.
- "Use this number" quotes it in one sentence with its state and the not-your-price line
  (`cite.quote.partd_total`): "It is not a cost of this product or of any one fill."
- Today 2,403 cards show a total, under 1,108 names. 381 of them have no Medicare figure of their
  own. The showcase shows Aripiprazole's, $245,290,113.89. OZEMPIC 1 MG/DOSE (4 MG/3 ML) PEN shows
  $12,970,296,347 under Ozempic.

*The search.* For a name NADAC does not have (`search.absent`), when the name typed is exactly one
in the table, the screen adds three lines after the absent line (`search.total`,
`search.total.note`, `search.total.source`):

> Medicare Part D total cost in 2024, under the name Revlimid: $4,179,511,486.30 (filed). Medicare's
> price is not your price. All strengths and forms under the name Revlimid. Gross, before rebates.
> Includes what patients paid. CMS Medicare Part D Spending by Drug,
> DSD_PTD_RY26_P04_V10_DY24_BGM.csv, data year 2024, published 2026-06-25.

The search shows "lenalidomide" with no total, because NADAC has products of that name.

*The drug pages.* The static page shows the same block and a table of the name's five years:
total cost, claims and people with a claim, with "not filed" where CMS leaves a cell blank. Under
the table:
- what the table is not: a year's total moves with how many people took the drug, so it is not a
  price trend;
- that 2024 and the years before it are not on the same footing, because CMS changed what a
  claim's negotiated price is from January 1, 2024;
- the table's one source file.

Only the static pages show the five years and the claims and beneficiaries. `PAGES_REWRITTEN`
moves to 2026-12-09.

*The page carries less.* `pageDoc()` in `build.js` keeps the entries a card or the search shows
(1,537 of 2,021: 1,108 card names and 429 names only the search shows), each with its spending
record only. `tests/build.test.js` checks that the page's data unpacks to exactly
`pageDoc(data/drugs.json)`. The packed table is the third of `TABLE_KEYS`, after `part_d_names`
and `part_b_codes`. The cost to the page is in decision 93.

*Spot checks (decision 12).* Seven checks, read on 2026-12-09 through CMS's data API
(`partd-total-*`):
- Ozempic's 2024 spending (12970296347), claims (10417182), beneficiaries (1952637), per claim
  (1245.0868524) and per beneficiary (6642.451386);
- Revlimid's spending (4179511486.3);
- Eliquis's spending (20774929225).

`tools/reverify_spotchecks.py` reads `part_d_totals` with the column of each field
(`PARTD_TOTAL_FIELDS`).

**Owner calls.**
1. Widen decision 8 from product to name for this one figure. Default: show it, as a figure for the
   name, labelled so on every screen and in every quote. Alternative: hold N7, so nothing is shown
   at the name level and REVLIMID's screen says only that NADAC does not have it.
2. Where the block goes. Default: after the card's own figures, on every card. Alternatives:
   - In the Medicare figure's place on a card with none. This was tried. It reads as this product's
     figure. At 360×780 it put the figure on the first screen of 381 cards, and its not-your-price
     line below it on 6 (BANZEL 40 MG/ML SUSPENSION, CLEOCIN 2% VAGINAL CREAM, ENDOMETRIN 100 MG VAG
     INSERT, FYCOMPA 0.5 MG/ML ORAL SUSP, IMITREX 100 MG TABLET, TAMIFLU 75 MG CAPSULE).
   - In Sources and method only.
3. Which names. Default: any name CMS files on one Overall row of its own, exactly an FDA
   proprietary name, generic names included (387). Alternatives: trade names only, which leaves
   out the showcase's Aripiprazole; or summing a name's several Overall rows, which OpenBill would
   then be inventing.
4. Per claim and per beneficiary. Default: kept in the data and spot-checked, shown nowhere. Each
   averages every strength and form and reads like a price per fill. Alternative: show per claim
   on the card.
5. The five years. Default: on the static pages only, with the note that a total is not a price
   trend. Alternative: on the card too, which costs the page about four times the bytes.

**Sources.** CMS Medicare Part D Spending by Drug, data year 2024 and the four years before it
(`DSD_PTD_RY26_P04_V10_DY24_BGM.csv`, published 2026-06-25), and its methodology and data dictionary
(pd-01 to pd-05, pd-15, pd-20). CMS's data API, read on 2026-12-09. FDA NDC Directory of 2026-12-02.

**Consequences.**
- `src/core/totals.js` (`totalsName()`, `totalUnderName()`).
- `partDTotal()`, and `summarizeProduct()`'s `partd_total` when `opts.totals` is given.
- `formatFiledTotal()` in `src/core/money.js`.
- `searchTables()` passes `totals`; `searchScreen()` gives `total` and the three lines.
- `citeNumber()`'s `cite.quote.partd_total`.
- app.js `totalBlock()`, and drugpage.js `figTotal()` and `totalsTable()`.
- `pageDoc()` in build.js.
- 15 slots in `src/core/words.js`, and the methodology's `#join-part-d-total`.
- `tools/build_drugs.py` `part_d_totals()`, and `tools/fold_sweep.mjs` records `total` and
  `total_top`. With the block after the figures, no card starts its total on the first screen in
  Chromium or WebKit.
- `tests/totals.test.js` is new.
- The schema pins in `tests/data.test.js`, `tests/pack.test.js`, `tests/rules.test.js`,
  `tests/quality.test.js` and `tests/pipeline.test.js` move to `/5`.

## 93. Owner call: the page's gzip budget after N7

*Amends [decision 78](#78-owner-call-a-load-budget-for-the-page) for its byte budget only.*

**Context.** Decision 78 set `openbill.html` at 1,067,296 bytes gzipped, plus 5% (1,120,660 bytes),
and said a bigger page has to be a decision. Decision 90's page was 1,104,059 bytes. N7's totals
add a table the page must carry for the cards and the search that show one.

**Decision.** `GZIP_BUDGET` in `tests/perf.test.js` becomes 1,122,932 bytes, this build's
`openbill.html` gzipped at level 9. The test still fails at 5% over it. Decision 78's bounds on the
phone are unchanged, and this build meets them.

Measured from a local server that gzips like GitHub Pages, in Playwright's Chromium, median of 5,
decision 90's page (`b3f3f13`) and this one in the same run, twice with the order swapped:

| | Bound | Decision 90 | Now |
|---|---|---|---|
| `openbill.html` gzipped (level 9) | 1,120,660 B before, 1,179,078 B now | 1,104,059 B | 1,122,932 B |
| Phone (6× CPU, slow 4G): first card, from navigation | 8,395 ms | 7,249 and 7,392 ms | 7,349 and 7,774 ms |
| Phone: longest task | 600 ms | 236 and 266 ms | 244 and 341 ms |
| Phone: CLS | 0.1 | 0 | 0 |
| Phone, 6× CPU, no network: first card | | 2,663 and 3,094 ms | 3,023 and 2,966 ms |
| Desktop, no slowdown: first card | | 364 and 374 ms | 367 and 376 ms |

The page grows by 18,873 bytes gzipped (30,391 before gzip):
- about 17,000 of them are the totals, measured by building the page's data with and without
  `part_d_totals`;
- the rest is the new code and wording.

At slow 4G's 188,744 bytes a second, 18,873 bytes are about 100 ms. The first run's difference is
that. The second run had the new page first and was slower for both pages. The table is packed and
unpacked with the other two. The first card needs it, because the showcase shows Aripiprazole's
total, so it cannot wait for an idle moment.

**Owner calls.**
1. Raise the byte budget. Default: re-baseline to this build, because the phone's first card,
   longest task and CLS still meet decision 78. Alternatives:
   - Move the wording the page never shows out of its bundle (the methodology, static page, README
     and press slots, about 14.8 KB gzipped). That is a bundler change of its own.
   - Carry fewer totals: the search's 429, say. Then REVLIMID's screen would lose its total.
   - Hold N7.

**Sources.** `tools/measure.mjs` and `tools/serve-gz.mjs` (outside the repository, as decision 78's
measurements), run on 2026-12-09.

**Consequences.** `tests/perf.test.js`: `GZIP_BUDGET` = 1,122,932, with this decision in its
message. A later stage that adds bytes measures against this figure.

## 94. Owner call: Medicaid's average fill (N4)

*Amends [decision 23](#23-starting-quantity-30-per-ea-one-package-per-ml-or-gm-when-fda-agrees-else-1),
[48](#48-starting-quantity-by-dosage-form-preview-images-stay-png),
[49](#49-starting-quantity-case-packs-tablets-and-films-under-the-tongue-fda-listing-outliers),
[63](#63-a-placeholder-quantity-shows-no-multiple-no-estimate-and-no-paid-difference-fx-01),
[64](#64-a-product-starts-at-fdas-package-count-when-it-is-under-30-fx-02),
[85](#85-told-a-price-your-number-among-the-cards-figures-and-what-to-ask-at-the-counter-n2) and
[86](#86-every-cards-first-screen-after-the-sweep-f-c-fx-12s-last-items): a placeholder 1 gives way
to Medicaid's average fill where one is known.*

*Amended by [decision 99](#99-the-final-stage-4-review-whose-total-it-is-one-fill-for-one-kind-of-count-and-a-year-that-turns): no fill when fee-for-service and managed care count units more than 3 times apart (`types_disagree`), so 981 cards start at a fill, 189 stay placeholders and 3,284 oral solids show it; My list labels it `derived` and names its source.*

**Context.** 1,170 cards started at a placeholder 1 (decisions 63 and 86): products that are not an
oral tablet or capsule and have no one package amount in FDA's NDC Directory, such as inhalers,
suspensions, gels, eye drops and kits. Each showed the price of 1 gram, 1 mL or 1 each and compared
nothing until the reader typed the amount on their label. N4 asked for real fill sizes for these.
CMS's State Drug Utilization Data has them: state Medicaid programs report, per NDC and quarter, the
units they reimbursed and on how many prescriptions (fact sdud-01). Units over prescriptions is the
average amount of one Medicaid prescription.

**Decision.**

*The data (schema `openbill.drugs/5`, no bump).*
- `tools/fetch_sdud.py` finds State Drug Utilization Data's yearly datasets through the
  data.medicaid.gov metastore and downloads the national rows (State `XX`) of the newest four
  quarters: 2025 Q3 to 2026 Q2, 319,800 rows, 81,832 of them suppressed. It also downloads the
  Medicaid Drug Rebate Program's unit type for each NDC and quarter (331,263 rows). Both are cached
  with the manifest, checked row by row, and run by `fetch_all.py`.
- `build_drugs.py` sums, per NDC, the unsuppressed rows' Units Reimbursed, Number of Prescriptions
  and Total Amount Reimbursed over the four quarters and both utilization types. It writes them on
  the row as `medicaid_use`: three `filed` records (`units` per the NDC's unit type, `prescriptions`
  per prescription, `reimbursed` in dollars), the rebate program's `unit_types` and the count of
  `suppressed_rows`. The key is optional, so `/5` gains it with no bump; `tests/data.test.js` holds
  its contract. Today 27,793 rows carry it: 24,100 with prescriptions, 3,693 with every row
  suppressed.
- Two sources join `sources` and `SOURCE_INFO`: `sdud` (quarterly; stale 242 days after the newest
  quarter ends, since CMS posted 2026 Q2 147 days after it ended) and `mdrp` (quarterly; stale after
  183 days). They are in the methodology's source table and the footer, after the fee table.

*The rule* (`medicaid-fill`, `medicaidFill()` in `src/core/rules.js`, through `deriveRecord()`). A
product's fill is units ÷ prescriptions, summed over its NDCs whose one rebate program unit type is
NADAC's unit (`MDRP_UNIT_FOR`: TAB, CAP, TDP, SUP and EA count as each; ML and GM as themselves;
fact sdud-03). The record is `derived`, keeps the exact quotient and names its two inputs. There is
no fill, and the card says why, when:

| code | when | placeholders | oral solids |
|---|---|---|---|
| `no_data` | no NDC of the product has rows | 21 | 97 |
| `suppressed` | every row is suppressed, under 11 prescriptions (fact sdud-02) | 51 | 164 |
| `mixed_units` | NADAC prices the NDCs in different units | 12 | 0 |
| `units_disagree` | NDCs in another unit carry over a tenth of the prescriptions (`FILL_AGREE_SHARE` 0.9) | 85 | 8 |
| `few_prescriptions` | under 11 prescriptions in all | 0 | 0 |
| `below_package` | under half of FDA's smallest package in NADAC's unit (not for oral solids), or under 0.1 | 8 | 0 |
| `above_ceiling` | over 10 times FDA's largest package, or over 1,000 each, 5,000 mL or 1,000 g | 0 | 0 |
| `dollars_disagree` | the amount reimbursed is under a quarter of NADAC's price for the same units, or, less $22.17 a prescription, over 20 times it | 11 | 13 |

The last check catches units that are not NADAC's although the unit type is: AVONEX 30 MCG/0.5 ML
SYRINGE KIT (4 PACK) is counted per syringe where NADAC prices the kit (0.24 times NADAC's price),
and XCOPRI's dose packs, VOQUEZNA TRIPLE PAK and ORIAHNN per pack where NADAC prices a tablet or
capsule (24 to 76 times, after the fee allowance). Total Amount Reimbursed includes the dispensing fee and every payer's
share (fact sdud-04), so the fee allowance is the highest state fee in CMS's table, Alaska's upper
tier (fact mcd-14). The check also refuses 13 oral solids' lines: ten where the amount is far
above NADAC's price, such as new generics of dapagliflozin, teriflunomide and tofacitinib (23 to
72 times), and ISRADIPINE 5 MG CAPSULE and UNITHROID 25 MCG TABLET, under a quarter of it. Their
line goes, and the card is unchanged. Today 982 cards start at the fill (529 per each, 208 in grams, 245 in mL),
188 stay placeholders, and 3,285 oral solids show the fill on a line.

*The card at the fill.* `defaultQuantity()` gives `start: 'fill'` to a placeholder whose product has
a fill. The card starts at the fill rounded to one decimal, and:
- the first chip, pressed, reads "11.6 g, average Medicaid fill" (`qty.chip.fill`; its aria-label
  spells the amount and says it is the average amount of one Medicaid prescription), 44 px tall;
- the kicker reads "For 11.6 grams, Medicaid's average fill" and the note under the chips "This is
  Medicaid's average fill, not your prescription. Check your label.";
- under the chips: "Medicaid's average fill 11.6 g", its `derived` chip, and the source lines of its
  units reimbursed and prescriptions;
- nothing is compared until the reader taps a chip or types an amount, as on a placeholder (decision
  63): no multiple ("This is Medicaid's average fill, not your amount. Enter the amount on your
  label to compare."), no NADAC + median Medicaid fee estimate, no paid difference and no ladder
  (decision 85), and "Use this number" quotes no total;
- the two totals are set at 1.5rem, the size of a per-unit figure, until the reader sets the amount;
- a brand's generic is given per unit, with no gap line, and the class A link opens the generic at
  its own start (`cardGeneric()` in `src/core/related.js`; the search's second line likewise): the
  fill is the brand's, not the generic's;
- "this pack" appears nowhere: `{qty_phrase}` is "Medicaid's average fill of 11.6 grams";
- My list keeps the row at the fill as a stand-in, "Medicaid's average fill, not your
  prescription", and adds no total for it.

A placeholder with no fill keeps its own sentence and adds "Medicaid's average fill: We don't know
yet." and the code's reason. An oral tablet or capsule keeps 30, 60 and 90 (and FDA's count,
decision 64) and says under the chips "Medicaid's average fill for this product: 52.0 tablets",
`derived`, with its sources; it never changes the quantity. The details panel gives the fill, or why
there is none, on every card.

*The static pages.* A drug page keeps its own start (`fillStart: false`) and adds a second total,
"At Medicaid's average fill, 11.6 g", with its provenance and the fill's line and chip.

*The page carries less.* `pageDoc()` drops `medicaid_use` from the rows. The lowest NDC of each
product whose card uses the fill carries `medicaid_fill`: the two summed records without their
reasons, which the page writes again from how many NDCs were summed; or, for a placeholder with data
and no fill, `{ missing, code, reason }`. The dollars check is done at build time, so a fill it
refuses ships as missing.

*The fold* (decisions 70 and 86). The first sweep of the fill cards found "Medicare's price is not
your price." below 780 px on 21 cards, all brand inhalers and eye drops with a generic row (lowest
884 px, SPIRIVA HANDIHALER 18 MCG CAP): the generic's total at the brand's fill made the row longer,
and the three-digit ranges wrapped. With the generic per unit and the totals set smaller at the
fill, no card has its first figure, its Medicare figure or the line below the first screen, in
Chromium or WebKit (lowest line 772 px, ADVAIR HFA 115-21 MCG INHALER). How the two compare ends
below it on 1,451 cards. The do-not-switch line now leaves the row on 1 of 452 class A cards, TRUVADA
200 MG-300 MG TABLET; SPIRIVA HANDIHALER fits with it in the row.

*Spot checks (decision 12).* 16 entries, read on 2026-12-09 from the cached files and from the live
datastore, which agreed to the last digit: units, prescriptions and amount reimbursed (`sdud-*`)
and the unit type (`mdrp-*`) of ALBUTEROL HFA 90 MCG INHALER's 66993001968, FLUTICASONE PROP 50 MCG
SPRAY's 60505082901, AMOXICILLIN 400 MG/5 ML SUSP's 00143988701 and DICLOFENAC SODIUM 1% GEL's
43598097710. `tests/spotchecks.test.js` wants at least 8 `sdud` and 2 `mdrp`. Their hand check:

| product | units | prescriptions | NDCs summed | fill | chip |
|---|---|---|---|---|---|
| ALBUTEROL HFA 90 MCG INHALER | 123,706,027.862 g | 10,618,864 | 10 of 11 with rows (one counted per each) | 11.6496… | 11.6 g |
| AMOXICILLIN 400 MG/5 ML SUSP | 804,278,366.725 mL | 5,054,108 | 18 of 18 | 159.1336… | 159.1 mL |
| DICLOFENAC SODIUM 1% GEL | 401,778,528.217 g | 3,048,998 | 10 of 10 | 131.7740… | 131.8 g |
| FLUTICASONE PROP 50 MCG SPRAY | | | | none: NADAC prices 6 NDCs per gram and 6 per mL | |

ATORVASTATIN 20 MG TABLET keeps 30 with "Medicaid's average fill for this product: 52.0 tablets"
(194,775,804.497 over 3,746,284). [HAND-CHECK.md](HAND-CHECK.md#stage-4-medicaids-average-fill)
gives the rows to read.

*The load budget (decision 78).* `openbill.html` is 1,171,443 bytes gzipped, 48,511 more than
before N4 and inside decision 93's budget of 1,122,932 plus 5% (1,179,078); the headroom left is
7,635 bytes. `tools/measure.mjs 5`, served by `tools/serve-gz.mjs`, the page before N4 (base) and
this build (107fd0a164c0) in two runs, one in each order, medians of five:

| profile | first card, base | first card, N4 | longest task, base | longest task, N4 | CLS |
|---|---|---|---|---|---|
| phone, 6× CPU, slow 4G | 8,395 / 8,238 ms | 8,310 / 7,909 ms | 510 / 475 ms | 435 / 311 ms | 0 |
| phone, 6× CPU, no network | 2,831 / 2,667 ms | 2,745 / 2,697 ms | 312 / 307 ms | 292 / 283 ms | 0 |
| desktop | 361 / 342 ms | 376 / 361 ms | 80 / 81 ms | 80 / 82 ms | 0 |

The phone's first card is inside 8,395 ms, its longest task under 600 ms and CLS under 0.1. The
fill adds one small record to a product's lowest NDC and nothing to the first card's work.

**Owner calls.**
1. Two sources. Default: State Drug Utilization Data for the units and prescriptions, and the
   rebate program's unit type to tell which units are NADAC's. Alternatives: Part D's claims and
   dosage units (a name-wide figure, not a product's); or FDA's package sizes alone, which give no
   amount for 1,170 cards.
2. How many prescriptions must agree on the unit. Default: 0.9 of them (`FILL_AGREE_SHARE`, the
   Part D join's majority share), the others left out of the sums. Alternatives: every NDC must
   agree, which takes the fill from 19 more cards and 5 more lines; or any share, which would mix
   units.
3. The floor and the ceiling. Default: half of FDA's smallest package and 10 times its largest, in
   NADAC's unit, and 1,000 each, 5,000 mL or 1,000 g. Alternatives: no FDA check, which lets a unit
   ten times too small through; or a ceiling at FDA's largest package, which refuses real fills of
   several tubes.
4. The dollars check. Default: refuse under a quarter of NADAC's price for the same units, or over
   20 times it after $22.17 a prescription. Alternatives: no check, which shows AVONEX at a fill of
   4.4 syringes as kits and XCOPRI's packs as tablets; or a tighter factor, which also refuses new
   generics Medicaid pays well above NADAC. VOQUEZNA DUAL PAK, at 15 times, gets through (open
   issue).
5. What is held at the fill. Default: everything a placeholder holds (decision 63), until the reader
   taps or types. Alternative: compare at the fill, which would put a multiple on an amount no one
   was prescribed.
6. The chip. Default: "11.6 g, average Medicaid fill", one decimal, the record exact. Alternatives:
   a whole number, which reads as a package; or "Medicaid average: 11.6 g".
7. Oral tablets and capsules. Default: keep 30, 60 and 90 (decisions 48 and 64) and show the fill on
   a line. Alternative: start them at the fill too, which moves the showcase off 30 (decision 36).
8. My list. Default: a row at the fill is a stand-in with its own line and no total, as a
   placeholder's. Alternative: add the fill's total to the sum.
9. What the page carries. Default: one `medicaid_fill` per product, records without their reasons;
   the dollars check at build time. Alternative: the rows' `medicaid_use`, about four times the bytes.
10. The static pages. Default: keep their start and add a second total at the fill. Alternative:
    start them at the fill, which changes every page's headline figure and its preview image.
11. Freshness. Default: the two sources' cadence and stale limits in `SOURCE_INFO` and on the
    methodology page; the card's fill line carries its chip and dates but no freshness chip, since
    the fill is an average over a year. Alternative: a freshness chip on the line.
12. The kicker's cap. Default: 56 characters for "For {qty} {unit_plural}, Medicaid's average fill"
    (the others are 40). Alternative: "For 11.6 g, Medicaid's fill", which drops "average".
13. The fold at the fill. Default: the two totals at 1.5rem and the brand's generic per unit until
    the reader sets the amount; both are for an amount the reader did not set. Alternatives: move
    the generic row below the figures on fill cards; or shorten the source lines, which every card
    shares.

**Sources.** State Drug Utilization Data 2025 and 2026 (data.medicaid.gov, modified 2026-11-24) and
CMS's page about it (https://www.medicaid.gov/medicaid/prescription-drugs/state-drug-utilization-data),
facts:
- sdud-01: states report, per NDC and quarter, the units reimbursed, the number of prescriptions
  and the amounts reimbursed for covered outpatient drugs; State `XX` is the national total.
- sdud-02: counts under 11 are suppressed.
- sdud-03: units are counted in the NDC's unit type in the Medicaid Drug Rebate Program.
- sdud-04: Total Amount Reimbursed is Medicaid's and other payers' amount together, dispensing fees
  included.
- mcd-14: CMS's quarterly table of state reimbursement, whose highest standard fee is $22.17
  (Alaska).

Drug Products in the Medicaid Drug Rebate Program (data.medicaid.gov, modified 2026-11-09); NADAC
of 2026-12-02; FDA NDC Directory of 2026-12-02.

**Consequences.**
- `tools/fetch_sdud.py` (new), `fetch_all.py`, `cachelib.py`; `build_drugs.py` `read_sdud()`,
  `read_mdrp_unit_types()`, `medicaid_use_block()` and `counts.medicaid_use`;
  `reverify_spotchecks.py` lists the new entries for a person.
- `src/core/rules.js`: `medicaidFillInputs()`, `medicaidFill()`, `fillInputRecords()`,
  `formatFillAmount()`, the `FILL_*` constants and `MDRP_UNIT_FOR`, `defaultQuantity()`'s
  `fill`, `fill_chip` and `fill_use`, and `summarizeProduct()`'s `fillStart`; `cardGeneric()` in
  `related.js`; `cite.js`, `counter.js` and `list.js` treat the fill as held; 29 slots in
  `words.js`; `SOURCE_INFO.sdud` and `.mdrp`; `quality.js` counts the fills for
  `docs/DATA-QUALITY.md`, and `tools/sweep_rules.mjs` the cards each start reaches.
- `build.js` `pageDoc()`, `pageRow()` and `pageFills()`; app.js `fillInfoHtml()`,
  `fillPanelHtml()`, `fillSize()` and `genericQty()`; drugpage.js `fillFacts()`; the
  methodology's `#medicaid-fill` and its two sources.
- `tests/fill.test.js` (new, with the refusals and the suppressed path), the pipeline fixtures
  `sdud.csv` and `mdrp.csv`, and the pins in `rules`, `told`, `totals`, `data`, `pipeline`,
  `spotchecks`, `quality`, `site`, `sources`, `words`, `cite`, `list`, `generic` and `build`; the
  browser checks of the chip (its text, 44 px, no "this pack"), the lines, the held multiple, the
  generic row and the fold forms at the fill.

## 95. Owner call: price over time: the same-year check and the since-January line (N5)

*Amends [decision 1](#1-nadac-from-the-yearly-cumulative-csv-newest-as-of-date-only): NADAC is also
read from the yearly file of Part D's data year, and every weekly file of this year is kept per
row; and [decision 26](#26-inline-data-is-deflate-raw-and-base64-the-browser-floor): the page's data
carries each product's two results, not the weekly values or the 2024 file's.*

*Amended by [decision 99](#99-the-final-stage-4-review-whose-total-it-is-one-fill-for-one-kind-of-count-and-a-year-that-turns): the since-January block's label names the file's year, equal rounded totals are given per unit, the extreme form's quote has no same-year sentence, the chart's prices are the page's text, and the one-medicine sheet needed two columns of sources to stay on one page.*

**Context.** A Part D figure is the average of one calendar year, 2024, and the card's NADAC is from
this year's file. Part of a gap between them can be two years of price change. Decision 65 stops
the multiple where NADAC moved threefold this year (14 cards, TRESIBA FLEXTOUCH among them: 3.6
times today, about 1 in the same year), but every other card divides a 2024 figure by a 2026 one
and says nothing about time. N5 asked for the comparison in the same year and for how far this
year's NADAC moved.

**Decision.**

*The data (schema `openbill.drugs/5`, no bump).*
- `tools/fetch_nadac_year.py` (new; run by `fetch_all.py` after `fetch_partd.py`) reads Part D's
  data year from the manifest and downloads NADAC's own dataset of that year through the DKAN API,
  as `fetch_nadac.py` finds the current one: 2024, 52 weekly files from 2024-01-03 to 2024-12-25,
  129,680,716 bytes. It stops when a weekly file is not of that year or none is on or after 1 July.
- `build_drugs.py` reads the first weekly file on or after 1 July, 2024-07-03 (29,323 NDCs), and
  writes `row.nadac_same_year` on each current row priced there in its current unit, a `filed`
  record dated by that week with the rate's own effective date: 22,660 rows, none in another unit.
  `sources.nadac_same_year` names the file, its weeks and the mid-year week, and `stand_in` says how
  well one file stands in for the year: over the 19,799 NDCs priced in all 52 files, the median of
  |mid-year value − mean of the 52| ÷ that mean is 5.3%, the 90th percentile 14.3%. The spec's
  2.9% and 13.9% were not reproduced; the card states the build's own figures, which a new file
  recomputes.
- `row.nadac_history.weekly` keeps every weekly file of this year a row is priced in, as runs of
  `[first week, last week, per unit, effective date]`: 30,157 rows, 333,551 runs.
- `nadac_same_year` joins `SOURCE_INFO` (annual, stale 913 days after its last weekly file, as Part
  D's figure), the methodology's source table, the footer and the spot-check floors.

*The same-year check* (rule `same-year`, `sameYearNadac()` and `sameYearOf()` in
`src/core/rules.js`). On a Part D card whose comparison is in the plain, extreme or time-gap form,
Part D's average per unit for 2024 ÷ the product's NADAC in the 2024-07-03 file: of its NDCs priced
there in today's unit, the lower middle by value, ties by NDC. It is an `estimated` ratio through
`deriveRecord()`, with the stand-in, Part D's averaging across a name and its spending basis as
caveats. The card puts it under the comparison's first line, one paragraph with its chip and
"Medicare's price is not your price.":

> Same year: 2024 Part D $32.08457 per mL over NADAC $32.53955 per mL in the file of 2024-07-03 = 0.99 times

and the source line "OpenBill calculation · … · NADAC eff. 2024-06-19 (file of 2024-07-03, …)".
With no figure it says "Same year: We don't know yet." and why: none of the product's NDCs in that
file in today's unit (306 cards), NDCs that join more than one Part D figure (1), or, after Part D
publishes 2025, a held file of another year. At a quantity the reader sets, 1,986 cards show the
check (the showcase: 12.5× today, 13.0 times in the same year), 49 of them past the extreme bounds;
641 rest on fewer NDCs than today's, which the record's reason counts.

*The lead.* On a plain card with one multiple, "Most of this gap is time." leads the comparison when
the same-year multiple takes most of the gap away (`sameYearLeads()`): at both ends of the card's
multiple, the two are more than `SAME_YEAR_LEAD_FACTOR` (1.25) times apart, and the same-year one
is nearer 1 than the square root of the card's (|ln same| ≤ |ln card| ÷ 2). 180 cards, such as
ACITRETIN 10 MG CAPSULE (2.6× today, 1.6 times in 2024). The headline order is unchanged: the
extreme headline, then name-wide, then time, then this lead, then the plain first line.

*Since January* (rule `since-january`, `sinceJanuaryFirst()` and `productWeeklyMove()`). When the
product's weekly NADAC (in each weekly file, the lower middle of its NDCs' values) moved
`SINCE_JANUARY_FACTOR` (1.25) times or more this year, every NDC of it in the year's first file had
one value there, the card has one NADAC price today, and the two differ, the card adds a section
after the fee estimate (decision 70 keeps the estimate straight after the comparison):

> Since 2026-01-07: $487.79 to $135.50 for 1 package (15 mL)

both `filed`, both files' source lines, and "Both are NADAC as filed, in the weekly files of
2026-01-07 and 2026-12-02. OpenBill does not say why a price moves, and the NDCs under a product
can change from one weekly file to the next." No cause word ("shortage", "patent", "generic
entry" and the like) appears in any N5 slot; `tests/time.test.js` checks the slots and every line.
1,005 cards show it. Where some NDCs were not in the first file, a line says how many were.

*The static pages.* A drug page gives the same two blocks, and, where the product's weekly NADAC
moved 1.25 times or more (1,177 pages), a step chart and a table of every weekly file for one NDC,
the lower middle by today's price: an inline SVG with `role="img"`, an `aria-label` that names the
range and points to the table, presentation attributes only (no `style`), so the site's CSP is
unchanged; the table has one row per weekly file, "not in this file" where the NDC is missing.

*Use this number.* Where the card shows the check, the quote adds "In the same year, 2024, Medicare
Part D's average per tablet ($1.54994) was 13.0 times NADAC in NADAC's file of 2024-07-03
($0.11928); OpenBill's estimate, with one mid-year file standing in for the year. Medicare's price
is not your price.", and the lead's sentence where the card leads with it.

*The details panel.* The same-year multiple, its NADAC and the year's first file are three records,
each behind a summary of its own, as a group's further records are: the multiple alone is about
1,200 px at 360 wide, and ATORVASTATIN 10 MG TABLET's panel would pass its 13,000 px limit. It is
12,326 px now (12,004 before N5).

*The page carries less.* `pageDoc()` drops `nadac_same_year` and `nadac_history.weekly` from the
rows. The lowest NDC of a product carries `same_year` (`{ value, effective_date, ndcs }`, or
`{ ndcs: 0 }` for none) when its card can show the check at a quantity the reader sets, or shows a
negotiated price that a later date may end (2,345 products), and `since_january` when it has the
line (1,005). `sources.nadac_same_year.page_blocks` tells the core a product without a block has
no check. Both rebuild exactly the full data's records: `tests/time.test.js` compares every product
at its start and at 90.

*The fold* (decisions 70 and 86). The sweep of every card at its start, at 360×780 in Chromium and WebKit
(`tools/fold_sweep.mjs`), agrees in both: no card has its first figure, its Medicare figure or
"Medicare's price is not your price." below the first screen (lowest line 772 px, ADVAIR HFA 115-21
MCG INHALER, as after N4). 1,619 cards show the same-year check at their start; it never starts on
the first screen, so none shows its sentence there without its not-your-price line. How the two
compare ends below the first screen on 1,451 cards, as before (lowest 980 px, CELESTONE SOLUSPAN
30 MG/5 ML). The check sits inside the comparison and the since-January line after the fee
estimate, so neither moves a hero figure. On paper, the drug page's one-medicine sheet lists ten
sources in its footer; they are set closer (`line-height: 1.25`), so it stays on one Letter page.

*Spot checks (decision 12).* Three `same-year-*` entries, read from the cached 2024 file with
Python's csv module: TRESIBA FLEXTOUCH 100 UNIT/ML's 00169266015 at $32.53955 per mL, the
showcase's lower middle 43598096730 at $0.11928, and METFORMIN HCL 500 MG TABLET's 62135068090 at
$0.01520, all effective 2024-06-19. `tests/spotchecks.test.js` wants at least 3, and
`tools/reverify_spotchecks.py` re-reads them from the 2024 dataset's API at its mid-year week.
[HAND-CHECK.md](HAND-CHECK.md#stage-4-price-over-time) gives the rows and the arithmetic.

*The load budget.* The page grows by 25,076 bytes gzipped; [decision 96](#96-owner-call-the-pages-gzip-budget-after-n5).

**Owner calls.**
1. Which cards show the check. Default: a Part D card in the plain, extreme or time-gap form.
   Alternatives: every Part D card, which puts a multiple back on the name-wide cards decision 66
   took it from (981); or only the time-gap cards (14), where the need is plainest.
2. When "Most of this gap is time." leads. Default: on a plain card with one multiple, the two more
   than 1.25 times apart and the same-year one nearer 1 than the square root of the card's (180
   cards). Alternatives: any same-year multiple under the card's (more cards, including some
   where time explains little); or never, leaving the reader to compare the two lines.
3. When the since-January line shows. Default: the product's weekly lower median moved 1.25 times
   or more this year; one value across its NDCs in the first file; one price today; the two differ
   (1,005 cards). Alternatives: any change (most cards, mostly cents); or decision 65's 3 times (a
   few dozen).
4. Where the chart and table go. Default: the static pages only, on the 1,177 products that moved
   1.25 times or more. Alternatives: every drug page (5,950 tables of 48 rows); or the card too,
   which would carry the weekly values in the page (decision 26's bytes, below).
5. What the page carries. Default: one `same_year` and one `since_january` per product, from the
   build, marked by `page_blocks`. Alternative: the rows' `nadac_same_year` and weekly runs, many
   times the bytes.
6. Freshness. Default: the 2024 file's cadence and stale limit in `SOURCE_INFO` and on the
   methodology page, and no freshness chip on the check: it is as old as Part D's figure on purpose.
   Alternative: a chip on the line.
7. A product whose NDCs join more than one Part D figure. Default: "We don't know yet" and why (1
   card). Alternative: a range of same-year multiples.

**Sources.** NADAC (National Average Drug Acquisition Cost) 2024, data.medicaid.gov dataset
99315a95-37ac-4eee-946a-3c523b4c481e, file `nadac-national-average-drug-acquisition-cost-12-25-2024.csv`,
retrieved 2026-12-09; facts:
- nadac-34: data.medicaid.gov keeps one NADAC dataset per calendar year, each stacking that year's
  weekly files (the 2024 one: 52, from 2024-01-03 to 2024-12-25), so the year Part D's figures cover
  has a NADAC of its own.
- nadac-35: one weekly file stands in for the year; how far it is from the year's mean is measured
  on the data itself (above).
- pd-15: Part D's figures are a calendar year's (2024-01-01 to 2024-12-31 in the file of 2026-06).
NADAC 2026 of 2026-12-02 (nadac-14, nadac-28: the weekly files of this year); Part D 2024.

**Consequences.**
- `tools/fetch_nadac_year.py` (new), `fetch_all.py`, `cachelib.py`, `fetch_nadac.py` (the dataset
  finder shared); `build_drugs.py` `read_same_year()`, `same_year_rows()`, the weekly runs and
  `counts.nadac_same_year`; `reverify_spotchecks.py` reads the 2024 dataset at its mid-year week.
- `src/core/rules.js`: `sameYearNadac()`, `sameYearOf()`, `sameYearLeads()`,
  `sinceJanuaryFirst()`, `productWeeklyMove()`, `SAME_YEAR_FORMS`, `SAME_YEAR_LEAD_FACTOR`,
  `SINCE_JANUARY_FACTOR`, the rules `same-year` and `since-january`, and `summarizeProduct()`'s
  `same_year` and `since_january`; `cite.js`; `SOURCE_INFO.nadac_same_year`; 29 slots in
  `words.js`.
- `build.js` `pageDoc()`, `pageRow()` and `pageTimes()`; app.js `sameYearHtml()`, `sinceHtml()`
  and the panel's records; drugpage.js `figSameYear()`, `figSince()`, `weeklySection()` and
  `weeklyChart()`; the methodology's `#same-year`, `#since-january` and the new source;
  `tools/fold_sweep.mjs` measures the check's line.
- `tests/time.test.js` (new), the pipeline fixture `nadac_2024.csv`, and the pins in `rules`,
  `data`, `pipeline`, `spotchecks`, `quality`, `site`, `sources`, `cite`, `build` and `totals`; the
  browser checks of TRESIBA's check and since line, the lead, the missing path, the hero's order
  and the panel's height.

## 96. Owner call: the page's gzip budget after N5

*Amends [decision 93](#93-owner-call-the-pages-gzip-budget-after-n7), and through it
[decision 78](#78-owner-call-a-load-budget-for-the-page), for the byte budget only.*

**Context.** Decision 93 set `openbill.html` at 1,122,932 bytes gzipped, plus 5% (1,179,078). N4
left 7,635 bytes of that. N5 adds 25,076 bytes gzipped (48,320 before gzip): 1,196,519 bytes, 17,441
over.

**Decision.** `GZIP_BUDGET` in `tests/perf.test.js` becomes 1,196,519 bytes, this build's
`openbill.html` gzipped at level 9. The test still fails at 5% over it. Decision 78's bounds on the
phone are unchanged, and this build meets them.

Measured with `tools/measure.mjs 5`, the page served by `tools/serve-gz.mjs` (gzip as GitHub Pages
does), in Playwright's Chromium, medians of five, the page before N5 (the HEAD of the branch, after
N4) and this one in the same run, twice with the order swapped. The page measured is this build's
but for its build id (12 hex digits, which change with every file under `src/`), 1,196,517 bytes:

| | Bound | Before N5 | N5 |
|---|---|---|---|
| `openbill.html` gzipped (level 9) | 1,179,078 B before, 1,256,344 B now | 1,171,443 B | 1,196,519 B |
| Phone (6× CPU, slow 4G): first card, from navigation | 8,395 ms | 7,898 and 7,878 ms | 7,982 and 8,055 ms |
| Phone: longest task | 600 ms | 319 and 313 ms | 314 and 333 ms |
| Phone: CLS | 0.1 | 0 | 0 |
| Phone, 6× CPU, no network: first card | | 2,724 and 2,522 ms | 2,754 and 2,645 ms |
| Desktop, no slowdown: first card | | 393 and 366 ms | 407 and 374 ms |

About 21,300 of the 25,076 bytes are the page's two N5 blocks, measured by packing the page's data
with and without them (`same_year` on 2,345 products, `since_january` on 1,005); the rest is the
code and wording. At slow 4G's 188,744 bytes a second, 25,076 bytes are about 133 ms; the first card
came 84 and 177 ms later. The work before the first card did not grow: unpacking, linking and the
showcase's summary cost what they cost before, within the runs' spread. The showcase shows both
blocks, so they cannot wait for an idle moment.

**Owner calls.**
1. Raise the byte budget. Default: re-baseline to this build, because the phone's first card,
   longest task and CLS still meet decision 78. Alternatives:
   - Carry no since-January block on the page (about 5.8 KB): the card would lose the line and the
     drug pages keep it.
   - Carry the same-year block only for cards that show the check at their start (1,619 of the
     2,345), so a card the reader sets to an amount would lose it.
   - Move the wording the page never shows out of its bundle (decision 93's first alternative).
   - Hold N5.

**Sources.** `tools/measure.mjs` and `tools/serve-gz.mjs` (outside the repository, as decision 78's
measurements), run on 2026-12-09.

**Consequences.** `tests/perf.test.js`: `GZIP_BUDGET` = 1,196,519, with this decision in its message.
A later stage that adds bytes measures against this figure; 5% over it is 1,256,344 bytes.

## 97. Static pages: discovery, titles, structured data and dates (FX-17)

*Amends [decision 42](#42-json-ld-uses-drugcost-not-offer-or-pricespecification) and
[decision 44](#44-no-robotstxt-for-a-project-site-the-sitemap-is-submitted-instead).*

**Context.** FX-17 of the stage 4 audit plan gathers 26 findings about the website's static pages:
how search engines find them, their titles and descriptions, their structured data and their dates.
Some were fixed by earlier stages. Each was checked against this commit and a full build of the site
(`node tools/site.mjs --no-og`: 5,950 drug pages, 327 class pages, 27 letter pages, the two new
indexes, the press kit and the help page; 6,228 URLs in the sitemap).

**Decision.**

*Dates (SITE-08).* Fixed by [decision 55](#55-the-refresh-harness-page-dates-smaller-preview-images-and-ci-hardening):
"Data changed" is the last commit touching `data/drugs.json`, and a page's date is the later of that
and `PAGES_REWRITTEN`. That date is now also the page's "Page updated" in its footer and its JSON-LD
`dateModified`, which `buildModel()` takes from `tools/site.mjs` instead of working it out again.
`PAGES_REWRITTEN` becomes 2026-12-09, because this decision rewrites what every page says. The site
was built twice in a copy of the repository, before and after a commit that touched only code,
dated eleven days later: the two builds give every page the same dates and the same sitemap.

*Descriptions (SITE-06).* Fixed in stage 2 (#11): a description that carries "Medicare's price is
not your price." ends it within its first 160 characters. Of 6,308 pages, 3,780 carry it, and it
ends by character 160 on every one. `tests/site.test.js` now checks every page's description,
not a sample.

*Structured data (SITE-04, SITE-24).* schema.org's `Drug` has no `cost` property, so the `DrugCost`
entries were on a type that does not take them. A drug page's `@graph` now starts with a `WebPage`:
its `name` and `description` are the page's title and meta description, its `url` and `@id` the
canonical address, with `inLanguage`, `isPartOf` (the `WebSite`), its `breadcrumb`, `dateModified`,
`mainEntity` (the `Drug`) and `mentions` (the `DrugCost` entries). Then come the `BreadcrumbList`,
the `Drug` without `cost`, and the `FAQPage` where the page has questions (owner call 1). Each
`costOrigin` names the file and the date OpenBill retrieved it: the NADAC entry reads "CMS NADAC, the
average of retail pharmacies' invoice prices, file 2026-12-02
(nadac-national-average-drug-acquisition-cost-12-02-2026.csv, retrieved 2026-12-03), effective
2026-11-18, …"; Part D, Part B and the negotiated prices name theirs the same way. A
`costCategory`, which only a reimbursement cap has, is the full schema.org URL. A class page is a `CollectionPage` whose `mainEntity` is the `DrugClass`,
each of its drugs with an `@id`; a letter page and the two indexes are `CollectionPage`s with their
breadcrumbs. `tests/schemaorg.js` holds the types, properties and enumeration values OpenBill uses,
as schema.org defines them, and `ldProblems()` names anything else; over the 6,308 pages it found
none. Google's Rich Results test was not run: it reads a page on the web, and these are not deployed
yet.

*Discovery (SITE-02, SITE-16, J18).* A crawler reads `robots.txt` only at the root of a host, and
this site's host, `destinjones.github.io`, has no user site (its root and `/robots.txt` answered 404
on 2026-12-09). So the generator writes `robots.txt` only when the site sits at a host's root, and
`node tools/site.mjs --robots` prints the one that host's owner could publish, which allows every path
and names `https://destinjones.github.io/openbill/sitemap.xml` (owner call 2). `VERIFICATION` in
`src/build/discovery.js` holds a Google and a Bing token, both empty: with a token there, the build
writes `google<token>.html` or `BingSiteAuth.xml` in the format each search engine asks for, and a
token in any other shape stops the build (owner call 3). Two new pages list everything: `drugs/`,
every letter with its count of products, and `class/`, every FDA class with its count and the 1,148
products that have none. The footer of every static page links both, and the app's and
methodology's "A–Z" links lead to `drugs/`. Both are in the sitemap. A drug page has an "On this
page" row right after "What to ask": its sections, then "Search all drugs".

*The home page (SITE-03).* The page's `h1` is the stamp, "OpenBill drug price receipt"; the card's
title is an `h2`, so a reader landing on the example card is not told the page is about
aripiprazole. Its `<title>` is "OpenBill: public US drug price figures, each with its source and
date" (`app.title`) while the example shows, and "<name>: OpenBill" once a reader opens a drug. Every
page has a favicon, a receipt with a torn foot in the stamp's ink, as an SVG inside the page
(`FAVICON` in `src/core/config.js`), so it adds no request.

*Press contact (SITE-13).* The press kit sends questions and interview requests to a new GitHub issue
form, `question.yml` (what kind, the question, any deadline), says it needs a GitHub account and is
public, and says OpenBill gives no email address or phone number. No address was made up.

*The rest.*
- SITE-09, titles: done in stage 2. 2,897 titles are longer than 70 characters, because owner call 74
  keeps each product's whole name in its title.
- SITE-21: `cmpNatural()` reads "3,000" as one number, so CREON 3,000 comes before CREON 12,000 (138
  names have a number with a thousands comma). The letter, class and index lists use it.
- SITE-22: the site's preview card (`og/site.png`) shows no drug's figure, only what OpenBill is, its
  count of products, the NADAC file and "Medicare's price is not your price."
- W21: "Wrong? Tell us" on the card and the drug pages says it opens a GitHub issue, needs a free
  account and can be read by anyone, and every issue form says it is public.
- J24 and the print chrome FX-17 asks to check: a printed static page hides the skip link, the
  breadcrumbs, the letters, the "On this page" row and the footer's links.
- J20 is N3 ([decision 88](#88-my-list-one-list-one-sheet-to-bring-n3)); A19 and A21 were fixed in
  stage 1 (#9).
- Not done: SITE-10, a page for a product that has left NADAC (about 7 a week): the 404 page says a
  drug may have left the file, and a tombstone needs a list kept across refreshes (owner call 4).
  SITE-14, SITE-18, SITE-19, J19, J23, A12, A22 and A24 are named in the plan with no text, and no
  copy of the audit's own entries was found, so they are left for whoever has it.

*The page's size and first screen.* `openbill.html` is 1,197,794 bytes gzipped, 1,275 more than
[decision 96](#96-owner-call-the-pages-gzip-budget-after-n5)'s 1,196,519 and well under the test's
limit of 1,256,344, so the budget stays. The bytes are the favicon, the report note and the heading
and title code. Measured as decision 96 was (`tools/measure.mjs 5`, the page served gzipped by
`tools/serve-gz.mjs`, before and after in the same run, twice with the order swapped), the phone's
first card came 7,922 and 7,946 ms after navigation (before: 8,016 and 8,061; decision 78's bound is
8,395). Its longest task was 308 and 316 ms (before: 308 and 332; bound 600), and CLS was 0. The
fold sweep of every card at 360×780 (`tools/fold_sweep.mjs`) gives the same results as after
[decision 95](#95-owner-call-price-over-time-the-same-year-check-and-the-since-january-line-n5), in
Chromium and in WebKit: no first figure, Medicare figure or "Medicare's price is not your price."
below the first screen (lowest line 772 px, ADVAIR HFA 115-21 MCG INHALER); how the two compare ends
below it on 1,451 cards.

**Owner calls.**
1. The `FAQPage`. Default: kept, as decision 52 has it: its answers are the page's own, and it says
   what the page answers. Alternatives: drop it, since Google has shown FAQ rich results only for
   well-known government and health sites since 2023, so it may never show as one; keep it only on
   pages with three or more questions.
2. `robots.txt` and the favicon in Google's results. Both belong to the host: Google shows one
   favicon per host, from its root. Default: none written for this project site; `--robots` prints
   the file. Alternatives: create the user site (`destinjones.github.io`, a repository of that name)
   with that `robots.txt` and an icon at its root; move OpenBill to its own domain, where the build
   writes `robots.txt` itself and the favicon is its own.
3. Search engines' verification. Default: no tokens, so no files; the sitemap is submitted in Google
   Search Console and Bing Webmaster Tools, for which the owner signs in. Alternatives: put the
   tokens in `VERIFICATION`, which commits them to a public repository (they prove ownership, they
   are not secrets); verify by DNS, which needs a domain of one's own.
4. Tombstones for products that leave NADAC. Default: none yet; the 404 page explains. Alternatives:
   keep a list of departed slugs in the repository and write each a `noindex` page that says when it
   left and links its class; or a 301, which GitHub Pages cannot send.

**Sources.** schema.org's `Drug`, `DrugCost`, `WebPage`, `CollectionPage` and `DrugClass` pages and
Google Search Central's page on favicons, read on 2026-12-09; the live site and its host checked the
same day.

**Consequences.** `src/build/drugpage.js`: `pageLd()`, `websiteLd()`, `jumpNav()`,
`renderAzIndexPage()`, `renderClassIndexPage()`, `AZ_INDEX_PATH`, `CLASS_INDEX_PATH`, and `buildModel()`
takes `pagesDate`. `src/build/discovery.js` is new. `src/core/related.js`: `cmpNatural()`.
`src/core/config.js`: `FAVICON`. New slots: `index.az.*`, `index.class.*`, `index.search`,
`report.note`, `og.site_head`, `og.site_sub`; changed: `jsonld.nadac`, `og.image_alt_site`. The app's
card titles are `h2`. `.github/ISSUE_TEMPLATE/question.yml` is new. Tests: `tests/schemaorg.js`,
`tests/jsonld.test.js`, `tests/discovery.test.js`, and the site, build, press, help, report, related
and browser tests.

## 98. Owner call: a weekly refresh that proposes a pull request and never merges

*Amended by [decision 99](#99-the-final-stage-4-review-whose-total-it-is-one-fill-for-one-kind-of-count-and-a-year-that-turns): a new quarter's spot checks and a new year's help review are named in the pull request, whose `test` check stays red until they are done, in place of a red run; `propose` looks for the branch's pull request or issue before it opens one.*

**Context.** A refresh has been a person running seven commands (CONTRIBUTING.md, "Refreshing the
data"). CMS posts each weekly NADAC file before the Wednesday it is dated: by the Last-Modified
headers of the 48 files of 2026 on download.medicaid.gov (2026-05-20's address answers 404), every
one was there by the Tuesday before. Most came on Tuesday between 11:00 and 16:00 UTC, the latest on
Tuesday 2026-05-12 at 22:02 UTC, and the two newest on Monday evening.

**Decision.** `.github/workflows/refresh.yml` runs every Wednesday at 15:17 UTC and by hand
(`workflow_dispatch`), from `main` only. Two refreshes never run at once, and one that has started
finishes. It has three jobs, each with only the permissions it needs:

- `refresh` (contents: read) checks out `main`, restores CI's LFS cache, runs
  `tools/fetch_all.py --require-online` with nothing cached, then `build_drugs.py`,
  `check_refresh.py`, `reverify_spotchecks.py` (decision 12's spot checks, which `node --test` then
  holds to their floors, at least ten), `node build.js`, `node build.js --check`, `node --test` and
  the website build. Any failure stops the run, red; its notes are kept as an artifact. If the NADAC
  file is the one `main` has, every check still runs, and a green run proposes nothing and says so in
  a notice. Otherwise it keeps exactly five
  files: `data/drugs.json`, `tests/spotchecks.json`, `openbill.html`, `methodology.html` and
  `docs/DATA-QUALITY.md`.
- `push` (contents: write) runs no package and no repository code. It checks that the file date is a
  date, puts the five files in place, commits them and pushes `data/refresh-<file date>`. It never
  pushes `main`. If that branch is already on GitHub it pushes nothing. The token reaches git in the
  environment of that one step and is never written to `.git/config`. It then saves the new
  `data/drugs.json` in CI's LFS cache, under CI's own key, in `main`'s scope.
- `propose` (contents: read; pull-requests, issues and actions: write) does not check the repository
  out. It opens a pull request into `main` whose body has the checks' summary and the showcase's
  figures. If GitHub refuses, it opens an issue with the compare link instead. Then it runs CI on the
  branch with `gh workflow run ci.yml`.

Nothing merges it: a person approves the pull request's CI runs, does what a refresh still needs by
hand (the Part B, negotiated-price and fee spot checks at a new quarter, the README's figures if
`showcase.mjs` says so, the hand check) and merges. Every value from GitHub reaches a script through
`env`, never written into a `run:` line. The Actions are pinned as in the other workflows.

What GitHub's documentation says about the checks (read on 2026-12-09):
- A push or pull request made with the workflow's `GITHUB_TOKEN` starts no workflow, except that a
  pull request opened with it gets its `pull_request` runs in an approval-required state. Someone
  with write access starts them with "Approve workflows to run".
- `workflow_dispatch` and `repository_dispatch` always start a run. But the checks of a
  `workflow_dispatch` run on a pull request's head branch do not appear in the pull request's checks
  section, and they do not satisfy a required status check, even when they pass on the head commit.
  A required check counts only from `push`, `pull_request`, `pull_request_review`,
  `pull_request_target`, `deployment` or `deployment_status` (and `merge_group` for a merge queue).
- The same page says a required check must have completed successfully in the repository within the
  past seven days.

So the CI run the refresh starts on the branch is an early signal. The required checks `test` and
`links` come from the pull request's own run, once a person approves it. A personal access token or
a GitHub App token would start that run without the approval (owner call 2).

Git LFS, from GitHub's billing documentation: the free plan includes 10 GiB of storage and 10 GiB of
bandwidth a month. Only downloads count as bandwidth. Every version of a file that is pushed is
stored. `data/drugs.json` is 138,503,869 bytes on the NADAC file of 2026-12-02, and this clone's
history holds 11 versions, 790 MB in all, if every one was pushed.

| Cadence | Stored a year | 10 GiB reached after |
|---|---|---|
| weekly | 52 × 138.5 MB = 7.20 GB (6.71 GiB) | about 71 refreshes, 16 months |
| every two weeks | 3.60 GB (3.35 GiB) | about 2.7 years |
| monthly | 1.66 GB (1.55 GiB) | about 6 years |

These are at today's size; the file has grown from 35 MB to 138.5 MB since October. Bandwidth: CI,
the deploy and the external-links check restore the LFS object from the cache. Without the `push`
job's save, the new object misses the cache in each scope it is first needed in: CI on the branch
(two jobs), on the pull request (two) and on `main` after the merge (two). That is about 6 × 138.5 MB,
0.83 GB a refresh, about 3.6 GB a month. With the save, a weekly refresh's automation downloads close
to nothing. A cache unused for seven days is evicted, and the weekly runs use it well within that.
Clones by people still count.

**Owner calls.**
1. The cadence. Default: weekly, as the brief asks, which fits the free storage for about 16 months
   at today's size. Alternatives: every two weeks or monthly (cron cannot say "every other
   Wednesday": a step would skip odd weeks); weekly runs that open a pull request only when a
   reader-visible figure moved; buy LFS storage when the time comes; move old data out of LFS (a
   release asset per refresh), which keeps the repository's storage flat.
2. How the pull request's CI starts. Default: `GITHUB_TOKEN`, so a person clicks "Approve workflows to
   run" on each refresh pull request. Alternatives: a fine-grained personal access token or a GitHub
   App's token in a secret, which starts CI without the click but is a credential to look after.
3. GitHub's setting. Default: off until the owner turns on Settings > Actions > General > Workflow
   permissions > "Allow GitHub Actions to create and approve pull requests"; until then each refresh
   opens an issue with the compare link. Nothing here changes it.

**Sources.** GitHub Docs: "Triggering a workflow" (events made with `GITHUB_TOKEN`), "Troubleshooting
required status checks" and "Git LFS" billing, read on 2026-12-09. download.medicaid.gov's
Last-Modified headers for the 2026 weekly files, read on 2026-12-09.

**Consequences.** `.github/workflows/refresh.yml` is new; `ci.yml` keeps its `workflow_dispatch`.
`tests/yaml.js` reads the subset of YAML the repository's workflows and issue forms are written in,
and agreed with PyYAML 6.0.2 on all of them. `tests/workflows.test.js` checks the refresh's
triggers, permissions, step order, the five files, the branch name, the issue fallback and the cache
key, and runs the push and propose scripts with `git` and `gh` stubbed. Nothing in this repository
was run on GitHub, and no setting was changed.

## 99. The final stage 4 review: whose total it is, one fill for one kind of count, and a year that turns

*Amends [decision 92](#92-owner-call-what-part-d-spent-under-a-name-n7),
[94](#94-owner-call-medicaids-average-fill-n4),
[95](#95-owner-call-price-over-time-the-same-year-check-and-the-since-january-line-n5) and
[98](#98-owner-call-a-weekly-refresh-that-proposes-a-pull-request-and-never-merges), and corrects a
count in [decision 91](#91-part-d-names-cms-cut-at-30-characters).*

**Context.** Four reviewers read stage 4 on the NADAC file of 2026-12-02, one each for honesty, numbers,
behaviour and code. They reported 20 findings. Each was reproduced before anything changed. 19 were
right and are fixed here with a test; one (F6) was right about the product and its proposed cure was
not taken (owner call 4). Then the page and the static pages were read with the clock at 2026-12-31
and at 2027-01-02, still on the file of 2026-12-02, and that found two more faults.

**Decision.**

*Part D totals (decision 92).*
- *The starred names.* CMS files 17 of the names twice, once plain and once with a star. For 2024
  "Imitrex" has $28,423.89 and "Imitrex*" $5,135,591.41. Four IMITREX cards showed the plain row's as
  "all strengths and forms under the name". `part_d_totals()` now leaves such a name out and counts it
  (`counts.part_d_totals.starred_row`).
- *Whose name it is.* A product none of whose NDCs joined a Part D figure gets no total when the join's
  own reason says that more than one row could be the product's (`PARTD_UNPICKED` in
  `src/core/rules.js`), that CMS files it under another name, or, for a generic, that the row of this name
  is another medicine's.
- *CMS's outlier flag.* CMS flags a name's average per unit as an outlier. The total block said the
  total of the same name with no word about it, one line under "we do not use it". The entry now carries
  `outlier` (true, false, or null where CMS leaves the flag blank), and the card, the search's screen,
  the drug page and "Use this number" add "CMS flags its 2024 average per unit under this name as an
  outlier. The claims behind that average are in this total." 81 cards, 46 names.
- *What the total is.* Its note now says "every claim in 2024. It is not a cost of this product or of
  any one fill."; only the quote said so before.
- Today 2,004 names have an entry, 1,503 of them on the page, and 2,292 cards show a total under 1,074
  names. 297 of the cards have no Medicare figure of their own.

*Medicaid's average fill (decision 94).*
- VOQUEZNA DUAL PAK started at "7.2 each". Its fee-for-service rows count packs and its managed care
  rows count tablets and capsules, so the sum averages two kinds of unit. `medicaid_use` now carries
  `fee_for_service` (`[units, prescriptions]` of the rows whose Utilization Type is FFSU, fact
  sdud-05), and `medicaidFill()` refuses with `types_disagree` when the two programs' units a
  prescription are more than `FILL_TYPE_FACTOR` (3) times apart and each has over a tenth of the
  prescriptions. It refuses two products: that one, now a placeholder that says why, and the line on
  NORVASC 5 MG TABLET. Today 981 cards start at the fill, 189 stay placeholders, and 3,284 oral solids
  show the line.
- My list said "Medicaid's average fill" with no state chip and no source. The row, the copied text and
  the sheet now say "derived", and the sources name State Drug Utilization Data's file.

*Price over time (decision 95).*
- Two totals that round to the same cents ("$1.30 to $1.30") are given per unit, as filed.
- On the extreme form, "Use this number" said that OpenBill gives no multiple to cite and then gave the
  same-year one. It now leaves that sentence out; the card still shows the check with its own caveat.
- *The year's turn.* From 1 January until the new year's first NADAC file is in the page, the newest
  file is last year's. The block's label said "Average invoice price this year" over prices of 2026. It
  now names the file's year: "Average invoice price, 2026". The methodology says "the current NADAC
  year". Everything else on the two days was right: ELIQUIS's 2026 price until 31 December and 2027's
  after it, OZEMPIC's Part D figure with its same-year check until 31 December and its first negotiated
  price, uncompared, after it, ENTRESTO's leaving, and the ages of the files. A static page has no
  clock: it judges the price in force on its NADAC file's date and names every date it uses.
- *A tab left open.* The page read its clock once, at load, so a tab opened on 31 December went on
  showing 2026's negotiated price as the one in force, and yesterday's ages, on every card opened
  after midnight. `readClock()` in `src/app/app.js` reads it again at each address.
- *The first screen on those two days* (decisions 70 and 86). On 2027-01-02 71 cards lead with a negotiated
  price, against 37 the week before, and every NADAC figure carries its "stale" chip. The sweep of
  every card on both days still has no first figure, Medicare figure or not-your-price line below 780 px;
  the lowest line is at 779 px (ANORO ELLIPTA 62.5-25 MCG INH), so a taller card there has no room left.

*The pages.*
- The headings inside a card are one level under the medicine's name (`h3`, and `h4` in the help
  panel), so a screen reader's list of headings has them under it, on the list screen too.
- The one-medicine sheet's sources are set in two columns. Decision 95 said that it stays on one Letter
  page; with a stand-in amount's row it did not, on 1,170 drug pages. Laid out for print, 12 of 5,950
  now need a second page, against 30 before stage 4.
- The letters of `drugs/` and every other list link are at least 44 px wide, not only tall.
- The weekly chart's highest and lowest prices are the page's own text above and below the drawing.
  Inside it they were 7 px on a phone.
- `PAGES_REWRITTEN` becomes 2026-12-22, because what the drug pages say has changed.

*Refreshes (decision 98).*
- `node --test` no longer pins what the weekly file may change: the README's multiple is held only while
  the README names the data's own file, the stage 4 floors that need a year of weekly files wait for 30
  of them, and a year with no hand-written dataset id (`NADAC_DATASETS`, used by dated links) is a
  diagnostic, not a failure. Both cases, a monthly change of price and January's first file, were
  built from simulated downloads and run through the refresh's steps.
- At a new quarter, the spot checks of the six sources without an API reader were a red run and no pull
  request. The refresh alone sets `OPENBILL_BY_HAND`; the tests then write what a person must do into
  the pull request's body and go on. The first NADAC file of a year does the same with the help table's
  yearly review (decision 79). The pull request's own `test` check has no such variable and stays red
  until it is done.
- `propose` runs whenever there is a new file, and asks GitHub for the branch's pull request or issue
  before it opens one. A run that failed after its push had left the branch with neither, and the next
  run said that one was there.
- `tools/mutate_pipeline.mjs --check`, run by `node --test`, holds that every rule's text is still in
  its file once. One had moved, so its rule was no longer tested. 16 new mutants cover the rules that
  the review broke by hand without a failing test.

*A count.* Decision 91's seven AMOX-CLAV products have 89 NDCs, not 90.

*The load budget (decisions 78 and 96).* `openbill.html` is 1,199,040 bytes gzipped, 1,246 more than
before this decision, inside decision 96's budget of 1,196,519 plus 5%, which does not move.
`tools/measure.mjs 5`, served by `tools/serve-gz.mjs`, against the page before stage 4 (da89001), on
2026-12-22 while other programs kept the machine about half busy. Six pairs of runs of the slow-4G
phone, medians of five each:

| first card, slow-4G phone | the six runs, in order | the middle |
|---|---|---|
| da89001 | 8,569, 8,842, 7,908, 8,702, 8,860, 7,927 ms | 8,636 ms |
| this build | 8,369, 8,926, 8,368, 9,420, 8,443, 8,124 ms | 8,406 ms |

The busy machine moves one page by over a second, more than the two pages differ. In the quietest pair
(the last) this build's first card is at 8,124 ms, its longest task 369 ms and its layout shift 0, inside
the budget's 8,395 ms, 600 ms and 0.1. Three of the six runs were over 8,395 ms, and so were four of da89001's.
A run on a quiet machine should confirm it.

**Owner calls.**
1. A name CMS files both plain and starred. Default: no total. Alternatives: show the starred row's,
   which the entry's exact-name rule (decision 92) does not reach; or add the two, which is OpenBill's sum.
2. A name whose average CMS flags. Default: show the total with CMS's flag in words. Alternative: no
   total, which also hides it from 54 search screens of medicines NADAC does not have, where it is the
   only figure.
3. A product that was refused Part D's figure. Default: no total when the reason is about whose row it
   is, and only on a generic's row for a generic name that disagrees. Alternative: no total for any
   refusal, which also takes it from Creon, Procrit, Pertzye and Viokace, whose brand rows are theirs.
4. Two kinds of count in one average. Default: refuse when the two programs are over 3 times apart, each
   with over a tenth of the prescriptions. Alternative, the review's own: lower the dollars factor from
   20 to 5. That also refuses fills that are right and that Medicaid pays well for: VYLIBRA (12.3 times),
   AUBRA EQ (8.1), CYRED EQ (10.4), CEFAZOLIN (15.9), LACTATED RINGERS (10.9) and a LIDOCAINE 1% VIAL (14.7).
5. The quote on the extreme form. Default: no same-year sentence. Alternative: the sentence with a second
   caveat, which makes the quote longer than the claim.
6. The since-January heading. Default: the file's year. Alternatives: "this year" with the year judged on
   the reader's clock; or no block once the year has turned, which hides a filed price for a week or two.
7. The clock. Default: read again at each address. Alternatives: a timer at midnight, which would redraw a
   card while someone reads it; or once at load, as before.
8. The chart's prices. Default: the page's text beside the drawing. Alternative: larger text in a second,
   narrower drawing for phones.
9. What a person must still do on a refresh. Default: the pull request opens and names it, and its `test`
   check is red until it is done. Alternative: a red run and no pull request, so that nobody can merge a
   refresh by overriding a check.

**Sources.** CMS Medicare Part D Spending by Drug (`Outlier_Flag_2024` and the starred names), State
Drug Utilization Data and its data dictionary, fact sdud-05: Utilization Type is FFSU for
fee-for-service units and MCOU for managed care units. NADAC of 2026-12-02.

**Consequences.**
- `tools/build_drugs.py`: `part_d_totals()` and `medicaid_use_block()`. `data/drugs.json` stays
  `openbill.drugs/5`, with the optional `outlier` and `fee_for_service`.
- `src/core/rules.js`, `words.js`, `list.js`, `cite.js` and `search.js`; `src/app/app.js`;
  `src/build/drugpage.js`; `src/site/site.css`; `.github/workflows/refresh.yml`.
- New: `tests/year.test.js`, `tests/browser/static.spec.js`, and a browser test of the year's turn.
  The other tests of each fix are beside the rule they hold.
