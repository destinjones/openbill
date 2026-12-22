# OpenBill: public US drug price figures on one offline page, each with a source, a state and a date
[![A six-second clip of the OpenBill card: the search box types aripiprazole, the card for ARIPIPRAZOLE 10 MG TABLET resolves, the average invoice price (NADAC) appears, a rule draws, Medicare Part D's 2024 gross cost lands, the comparison between them counts up, and the source lines fade in. It is rendered from the live site's data on every deploy.](https://destinjones.github.io/openbill/press/openbill-reveal.gif)](https://destinjones.github.io/openbill/#drug=ARIPIPRAZOLE%2010%20MG%20TABLET&qty=30)

**For 30 aripiprazole 10 mg tablets, the average invoice price is $3.71 (CMS NADAC, file of 2026-12-02). Medicare Part D's 2024 gross cost, one average per tablet across all strengths, comes to $46.50 for 30: 12.5 times as much, `estimated`.** The two figures are from different years. Part D's includes the dispensing fee, sales tax and the patient's share, before drug-maker rebates; NADAC leaves out discounts and rebates paid off the invoice. No public file says who keeps the difference. Medicare's price is not your price. [See the card](https://destinjones.github.io/openbill/#drug=ARIPIPRAZOLE%2010%20MG%20TABLET&qty=30).

**Open it: [destinjones.github.io/openbill](https://destinjones.github.io/openbill/)** · Writing about it? The [press kit](https://destinjones.github.io/openbill/press/) has the numbers, pictures, this clip and a paragraph to paste.

OpenBill is one offline page that sets CMS's average invoice price for a drug (NADAC) beside Medicare's figures for it. Data as of: NADAC file of 2026-12-02; Medicare Part D data year 2024; Medicare Part B Oct 1 to Dec 31, 2026; Medicare negotiated prices, CMS file of 2026-11-25.

[![CI](https://github.com/destinjones/openbill/actions/workflows/ci.yml/badge.svg)](https://github.com/destinjones/openbill/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Data as of 2026-12-02](https://img.shields.io/badge/data%20as%20of-2026--12--02-informational)](docs/DATA-QUALITY.md)
![Runtime dependencies: none](https://img.shields.io/badge/runtime%20dependencies-none-brightgreen)
[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.23457871.svg)](https://doi.org/10.5281/zenodo.23457871)

Not medical advice. Not a lead-gen funnel. No account, no ads, no tracking, no paywall.

![The OpenBill card on a 360px-wide phone screen, light theme: ARIPIPRAZOLE 10 MG TABLET, 31 package codes (NDCs), priced per tablet, for 30 tablets. Average invoice price (NADAC) $3.71, filed: 30 × $0.12366 per tablet, CMS NADAC, file of 2026-12-02. Medicare Part D gross cost, 2024: $46.50, filed: 30 × $1.54994 per tablet, 2024 average, with the line “Medicare's price is not your price.” How the two compare: 12.5 times, estimated.](docs/img/card-360.png)

## What it shows

Search a drug. The card shows:

1. the average invoice price: CMS NADAC, a survey average of retail pharmacies' invoice prices, without discounts and rebates paid off the invoice
2. Medicare's figure: the negotiated price where every NDC of the product has one, otherwise Part D's gross cost per unit for its latest data year, otherwise Part B's payment limit
3. how the two compare: Medicare's figure divided by NADAC, always `estimated`, with both dates, or the reason no multiple is shown; never against a negotiated price
4. NADAC plus the median state Medicaid dispensing fee ($10.50), always `estimated`, never a cash price
5. if you type what you were quoted or charged, where it sits among those figures for the same amount, lowest first, and how many dollars it is above or below the average invoice price
6. what to ask at the pharmacy counter about that product and amount, with a button that copies the questions
7. the state of every number, and for each figure read from a file its source, file, effective date and retrieved date (see below)
8. "Wrong? Tell us", a link that opens a prefilled GitHub issue
9. "Use this number": the figures as sentences you can quote, what they do not show, a dated link, a footnote, an APA reference and a BibTeX entry, and links to the government records that hold each figure ([decision 87](docs/DECISIONS.md#87-use-this-number-a-quote-that-survives-scrutiny-n8))
10. "Add to my list": up to 20 medicines on one screen, each at its own amount, with one sum of their average invoice prices, and a printed sheet with two blank columns for what the pharmacy quotes and your plan's copay. The list lives only in the page's address ([decision 88](docs/DECISIONS.md#88-my-list-one-list-one-sheet-to-bring-n3))

**NADAC + median Medicaid fee is not a cash price.** No source of cash prices may be reused: the companies and pharmacies that publish them forbid storing or copying them. So OpenBill adds one public figure to NADAC: $10.50, the median professional dispensing fee that state Medicaid programs set (49 states and DC; Texas has no dollar figure), from CMS's table for the quarter ending September 2026. It follows the shape of a Medicaid fee-for-service payment: an ingredient cost, with a fee added for each fill. It copies no price from anyone, and it is not compared with NADAC or with Medicare's figure as a multiple, because it is built from NADAC ([decision 61](docs/DECISIONS.md#61-nadac-plus-the-median-state-medicaid-dispensing-fee-in-place-of-decision-39s-estimate)).

**What you were charged stays with you.** The amount is worked out in your browser. OpenBill
never sends or saves it. It is kept after the `#` in the address, so you can share your own card
if you want to, and so your browser's history keeps it like any other page you visit
([decision 40](docs/DECISIONS.md#40-what-you-were-charged-the-readers-own-number-never-stored-or-sent)).

**Drug pages.** On the website every product also has a static page with its numbers in the
page itself, plus a page per FDA drug class and an A to Z index. They are built when the site
is deployed, are not committed, and run no script; each links to its interactive card
([decision 41](docs/DECISIONS.md#41-static-drug-pages-built-on-deploy-and-not-committed)).

Drugs only so far. No procedures, no insurance matching, no accounts. Hospital price files
come later.

## How it works

```
tools/fetch_*.py      network -> tools/cache/ + manifest.json (sha256, ETag, dates)
tools/build_drugs.py  tools/cache/ -> data/drugs.json      (offline; filed facts only)
build.js              src/ + data/ -> openbill.html, methodology.html, docs/DATA-QUALITY.md
tools/site.mjs        the built pages + data/ -> _site/ (drug, class and A-Z pages, previews,
                      the press kit and its clips, sitemap; on deploy only, never committed)
```

1. **Fetch.** Each fetcher downloads its government files into `tools/cache/`, skipping
   any file the server reports unchanged (same ETag and Last-Modified), and records each
   file's sha256 in the manifest. With no network it checks the cached copies instead.
2. **Build data.** `tools/build_drugs.py` reads the cache and writes
   `data/drugs.json`. Python only copies numbers printed in a source file and joins them on
   identity keys (the NDC, or names for Part D). It calculates nothing.
3. **Build the page.** `build.js` inlines the code, styles, fonts and data into
   [openbill.html](openbill.html), and writes [methodology.html](methodology.html) and
   [docs/DATA-QUALITY.md](docs/DATA-QUALITY.md). Every calculation is a rule in
   `src/core/rules.js`, the same code the page, the methodology page and the tests use.

Every number is in one of four states, shown on the card:

- `filed`: read from a published government file (NADAC, ASP, a fee schedule). Strongest.
- `published`: from a payer's or provider's own published rate.
- `derived`: worked out from filed figures by a stated rule (for example, quantity × price per unit).
- `estimated`: inferred, with the reason recorded.

## Accuracy and provenance

- A price is a **range to expect**, never a quote.
- **Medicare's price is not your price.** Say so on every screen that shows it.
- State which dataset and which effective date produced every figure.
- If a source is stale or a file is empty, show that rather than a zero.
- Disclaimer footer: not medical advice, no warranty, other people's data can be wrong.

The card's NADAC figure and its Medicare figure each show their state, source, file, effective
date and retrieved date, always visible. On a brand's card, the generic's figure CMS lists shows
its state under the name, and its source, file and dates at the top of the notes below the figures.
A figure OpenBill calculates from them, such as how the two compare or the estimate with a
dispensing fee, shows its state and each input's own date or period. Search results and the reader's own row ("your number") show a state and leave the dates to
the card. The provenance panel adds the reason, the NADAC explanation codes, the NDCs and the
formula. A blank or unreadable cell in a source file is never shown as zero: the
card says "We don't know yet" and explains why.

The sources, their licences and terms are in [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md).
The design is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), and the reasons behind it are
in [docs/DECISIONS.md](docs/DECISIONS.md).

## Run it

Visit [https://destinjones.github.io/openbill/](https://destinjones.github.io/openbill/), or download
[openbill.html](openbill.html) and open it in a browser. It works from a `file://` URL, offline,
and makes no network requests. On the website, a browser that has opened the page once keeps a copy
of it and opens that copy when there is no network; with a network it always loads what the website
serves, so you get the newest data. The copy shows its own file dates, like any copy. Only the page is
kept, never anything you type ([decision 90](docs/DECISIONS.md#90-stage-3s-open-issues-and-a-copy-of-the-page-for-offline-use)). Its data is inlined compressed, unpacked by the browser's
own `DecompressionStream` and checked against the sha256 the build recorded, so it needs Chrome or Edge 103+, Firefox 113+ or Safari 16.4+; an
older browser gets a plain message saying it cannot unpack the data, and no figures.

`openbill.html` is an ordinary file, but the data it is built from, `data/drugs.json` (~139 MB),
is stored with [Git LFS](https://git-lfs.com) so each weekly refresh doesn't add a full copy to
the repository's history. Install Git LFS before you clone, or run `git lfs install && git lfs pull`
afterwards; without it the file is a small pointer and `node build.js` and the tests say so.

To rebuild from scratch you need Python 3.10+ (standard library only) and Node 20+. The
commands below say `python3`; on Windows the command is usually `python` (the npm scripts
`npm run fetch` and `npm run data` call `python`).

```bash
python3 tools/fetch_all.py     # download every source into tools/cache/ (NADAC alone is 107 MB)
python3 tools/build_drugs.py   # tools/cache/ -> data/drugs.json
node build.js                  # -> openbill.html, methodology.html, docs/DATA-QUALITY.md
```

To run the tests:

```bash
npm ci                                  # the one dev dependency, @playwright/test
node --test                             # unit, data, spot-check, sync, quality and link tests
node build.js --check                   # fails if a generated file is out of date
npx playwright install chromium firefox webkit   # add --with-deps on Linux
npx playwright test                     # Chromium, Firefox and WebKit; 360px and desktop
```

The browser checks run in Chromium at 360px and desktop, light and dark; in Firefox at desktop,
light (Playwright's Firefox has no phone emulation); and in WebKit, Safari's engine, at 360px
light and desktop dark. Those are Playwright's current builds, so the oldest versions named
above are when those browsers added the format the page needs to `DecompressionStream`, not a
tested result ([decision 33](docs/DECISIONS.md#33-the-page-checks-the-inline-datas-sha256-browser-checks-run-in-chromium-firefox-and-webkit)).

`node tools/shots.mjs` remakes the README screenshots in `docs/img/` from `openbill.html`
(run `node build.js` first). `node tools/record.mjs --out ../openbill-media` records the reveal clip
at the top of this page; the deploy records it from each build, so it is never committed. `node tools/site.mjs --out ../openbill-site --limit 20` builds a
small copy of the website, with drug pages for the first 20 products and the showcase; see
[CONTRIBUTING.md](CONTRIBUTING.md#the-website).

The website's pages are listed at [drugs/](https://destinjones.github.io/openbill/drugs/) (A to Z)
and [class/](https://destinjones.github.io/openbill/class/) (by FDA drug class), and in its
[sitemap](https://destinjones.github.io/openbill/sitemap.xml).

### The weekly refresh

[`.github/workflows/refresh.yml`](.github/workflows/refresh.yml) runs the commands above, and every
check, on GitHub every Wednesday at 15:17 UTC, after CMS posts the week's NADAC file. When there is a
new file and every check passes, it pushes the branch `data/refresh-<file date>` and opens a pull
request for a person to check and merge. It never pushes to `main` and never merges
([decision 98](docs/DECISIONS.md#98-owner-call-a-weekly-refresh-that-proposes-a-pull-request-and-never-merges)).

- **Run it by hand:** Actions > Refresh data > Run workflow, on `main`; or
  `gh workflow run refresh.yml --ref main`.
- **Let it open the pull request:** the repository's owner turns on Settings > Actions > General >
  Workflow permissions > "Allow GitHub Actions to create and approve pull requests". Until then it
  opens an issue with a link to open the pull request by hand.
- **What it leaves to a person:** the pull request names it, such as the spot checks of a source with
  no API at a new quarter. Its check `test` stays red until that is on the branch.
- **Its pull request's checks:** GitHub holds the CI runs of a pull request a workflow opened until
  someone with write access selects "Approve workflows to run" on it. Those runs are the ones that
  count as the required checks.

[CONTRIBUTING.md](CONTRIBUTING.md#the-weekly-refresh) says what else a refresh needs from a person.

To check the numbers by hand against the government files, use
[docs/HAND-CHECK.md](docs/HAND-CHECK.md): ten products, where each figure is in each raw file,
and the value to expect.

## Cite it

Each release is archived on Zenodo with the data inside it. To cite OpenBill, use the DOI for
all versions, [10.5281/zenodo.23457871](https://doi.org/10.5281/zenodo.23457871), which always resolves to the newest
release; v0.1.0 alone is [10.5281/zenodo.23457872](https://doi.org/10.5281/zenodo.23457872). GitHub's "Cite this repository"
button gives the same citation from [CITATION.cff](CITATION.cff).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md): how to run and test it, the house rules, a map of
the repo and six good first issues. Found a wrong number? Use "Wrong? Tell us" on the card;
[CONTRIBUTING.md](CONTRIBUTING.md#reporting-a-wrong-price) explains what to include.
Security issues go privately, as described in [SECURITY.md](SECURITY.md).

MIT licensed; see [LICENSE](LICENSE). The data comes from US government sources, each with
its own terms, listed in [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md).
