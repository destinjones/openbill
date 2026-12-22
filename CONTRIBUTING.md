# Contributing to OpenBill

Thanks for helping. One thing matters more than the rest: every number OpenBill shows needs a
source and a date. If a change adds a number, it adds where that number came from.

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) before you write code. It is the contract
the code is built against; if the code and that file disagree, fix one of them in the same
change. [docs/DECISIONS.md](docs/DECISIONS.md) says why things are the way they are.

## Run it

Open [openbill.html](openbill.html) in a browser. That's the whole product: one file that
works offline from a `file://` URL. The data inside it is compressed and unpacked with the
browser's own `DecompressionStream`, so it needs Chrome or Edge 103+, Firefox 113+ or Safari
16.4+ (decision 26 in [docs/DECISIONS.md](docs/DECISIONS.md)).

To work on it you need Python 3.10+ (standard library only) and Node 20+ (CI uses 22). The
commands below say `python3`, which is the name on macOS and most Linux systems; on Windows
it is usually `python`. The npm scripts `npm run fetch` and `npm run data` call `python`.
`npm ci` installs the only dev dependency, `@playwright/test`. Or open the repo in the
devcontainer (`.devcontainer/devcontainer.json`), which sets up Node 22, Python 3.12, Git LFS
and Playwright's Chromium, Firefox and WebKit for you.

`data/drugs.json` (~139 MB) is stored with [Git LFS](https://git-lfs.com), so each data refresh
adds one LFS object instead of a full copy to the git history (decision 35). Install Git LFS
before you clone, or run `git lfs install && git lfs pull` afterwards. Without it the file is a
short pointer: `node build.js` stops with that message, and `tests/lfs.test.js` fails first.
A refresh commits the rebuilt file as usual; the LFS filter in `.gitattributes` does the rest.

| Command | What it does |
|---|---|
| `python3 tools/fetch_all.py` | fetch every source into `tools/cache/` (skips unchanged files) |
| `python3 tools/fetch_nadac.py` | fetch one source; `--offline` never touches the network, `--force` re-downloads, `--require-online` fails rather than fall back to the cache |
| `python3 tools/fetch_medicaid_fees.py` | fetch CMS's state Medicaid fee table (a PDF) and check it is the one `tools/sources/medicaid_dispensing_fees.csv` was transcribed from; `--import FILE` when medicaid.gov refuses the script |
| `python3 tools/build_drugs.py` | `tools/cache/` and the fee transcription -> `data/drugs.json` |
| `python3 tools/check_refresh.py` | compare a new `data/drugs.json` with the previous one; see [Refreshing the data](#refreshing-the-data) |
| `python3 tools/reverify_spotchecks.py` | re-verify NADAC and Part D spot checks against the government APIs |
| `node tools/showcase.mjs` | print the showcase's figures for the refresh pull request |
| `node --max-old-space-size=6000 tools/sweep_rules.mjs` | count how many products each card rule reaches, and every card's comparison form, after a refresh or a rule change |
| `node tools/mutate_pipeline.mjs` | break each Python rule in turn and fail if the tests still pass; run it after changing a fetcher (`--check`, part of `node --test`, only looks for a rule that has moved) |
| `node build.js` | write `openbill.html`, `methodology.html`, `docs/DATA-QUALITY.md` |
| `node tools/shots.mjs` | remake the README screenshots in `docs/img/` from `openbill.html` (after `node build.js`) |
| `node tools/site.mjs --out <dir>` | build the website (drug, class and A–Z pages, the press kit, preview images, sitemap) into `<dir>`; see [The website](#the-website) |
| `node tools/record.mjs --out <dir>` | record the reveal clips (6-second GIFs of the card, 16:9 and 9:16) into `<dir>`, outside the repository |

The other fetchers are `fetch_fda_ndc.py`, `fetch_partd.py`, `fetch_asp.py`, `fetch_mfp.py`,
`fetch_sdud.py` (State Drug Utilization Data and the rebate program's unit types, for Medicaid's
average fill) and `fetch_nadac_year.py` (NADAC's file of Part D's data year, for the same-year
check; run it after `fetch_partd.py`), with the same flags; `fetch_medicaid_fees.py` has them too, plus `--import FILE`. The builders
never need the network once `tools/cache/` is filled; `tools/cache/` is never committed.

If you change anything in `src/` or `data/`, run `node build.js` and commit the regenerated
files with your change. The sync test fails otherwise.

### Refreshing the data

A refresh should need no test edit: the tests compute weekly figures from the core
([decision 55](docs/DECISIONS.md#55-the-refresh-harness-page-dates-smaller-preview-images-and-ci-hardening)).

```bash
python3 tools/fetch_all.py --require-online   # exit 1 if any source stayed on its cache
python3 tools/build_drugs.py                  # exit non-zero above 0.5% rejected rows
python3 tools/check_refresh.py --summary refresh.md   # new data against the previous data
python3 tools/reverify_spotchecks.py          # NADAC (both files) and Part D, from the government APIs
node build.js
node --test                                   # with tools/cache/ here, so its tests run too
node tools/showcase.mjs >> refresh.md         # for the pull request body
```

`check_refresh.py` stops a file that lost rows or NDCs, steps back a week, has no reject count, has
a price that is not a positive number, or moved too many prices at once. If a person has looked and
the market really moved, `--accept-movers` passes the big-mover and shift limits (decision 56). At a new Part B
quarter, re-verify those spot checks by hand: they have no API, and their floor fails until enough
are pinned to the new files. The negotiated price file and the fee table have no API either: a
person re-reads their spot checks in the new files
([DATA_SOURCES.md](docs/DATA_SOURCES.md#re-verifying-the-mfp-and-medicaid_fees-spot-checks-by-hand)),
and those of a new quarter of State Drug Utilization Data from its datastore
([DATA_SOURCES.md](docs/DATA_SOURCES.md#re-verifying-the-sdud-and-mdrp-spot-checks-by-hand));
a new fee quarter needs a new transcription of the PDF into
`tools/sources/medicaid_dispensing_fees.csv` before `fetch_medicaid_fees.py` passes. Update the
README's headline figures when `showcase.mjs` says to, and a person does
[the hand check](docs/HAND-CHECK.md).

### The weekly refresh

`.github/workflows/refresh.yml` runs the block above on GitHub every Wednesday at 15:17 UTC, after
CMS has posted the NADAC file dated that day, and whenever someone runs it by hand
([decision 98](docs/DECISIONS.md#98-owner-call-a-weekly-refresh-that-proposes-a-pull-request-and-never-merges)).
It runs from `main` only, and never two at once.

- When the NADAC file is the one `main` has, every check still runs, and a green run says so and
  proposes nothing.
- When there is a new file and every check passed, it commits the five files a refresh changes
  (`data/drugs.json`, `tests/spotchecks.json`, `openbill.html`, `methodology.html`,
  `docs/DATA-QUALITY.md`) to the branch `data/refresh-<file date>`, pushes that branch and opens a
  pull request into `main`. The summary from `check_refresh.py` and the figures from
  `showcase.mjs` are in its body. If GitHub refuses the pull request, it opens an issue with the
  compare link instead. If an earlier run pushed the branch, it looks for that pull request or issue
  first, and opens one only if there is none.
- When a person has something to finish (the spot checks of a source with no API reader at a new
  quarter, or the help table's yearly review at a new year's first file), the body names it, and the
  check `test` on the pull request stays red until it is on the branch
  ([decision 99](docs/DECISIONS.md#99-the-final-stage-4-review-whose-total-it-is-one-fill-for-one-kind-of-count-and-a-year-that-turns)).
- It then runs CI on the branch. GitHub does not count that run toward the required checks.
- A new quarter of the state Medicaid fee table still stops the run at the fetch: a person
  transcribes the PDF into `tools/sources/medicaid_dispensing_fees.csv` on `main` first.
- A failed run is red, and its notes are kept with the run as the artifact `refresh-failed`.
- It never pushes to `main` and never merges.

What the owner does once:

- Settings > Actions > General > Workflow permissions: turn on "Allow GitHub Actions to create and
  approve pull requests". The default permissions can stay read-only, because each job asks for what
  it needs.

What a person does with each refresh pull request:

1. Select "Approve workflows to run" on it. GitHub holds the CI runs of a pull request that a
   workflow opened, and those runs give the required checks `test` and `links`.
2. Do what the pull request names, on its branch: the Part B, negotiated-price, fee and Medicaid
   utilization spot checks at a new quarter, and the yearly review of `src/core/help.js`. Then the
   README's figures if `showcase.mjs` says so, and the hand check.
3. Merge it, or close it and delete its branch.

To run it by hand: Actions > Refresh data > Run workflow, on `main`, or
`gh workflow run refresh.yml --ref main`. A branch `data/refresh-<file date>` that is already on
GitHub is not pushed again. To refresh the same file again, close its pull request and delete the branch
first.

### The website

The deployed site is more than the app. `tools/site.mjs` writes one static page per product
(`drug/<slug>/`), one per FDA pharmacologic class (`class/<slug>/`) with an index of them all
(`class/`), an A–Z index (`drugs/`, and `drugs/<letter>/` for each letter), a preview image per
product (`og/<slug>.png`), the press kit (`press/`,
with its pictures and the reveal clips) and `sitemap.xml`, next to
copies of `openbill.html`, `methodology.html` and `data/drugs.json`. The Pages workflow runs it
on every deploy. Its output is never committed
([decision 41](docs/DECISIONS.md#41-static-drug-pages-built-on-deploy-and-not-committed)).

To look at it locally, run `node build.js` first (the generator copies the built pages), then
write a small site to a folder outside the repository:

```bash
node tools/site.mjs --out ../openbill-site --limit 20 --no-og   # 20 drug pages + the showcase, no images
node tools/site.mjs --out ../openbill-site --only "ARIPIPRAZOLE 10 MG TABLET"
node tools/site.mjs --out ../openbill-site                      # the whole site, as deployed
```

The press kit's numbers, counts and paragraph come from the data on every build. Its pictures
(the wordmark, three screenshots and the reveal clips) are rendered with the preview images, so
`--no-og` skips them too; `node tools/record.mjs --out ../openbill-media` records just the clips
([decision 51](docs/DECISIONS.md#51-launch-assets-a-press-kit-and-a-reveal-clip-built-on-every-deploy)).

`--limit N` builds drug pages and preview images only for the first N products by name, plus
the showcase; class and A–Z pages are always complete, so some of their links lead nowhere in a
limited build. `--only NAME` (repeatable) builds just those products. `--no-og` skips the
preview images, which need Playwright's Chromium (`npx playwright install chromium`). The output
folder must be empty or one the tool wrote before. The pages run no script and load their
stylesheet and fonts by relative links, so a page opens from `file://`. Links between pages
point at folders, though, so browsing is easier with any static file server pointed at the
folder.

The generator stops if two product names share a slug, instead of picking one URL for both.

A crawler reads `robots.txt` only at the root of a host, so the generator writes one only when the
site sits there. On GitHub Pages the site is at `/openbill/`, and `node tools/site.mjs --robots`
prints the file that `destinjones.github.io` could serve. To have the build write the search
engines' verification files (`google<token>.html`, `BingSiteAuth.xml`), put the tokens in
`VERIFICATION` in `src/build/discovery.js`. Both are empty
([decision 97](docs/DECISIONS.md#97-static-pages-discovery-titles-structured-data-and-dates-fx-17)).

## Test it

```bash
node --test              # unit, data, spot-check, sync, quality-floor and docs-link tests
node build.js --check    # exit 1 if openbill.html, methodology.html or DATA-QUALITY.md is stale
npx playwright test      # browser checks in Chromium, Firefox and WebKit
```

The first time, run `npx playwright install chromium firefox webkit` (add `--with-deps` on
Linux). The projects in `playwright.config.js` run Chromium at 360px and desktop, light and
dark; Firefox at desktop, light (Playwright's Firefox has no phone emulation); and WebKit,
Safari's engine, at 360px light and desktop dark. Run one engine with
`npx playwright test --project=webkit-mobile-light` and so on; `--browser` is refused because
the config defines projects. These are the browser builds of the Playwright version in
`package.json`, so the oldest versions named above are not a tested result
([decision 33](docs/DECISIONS.md#33-the-page-checks-the-inline-datas-sha256-browser-checks-run-in-chromium-firefox-and-webkit)). The docs
link test checks relative links and anchors; to check external links too, run
`OPENBILL_CHECK_EXTERNAL=1 node --test tests/docs-links.test.js`. CI runs all of this on
every pull request and every push to `main`, apart from the external links, which
`.github/workflows/external-links.yml` checks weekly and when the docs change. The required checks
are the jobs `test` and `links`.

## House rules

From the project brief. Do not break these.

- **One self-contained page.** Vanilla JS, no framework, data inlined by a build script.
  It must work from a `file://` URL and keep working offline.
- **No runtime third-party requests.** Fonts self-hosted. No CDN at runtime.
- **Phone-first.** 44px minimum controls, 16px inputs, tested from 360px up, light and dark.
- **Every number carries provenance.** No exceptions, no "approximately".
- **Never invent a number.** If you can't source it, mark it `estimated` and write why.
- **Core is DOM-free and unit-tested.** Maths and rules never touch the DOM.
- `esc()` everything rendered. CSP meta on every page. SRI on any external file.
- Honest edges over polished lies. "We don't know yet" is a valid answer to show.

And from the same brief:

- Do not scaffold endlessly before producing a real number from real data.
- Do not add a framework, a router, a state library or a CSS framework.
- Do not download all hospital price files in phase 1.
- Do not soften the provenance panel to make the UI cleaner.
- Do not claim a number is a quote.

What that means in practice:

- A blank or unparseable cell in a source file is never written as 0. Leave the record out
  and explain the gap.
- Python reads files and copies filed facts. Every calculation is a rule in
  `src/core/rules.js`.
- Downloaded files are untrusted data. Parse them with the standard library; never execute
  anything from them.
- Nothing generated contains a build time. The same inputs give byte-identical outputs.

## Where to start

```
tools/
  cachelib.py          shared download cache: ETag check, sha256 manifest, --offline, --force
  fetch_all.py         run every fetcher
  fetch_nadac.py       CMS NADAC, weekly (the pattern for every other fetcher)
  fetch_fda_ndc.py     FDA NDC Directory, the identity key for every drug
  fetch_partd.py       Medicare Part D Spending by Drug, annual
  fetch_asp.py         Medicare Part B payment limits + NDC-HCPCS crosswalk, quarterly
  fetch_mfp.py         Medicare negotiated prices (selected drugs), as CMS updates them
  fetch_medicaid_fees.py  the state Medicaid fee table (PDF), checked against its transcription
  fetch_sdud.py        State Drug Utilization Data (national rows) + rebate program unit types, quarterly
  fetch_nadac_year.py  CMS NADAC, the yearly file of Part D's data year, for the same-year check
  build_drugs.py       tools/cache/ + tools/sources/ -> data/drugs.json
  check_refresh.py     new data against the previous data: rows, NDCs, week, rejects, movers, median
  reverify_spotchecks.py  NADAC (both files) and Part D spot checks against the government APIs
  showcase.mjs         the showcase's figures, for the refresh pull request
  sweep_rules.mjs      how many products each card rule reaches, and every card's form
  mutate_pipeline.mjs  break each Python rule; fail if the tests still pass (--check: every rule is still there)
  shots.mjs            README screenshots of openbill.html -> docs/img/ (Playwright)
  site.mjs             the website: drug, class and A–Z pages, press kit, previews, sitemap -> --out
  record.mjs           the reveal clip, 6-second GIFs of the card (Playwright) -> --out
  gif.mjs              the GIF encoder record.mjs uses (no dependency)
  png.mjs              the palette PNG encoder for preview images (no dependency)
  cache/               raw downloads + manifest.json (sha256). Never committed.
  sources/             medicaid_dispensing_fees.csv, the fee table transcribed by hand
data/drugs.json        schema openbill.drugs/5: Part D, Part B, negotiated price, fee, FDA
                       name and Part D total tables, then one row per NDC, one per line
src/core/              DOM-free ES modules, unit-tested:
                         provenance, money, ndc, dates, sources, words, rules,
                         search, pack, report, esc, sha256, config, slug, related
src/app/               the page: index.html, styles.css, app.js (the only DOM code), fonts/
src/build/             methodology.js and quality.js, used by build.js;
                       drugpage.js, presspage.js and reveal.js, used by tools/site.mjs
src/site/              the static pages' stylesheet, the preview card's and the reveal clip's
build.js               bundler and generator
openbill.html          generated page, committed
methodology.html       generated, committed
tests/                 *.test.js (node --test), spotchecks.json, browser/*.spec.js (Playwright)
docs/                  ARCHITECTURE (the contract), DATA_SOURCES, DECISIONS,
                       DATA-QUALITY (generated), HAND-CHECK (the by-hand worksheet)
.github/               CI, issue forms, pull request template
```

Pick by what you know:

- **Data and Python:** `tools/`. Copy the shape of `tools/fetch_nadac.py` for a new source
  (it does its downloading and hashing through `tools/cachelib.py`), add it to the sources
  table in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and document it in
  [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md).
- **Rules and numbers:** `src/core/rules.js` and its tests. The methodology page is built from
  the same `RULES`, so a new rule documents itself. Every sentence a reader sees is a slot in
  `src/core/words.js`; change the slot, not a copy of it.
- **The page:** `src/app/`. Check it at 360px, light and dark.
- **Checking our work:** add a spot check to `tests/spotchecks.json`. Find the row in the
  source file yourself and record which file and how you verified it.
  [docs/HAND-CHECK.md](docs/HAND-CHECK.md) shows how to find each figure of ten products in
  the raw files. The NADAC CSV is too long for Excel, so search it as text.

## Reporting a wrong price

Use "Wrong? Tell us" on the card. It opens the
[wrong price form](https://github.com/destinjones/openbill/issues/new?template=wrong-price.yml)
with the details from the card (product, NDC, figure, value shown, source file, build)
filled in.

Then add:

- **what is wrong**, and what you think the number should be
- **evidence**: the source file and the row, or a link to the official dataset page. A
  pharmacy receipt or a price from a website is useful context, but it isn't evidence that a
  government file was read wrong.

Don't post your own or anyone else's health information.

A maintainer checks the number against the source file. If OpenBill read, joined or
calculated it wrong, we fix it and add a spot check. If the source file itself is wrong, we
don't change the number; we say so on the issue and point to the publisher. The details are
in [GOVERNANCE.md](GOVERNANCE.md#data-corrections).

A drug that's missing goes in the
[missing drug form](https://github.com/destinjones/openbill/issues/new?template=missing-drug.yml).
Anything else broken goes in the
[bug form](https://github.com/destinjones/openbill/issues/new?template=bug.yml).

## Pull requests

- Keep them small: one source, one rule or one screen per pull request.
- Fill in the checklist in the pull request template. In short: every new number has a
  provenance record, nothing is invented, `node build.js --check`, `node --test` and
  `npx playwright test` pass, UI changes come with 360px light and dark screenshots, sources
  are documented in [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md), and
  [CHANGELOG.md](CHANGELOG.md) has a line under Unreleased.
- A change to the contract, a source or how a number is computed also adds an entry to
  [docs/DECISIONS.md](docs/DECISIONS.md).

By contributing you agree your work is released under the [MIT licence](LICENSE) and that
you'll follow the [code of conduct](CODE_OF_CONDUCT.md).

## Maintainer notes

A new repository needs its issue labels created once. The issue forms in
`.github/ISSUE_TEMPLATE/` apply the labels `wrong-price`, `missing-drug` and `data` (and `bug`,
which GitHub creates in every new repository). GitHub does not apply a form label that does not
exist in the repository, so without these, reports arrive unlabelled and triage by label finds
nothing. With the [GitHub CLI](https://cli.github.com/):

```sh
gh label create wrong-price --description "A figure on a card looks wrong"
gh label create missing-drug --description "A drug OpenBill does not show"
gh label create data --description "About the data, not the code"
```

Git LFS use counts against the repository owner's account. GitHub's free plan includes 10 GiB
of LFS storage and 10 GiB of LFS bandwidth a month
([GitHub Docs](https://docs.github.com/en/billing/concepts/product-billing/git-lfs)). Only
downloads count as bandwidth. Each refresh stores one ~139 MB object, about 7.2 GB a year if it is
weekly: the free storage lasts about 16 months at today's size (decision 98 gives the numbers for
other cadences). CI caches the LFS objects by id (`.github/workflows/ci.yml`), and the weekly
refresh saves the new file in that cache, so CI and the deploy download it only on a cache miss;
clones spend bandwidth too. Check usage under the account's billing settings now and then, and
decide on more storage, a slower cadence or another home for old data well before storage reaches
the limit.

## Good first issues

Each is scoped to a few files and builds on code that exists. Say on the issue (or open
one) before you start, so two people don't do the same one.

### 1. Federal Upper Limits as a second filed reference

The "ACA Federal Upper Limits" dataset on data.medicaid.gov is the Medicaid ceiling for
multiple-source drugs, priced per unit and listed by NDC (written 5-4-2, like
`23155-0051-01`). Like NADAC, its CSV is cumulative: over two million rows with `year` and
`month` columns, so keep only the newest month. Its units are Medicaid unit types such as
`TAB`, not NADAC's `EA`, `ML` and `GM`: reconcile them explicitly, or leave the record out.

- Files: new `tools/fetch_ful.py` (reuse the DKAN lookup in `tools/fetch_nadac.py` and the
  cache and manifest code in `tools/cachelib.py`), `tools/build_drugs.py` (a `ful` source
  and row field), `docs/ARCHITECTURE.md` (sources table and row schema),
  `docs/DATA_SOURCES.md`, `tests/data.test.js`, `tests/spotchecks.json`.
- Why: a second government price joined by exact NDC. For generics with no Part B price,
  it is a filed comparison where today there is only a name-matched Part D estimate.

### 2. RxNorm identity: one product for brand, generic and dose

Products are grouped by NADAC description, so `ATORVASTATIN 20 MG TABLET` (69 NDCs) and
`LIPITOR 20 MG TABLET` (1 NDC) are two separate products with separate cards. Search can
reach Lipitor through its FDA generic name, and the drug pages list the two as brand and
generic versions because they share it, but nothing says they are the same drug and dose. The openFDA NDC bulk file carries `openfda.rxcui` per product, and the contract
already reserves `identity.rxcui` and an optional `openfda_ndc` source. Careful: RxCUIs are
listed per product NDC and there can be several (product `0378-7185`, metformin 500 mg,
lists three: 861004, 861007 and 861010), so the join needs a rule and a test. Ambiguous
means no match.

- Files: new `tools/fetch_openfda_ndc.py`, `tools/build_drugs.py` (`identity.rxcui`),
  `src/core/search.js` (`groupProducts`), the search tests, `docs/DATA_SOURCES.md`, and a
  new entry in `docs/DECISIONS.md` that supersedes decision 14.
- Why: the brief makes RxNorm a Tier 2 join key, and it closes the gap between what people
  type and what NADAC calls a drug.

### 3. FDA drug shortages on the card

openFDA publishes the FDA Drug Shortages database as an API and a small daily bulk file.
Each record has a `package_ndc` (like `0409-4776-01`), a `status` (`Current`,
`To Be Discontinued`, `Resolved`) and an `availability`. Join on exact NDC with
`normalizeNdc()` and show a line on the card when an NDC is in a current shortage.

- Files: new `tools/fetch_shortages.py`, `tools/build_drugs.py`, `src/core/sources.js`
  (`SOURCE_INFO`, daily cadence), `src/app/app.js`, `docs/ARCHITECTURE.md`,
  `docs/DATA_SOURCES.md`, tests.
- A shortage is a status, not a number, and price records require a numeric `value`.
  Propose how its provenance is recorded in `docs/ARCHITECTURE.md` first.
- Why: a low price doesn't help if the drug can't be bought. Shortages are Tier 2 in the
  brief.

### 4. An `?embed=1` light card

A stripped-down view for embedding a card in an article: the card, its state chips and
provenance line, "Medicare's price is not your price", the disclaimer and a link to the
full page. Nothing else.

- Files: `src/app/app.js` (read `location.search` once at start; the card state stays in
  the hash), `src/app/styles.css`, a new spec in `tests/browser/` at 360px light and dark,
  and the parameter documented in `docs/ARCHITECTURE.md`.
- The embed still loads the whole inlined page, so measure it. A CSP in a meta tag can't
  set `frame-ancestors`; whoever hosts the page controls framing.
- Why: a card is the unit people share, and an embed must not drop the provenance to fit.

### 5. A time-gap test that reaches back into 2025

The card compares Medicare's 2024 figures with this year's NADAC, and withholds the multiple
when a product's NADAC moved threefold across this year's weekly files
([decision 65](docs/DECISIONS.md#65-nadac-that-moved-threefold-this-year-is-not-compared-fx-04)).
Only the current year's NADAC dataset is read, so a price that moved during 2025, between the
Part D data year and now, is not caught. data.medicaid.gov publishes one NADAC dataset per
calendar year, each a cumulative CSV of that year's weekly files.

- Files: `tools/fetch_nadac.py` (fetch the previous year's dataset too, as a second cached file
  with its own manifest entry), `tools/build_drugs.py` (`nadac_history` over both files),
  `src/core/rules.js` (`timeGap()` and the span its sentence names), `docs/ARCHITECTURE.md`,
  `docs/DATA_SOURCES.md`, `docs/DECISIONS.md`, `tests/data.test.js`, `tests/rules.test.js`.
- The previous year's file holds a whole year of weekly files, so measure what `nadac_history`
  adds to the page (`build.js` stops when `openbill.html` reaches 5 MiB) and keep only what the
  test needs.
- Why: the comparison spans two years at least, and a move in the year between is the one the
  card cannot see yet.

### 6. Pack-size presets from the FDA package description

Every row with an FDA identity has a `package_description`. For NDC 0003-0893-21
(`ELIQUIS 2.5 MG TABLET` in NADAC) the FDA NDC Directory says
`60 TABLET, FILM COATED in 1 BOTTLE, PLASTIC (0003-0893-21)`. `packageCount()` already reads
that count, but the card uses it only when every listed NDC of an oral solid gives the same
count and it is under 30: the card then starts there and offers it first
([decision 64](docs/DECISIONS.md#64-a-product-starts-at-fdas-package-count-when-it-is-under-30-fx-02)).
Offer a count of 30 or more as a preset too, when it is a pack a person fills (a bottle of 60)
rather than a pharmacy's stock bottle of 500 or 1,000. Write that rule down first, with the
number of products it reaches. Skip anything else (kits, different counts across a product's
NDCs, units that don't match the NADAC unit) rather than guess.

- Files: `src/core/rules.js` (`defaultQuantity()` and its chips) with unit tests in `tests/`,
  `src/app/app.js` for the presets, a Playwright check in `tests/browser/`, and a new entry in
  `docs/DECISIONS.md`.
- Why: the card offers 30, 60 and 90 for most oral solids, which are common supplies, not this
  product's packs. A package count is a filed fact already in `data/drugs.json`, so a preset
  is a real pack size rather than a number we picked.
