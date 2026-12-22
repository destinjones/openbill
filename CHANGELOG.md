# Changelog

All notable changes to OpenBill are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Data refreshes are listed too, with the source dates they bring in.

## [Unreleased]

### Added

- A weekly data refresh on GitHub (`.github/workflows/refresh.yml`), every Wednesday and by hand: it
  fetches every source, runs every check and, for a new NADAC file, pushes the branch
  `data/refresh-<file date>` and opens a pull request, or an issue with the compare link if GitHub
  refuses one. It never pushes to `main` and never merges (decision 98).
- Two website pages that list everything: `drugs/`, every letter with its count of products, and
  `class/`, every FDA drug class with its count. Every static page's footer links both, and both are
  in the sitemap (decision 97).
- Drug pages: an "On this page" row after "What to ask", with the page's sections and "Search all
  drugs" (decision 97).
- A favicon on every page: a receipt in the stamp's ink, an SVG inside the page (decision 97).
- A GitHub issue form for questions and interview requests, which the press kit links; OpenBill gives
  no email address or phone number (decision 97).
- `node tools/site.mjs --robots` prints the `robots.txt` the site's host could serve, and the build
  writes search engines' verification files when the owner puts tokens in `src/build/discovery.js`
  (none yet; decision 97).

- A Medicare Part D card adds the same-year check under how the two compare: Part D's 2024 average
  per unit over NADAC in its own 2024 file, the weekly file of 2024-07-03, such as "Same year: 2024
  Part D $32.08457 per mL over NADAC $32.53955 per mL in the file of 2024-07-03 = 0.99 times", with
  its `estimated` chip, its source line and "Medicare's price is not your price." 1,986 cards show
  it; 307 say why there is none (decision 95).
- On 180 cards where the same-year multiple takes most of the gap away, how the two compare starts
  with "Most of this gap is time." (decision 95).
- A card whose NADAC moved by a quarter or more this year gives the year's first weekly file and
  today's for the amount shown, such as "Since 2026-01-07: $487.79 to $135.50 for 1 package
  (15 mL)", both as filed, with no cause given: 1,005 cards (decision 95).
- Drug pages give the same two lines, and where the product's NADAC moved by a quarter or more, a
  chart and a table of every weekly file of the year (decision 95).
- "Use this number" quotes the same-year check, and "Most of this gap is time." where the card leads
  with it (decision 95).
- The details panel lists the same-year check's records and the year's first file, each behind a
  summary of its own (decision 95).
- methodology.html: "The same-year check" (`#same-year`), "Since January" (`#since-january`) and
  NADAC's file of Part D's data year among the sources; `data/drugs.json` keeps each NDC's NADAC in
  the 2024-07-03 file (`nadac_same_year`) and every weekly file of this year (`nadac_history.weekly`),
  fetched by `tools/fetch_nadac_year.py` (decision 95).
- The page's size budget is raised to this build's page, 1,196,519 bytes gzipped (decision 96).

- A card for a product that is not a tablet or capsule, with no one package amount, starts at
  Medicaid's average fill instead of a placeholder 1: the units state Medicaid programs reimbursed
  for it over the four quarters 2025 Q3 to 2026 Q2, divided by its prescriptions, from CMS State
  Drug Utilization Data. The chip reads "11.6 g, average Medicaid fill" and the card says "This is
  Medicaid's average fill, not your prescription. Check your label." 981 cards start there; 189 stay
  placeholders, each saying why there is no fill (decision 94).
- At Medicaid's average fill nothing is compared until you tap a number or type the amount on your
  label: no multiple, no estimate and no paid difference. The two totals are set smaller, and a
  brand's generic is given per unit (decision 94).
- An oral tablet or capsule keeps 30, 60 and 90 and says "Medicaid's average fill for this product:
  52.0 tablets" on a line of its own, with its `derived` chip and sources: 3,284 cards (decision 94).
- Drug pages show a second total, at Medicaid's average fill, beside the card's own (decision 94).
- methodology.html: "Medicaid's average fill" (`#medicaid-fill`) and the two new sources;
  `data/drugs.json` keeps each NDC's Medicaid units, prescriptions and amount reimbursed, and its
  rebate program unit types (`medicaid_use`), fetched by `tools/fetch_sdud.py` (decision 94).

- A card for a drug whose name CMS files on one row of its own shows Medicare Part D's total cost
  under that name for 2024, after the card's figures: every strength and form, gross, before
  rebates, including what patients paid, with "Medicare's price is not your price." 2,292 cards show
  one (decision 92).
- Searching for a drug the NADAC file does not have, such as REVLIMID, shows Part D's 2024 total
  under that name, with its source and "Medicare's price is not your price." (decision 92).
- Drug pages show the same total, and a table of the name's total cost, claims and people with a
  claim for each of Part D's five years, with "not filed" where CMS leaves a cell blank
  (decision 92).
- "Use this number" quotes the name's total as one sentence, with its state and "Medicare's price
  is not your price.". My list never adds it up (decision 92).
- methodology.html: "Medicare Part D totals: by exact name" (`#join-part-d-total`), and a join rule
  for names CMS cuts at 30 characters (`#cut-names`) (decisions 91 and 92).
- On the website, a browser that has opened the page once keeps a copy of it and opens that copy
  when there is no network. With a network it always loads the newest page. Only the page is kept,
  never anything you type, and a page opened from a file keeps nothing (decision 90).
- The website names the page in a web app manifest, so a browser can add it to a home screen
  (decision 90).
- Medicare negotiated prices (CMS's maximum fair prices) on the card, from CMS's file of 2026-11-02,
  joined through each NADAC row's own NDC-9: per unit to six decimals as CMS files it, and times the
  quantity. A card leads with the price in force only when every NDC on it has one (37 cards on
  2026-11-04; 76 NDCs in 39 products have one), and no multiple is shown against it (decision 60).
- When a product's NADAC moved threefold or more across this year's weekly files, the card says "Not
  compared", gives the lowest and highest weekly values with their dates, and keeps the multiple in
  Sources and method only. 34 products are flagged (decision 65).
- When one Part D average does not fit a name's products (they read in opposite directions against
  it, their NADACs are 3 times or more apart, or it is 1.5 times or more the average of the maker at
  the claims median), the card says "Not compared" with that reason: 267 names, 978 cards with the
  quantity set. `data/drugs.json` keeps CMS's per-maker rows for the test (decision 66).
- Every card without a Medicare figure says why in one line, the reason most of its NDCs share,
  with each NDC's own reason in Sources and method: 2,513 cards, each with its reason (decision 68).
- A brand that NADAC prices only under its generic name lists the generic's products through FDA's
  names and says so, and Enter never opens one ("epipen" finds epinephrine). A drug no NADAC product
  has is said to be missing, with a line when a negotiated price is in force for it, as for
  IMBRUVICA (decision 67).
- methodology.html: "Who keeps the difference" (`#who-keeps`), negotiated prices (`#join-mfp`), the
  fee estimate (`#medicaid-fee-estimate`, `#limit-medicaid-fee`), the name-wide average
  (`#name-wide-average`) and the time gap (`#time-gap`). `docs/DATA-QUALITY.md` adds the
  negotiated-price joins, the fee table and its median, the card forms and three card floors.
- `tools/fetch_mfp.py` and `tools/fetch_medicaid_fees.py`, the fee table transcribed by hand in
  `tools/sources/medicaid_dispensing_fees.csv`, and `tools/sweep_rules.mjs`, which counts how many
  products each card rule reaches.
- Tools for a data refresh: `tools/check_refresh.py` compares new data with the previous data,
  `tools/reverify_spotchecks.py` re-checks NADAC and Part D spot checks against the government
  APIs, `tools/showcase.mjs` prints the showcase's figures, and `--require-online` fails a fetch
  that stayed on its cache (decision 55).
- A press kit on the website, `press/`, built on every deploy: the showcase's figures with
  their states and source lines, the build's counts (5,936 products, 30,031 NDCs) and source
  dates, a paragraph a journalist can paste, the DOIs from `CITATION.cff`, contact through
  GitHub issues, and the honesty lines. Every number on it comes from `data/drugs.json`
  through the core. Its pictures are rendered from the same build: the wordmark, the three card
  screenshots, and a 6-second reveal clip of the card in 16:9 and 9:16 (`tools/record.mjs`,
  encoded by `tools/gif.mjs` with no new dependency). The README shows the clip on its second
  line (decision 51).
- The Zenodo DOI in the README and `CITATION.cff`: 10.5281/zenodo.23457871 for all versions, 10.5281/zenodo.23457872
  for v0.1.0.
- The website, `destinjones.github.io/openbill`, deployed from `main` by
  `.github/workflows/pages.yml` with the real data file (decision 38).
- "NADAC + median Medicaid fee" on every card whose quantity is not a placeholder (4,785 of 5,955
  products at their starting quantity): the NADAC total for the amount shown plus $10.50 once per
  fill, the median professional dispensing fee of the states and DC in CMS's table for the quarter
  ending September 2026 (50 fees; Texas gives only a formula). It is always `estimated`, never
  called a cash price, and nothing is compared with it as a multiple. It replaces the
  markup-and-flat-fee model first added here (decision 39). OpenBill copies, stores and shows no
  price from any cash-price company or pharmacy site. `medicaidFeeMedian()`, `medicaidFormula()` and the `medicaid-fee-estimate` rule are in
  `src/core/rules.js` (decision 61).
- "What were you charged?": an optional amount on the card, shown as a difference in dollars from
  the average invoice price for the stated quantity ("For 30 tablets, $12.00 is $8.29 more than the
  average invoice price ($3.71).") and labelled as the reader's own number. It is held back on a
  placeholder quantity. It is never sent or saved by OpenBill; it rides in the URL hash (`&paid=`),
  so the browser's history keeps it, and the card says so. `parsePaid()`, `paidComparison()` and
  the `what-you-paid` rule are in `src/core/rules.js` (decisions 40 and 63).
- Static drug pages on the website, built on deploy by `tools/site.mjs` and not committed: one
  per product with its numbers in the HTML, one per FDA pharmacologic class, an A–Z index, a
  preview image per product, and `sitemap.xml`. They run no script and use the same core rules
  as the card (decisions 41 to 44). `src/core/slug.js` and `src/core/related.js` (classes, brand
  and generic siblings, related drugs) are new and unit-tested.
- `identity.pharm_classes` in `data/drugs.json`: FDA's `PHARM_CLASSES` for the row's exact
  package. Present on 24,902 of the 27,083 rows with an FDA identity, 329 established classes,
  with the new counts `identity_with_pharm_classes`, `identity_pharm_classes_ambiguous` and
  `epc_classes` (decision 43).
- methodology.html: what happens to the amount a reader types, and a section on the drug pages.
  `docs/DATA-QUALITY.md`: pharmacologic class coverage.
- `docs/HAND-CHECK.md`: a worksheet for checking ten products by hand against the raw
  government files, with where each figure is and the value to expect.
- Product names that share a slug each get a suffix from their own name (`siteSlugs()`,
  decision 46); CI builds the site's pages in the required `test` job. The site has a
  `404.html`.
- An OTC product's fee estimate says the $10.50 median leaves out over-the-counter fees, which can
  be lower (Minnesota's is $3.65): 962 cards (decision 77).
- Each card has a "Help paying for this" block after the figures, closed until opened: Extra Help
  with its 2026 limits, the Part D out-of-pocket limit and highest deductible for 2026 and 2027, the
  Medicare Prescription Payment Plan, free SHIP counseling, Medicaid and asking for a generic. Each
  route links the government page it was read on, on 2026-12-02. It asks nothing and decides nothing
  about who qualifies (decision 79).
- Insulin cards and drug pages say Medicare limits covered insulin to no more than $35 for a
  one-month supply of each product, and that other costs may apply, with "Medicare's price is not
  your price.": 75 products, 72 by FDA class and the 3 Afrezza kits by FDA's name, never a GIP
  agonist (decisions 79 and 81).
- The site has a help page, `/help/`, with the same routes. Every drug page and the footer link it,
  and it is in the sitemap (decision 79).
- Every page's footer says who runs OpenBill: "OpenBill is an independent open-source project by
  Destin Jones, not a government site. No account, no ads, no tracking, no paywall. Not a lead-gen
  funnel." (decision 83).
- A card whose negotiated price is the drug's last says when the drug leaves Medicare's negotiation
  program, in any year: Entresto, NovoLog, Fiasp, Stelara and Xarelto on 2027-01-01, and Farxiga,
  Januvia and Janumet on 2028-01-01. After that day it says the drug left, with no out-of-date chip
  (decision 82).
- A brand's card opens with a row under its name for the generic CMS lists on its NADAC rows:
  "Generic, a different product: ATORVASTATIN 20 MG TABLET. Average invoice price (NADAC) $0.85 for
  30 tablets", a link to that generic's card at the same quantity when one product in the file
  matches it exactly (452 brands), the figure without a link when none does (232), and a line saying
  the file lists none (987). Generics and biologics get no row (decision 84).
- Below a brand's figures: "Ask your pharmacist or prescriber; do not switch on your own.", where the
  generic's figure comes from, and the brand's lowest average invoice price as a multiple of the
  generic's highest ("671 times" for LIPITOR 20 MG), never on a placeholder quantity; when the brand
  is lower, the row says so (decision 84).
- Search results for a brand with a generic figure add a second line with it (decision 84).
- Drug pages show the same row under the title, with a plain link to the generic's page, and give
  the multiple after the generic's paragraph (decision 84).
- methodology.html: "A brand's generic on file" (`#generic-gap`), which says no pharmacist has yet
  read the pairs it links.
- `docs/GENERIC-CHECK.md`: thirty linked pairs for a pharmacist to read, drawn by
  `tools/generic_check.mjs` with seed 84. No clinical review has been done (decision 84).
- "Told a price?" under a card's title jumps to the field, now "What were you quoted or charged?"
  (decision 85).
- An amount typed on the card is listed among the card's figures for the same quantity, lowest
  first, with each figure's state and "your number" on the reader's own. One sentence gives the
  difference in dollars from this product's average invoice price, and from the generic's on a
  brand that has one. There is still no multiple (decision 85).
- "What to ask" on every card: questions for the pharmacy about that product and quantity, with
  "Copy these questions" and, where the browser can share, "Share these questions". The copied
  text never includes the amount typed (decision 85).
- Drug pages list the card's figures lowest first under the card, with "Check a price you were
  told", a link to the app card at the same quantity, and "What to ask" right after the card
  (decision 85).
- "How to read a card" spells out NADAC and NDC once (decision 86).
- "Other strengths, forms and brands" on the card, closed after the quantity: links to the products
  that share its generic name, which keep a quantity and an amount you set when they are priced in
  the same unit (decision 86).
- methodology.html: "What to ask at the counter" says which question is asked when; each drug
  page's questions link to it (decision 85).
- The press kit gives the base rate: of the 1,847 products with a Part D multiple, the middle one is
  1.3 times; 2% are at or above the showcase's 12.5 times, and 397 are below 0.95 times (decision 86).
- `tools/fold_sweep.mjs` counts the cards whose figures or "Medicare's price is not your price."
  end below a 360×780 phone's first screen (decision 86).
- "Use this number" on every card, after "Wrong? Tell us": the card's figures as sentences with
  their state and file dates, what you can and cannot say from them, a dated link, a footnote, an
  APA reference and a BibTeX entry, each with a copy button, and links to the government's own
  records to check each figure (decision 87).
- A dated link (`&asof=`) says whether the page still holds the NADAC file it names. When it holds
  another, it gives both dates, says "We don't know yet what this file said." and links that file's
  record on data.medicaid.gov (decision 87).
- Drug pages have "Use this number" too, closed after "What to ask", as plain text and links
  (decision 87).
- methodology.html: "Use this number" (`#use-this-number`) gives its parts and every claim the
  figures do not support, with its reason (decision 87).
- "Add to my list" on every card, and "My list (n)" beside the search box once the list holds
  anything (decision 88).
- The list screen: up to 20 medicines, each with its amount, its average invoice price total and
  Medicare's figure with their states and dates, and Remove; one sum of the average invoice prices
  only; "Copy link", "Copy text" and "Print". The list lives only in the page's address (decision 88).
- A name no longer in the NADAC file stays on the list as "We don't know yet: … is not in the NADAC
  file of …", with a search link, and is left out of the sum (decision 88).
- The list prints as one letter sheet with two blank columns to fill in at the pharmacy, "Cash price
  they quote" and "My plan's copay", then the sources, file dates and build id (decision 88).
- Drug pages: an "Add to my list" link to the app, and a one-medicine sheet with the same blank
  columns when printed (decision 88).
- methodology.html: "My list" (`#my-list`) says where the list lives, what it holds and how its sum
  is worked out, with the rule "My list's sum" (`#list-total`) (decision 88).

### Changed

- Drug pages' structured data is a `WebPage` whose main entity is the `Drug` and whose mentions are
  the `DrugCost` entries, since schema.org's `Drug` has no `cost`. Each entry's origin names its file
  and the date it was retrieved. Class, letter and index pages are `CollectionPage`s (decision 97).
- The page's heading is the OpenBill stamp, and its title is "OpenBill: public US drug price
  figures, each with its source and date" while the example card shows. A card's title is a level-2
  heading, and the browser tab names the drug once a reader opens one (decision 97).
- "Wrong? Tell us" says it opens a GitHub issue, needs a free GitHub account and can be read by
  anyone, and each issue form says it is public (decision 97).
- Lists sort a number written with a thousands comma as one number: CREON 3,000 comes before
  CREON 12,000 (decision 97).
- The site's preview card shows what OpenBill is and the NADAC file's date, and no drug's figure
  (decision 97).
- A static page's footer says when the page was updated as well as when the data changed, and the
  page's structured data gives the same date (decision 97).
- A printed static page leaves out its skip link, breadcrumbs, letters, "On this page" row and
  footer links (decision 97).

- 13 cards now show Medicare Part D's figure because a name CMS cut at 30 characters is matched,
  such as TRIAMTERENE-HYDROCHLOROTHIAZIDE 37.5-25 MG TB under "Triamterene-Hydrochlorothiazid"
  (decision 91).
- 7 AMOX-CLAV cards and the clotrimazole-betamethasone lotion now say Part D's one average mixes
  units, instead of "no row" (decision 91).
- CLOTRIMAZOLE-BETAMETHASONE CRM no longer shows a Part D figure: CMS's one average mixes its
  grams with the lotion's millilitres (decision 91).
- `data/drugs.json` is schema `openbill.drugs/5`, with Part D's totals by name (decision 92).
- The page is 1.12 MB gzipped, up 19 KB, most of it the totals. On a slow phone the first card
  still comes in under 8.4 s (decision 93).
- A card opened from an NDC (`&ndc=`) says "Your NDC" after the figures, not above them, so the
  figures and "Medicare's price is not your price." stay on a phone's first screen (decision 90).
- My list: an amount you type is yours, even a 1 for a medicine whose card starts at a stand-in
  amount. It is added to the sum and printed without the stand-in words, and its link opens the card
  at your amount (decision 90).
- On a brand card, "Ask your pharmacist or prescriber; do not switch on your own." moves to where
  it fits when you turn the phone or change the window's width (decision 90).
- "Other strengths, forms and brands" carries a quantity you set to the other card, never the amount
  you typed, and that card keeps the quantity as yours (decision 89).
- On a brand card whose generic row links to the generic's card, "Ask your pharmacist or prescriber;
  do not switch on your own." is in the row, under the link. On 2 cards it stays in the notes, so
  "Medicare's price is not your price." stays on a 360×780 screen (decision 89).
- The line that insurance, coupons and discounts change what people pay comes right under the list
  of figures with your number, as well as in "What to ask" (decision 89).
- A dated link's note ("This link names the NADAC file of ...") comes after the figures, not above
  them, so "Medicare's price is not your price." stays on a phone's first screen (decision 89).
- "You can say" gives a negotiated price's last day: "... per tablet from 2026-01-01 through
  2026-12-31." (37 cards; decision 89).
- "You cannot say" no longer says no government file publishes cash prices; it says none of the
  files OpenBill uses does (decision 89).
- My list leaves a medicine at a stand-in amount out of the sum, and the printed sheet and copied
  text say "a stand-in amount, not read from a package" after its amount (decision 89).
- The README says every number has a state, and gives the source and dates for each figure read
  from a file, not for every number (decision 89).
- On a quantity we can't read, "We don't know how much one package holds…" is in "How the two
  compare", not a line above the figures, and only on a card with a Part D or Part B figure, where
  the amount on the label lets the card compare. "Medicare's price is not your price." now ends on
  the first screen of every card on a 360×780 phone (decision 86).
- The quantity's hint says OpenBill never sends or saves the quantity either (decision 85).
- methodology.html: the what-you-paid rule describes the list of figures, and "What OpenBill shows"
  adds what to ask at the counter.
- The press kit no longer says the multiple is "not so large that the two may not measure the same
  thing" (decision 86).
- Search results lead with the total the card opens with, for its quantity ("$0.44 for 30 tablets"),
  then NADAC per unit in the card's words ("per tablet", "per mL"), not "per EA" (decision 83).
- The FDA line on the card says what OpenBill takes from FDA's file: "FDA NDC Directory file of
  2026-12-02: 1 day old. OpenBill takes only names, forms and package sizes from it." (decision 83).
- Part D's caveat says its average is "not specific to any one product or package code (NDC)",
  not "this NDC" (decision 83).
- The README's screenshot alt text describes only what the picture shows, and says the multiple in
  words: "12.5 times" (decision 83).
- The README and the methodology page say which figures carry their file and dates on the card,
  rather than every number (decision 83).
- The panel's line on Part D's older figure gives CMS's estimate for the 2028 prices too (thirteen
  prices, 45% lower net spending), and keeps its warning for any cycle (decision 82).
- Data refresh: the NADAC file of 2026-12-02 (was 2026-11-04), 30,157 NDCs in 5,950 products (was
  30,102 in 5,955), the FDA NDC Directory of 2026-12-02 and Medicare's negotiated price file of
  2026-11-25 (was 2026-11-02), which adds the prices from 2028-01-01. Part D (data year 2024), the
  Part B limits (October 2026 quarter) and the fee table (quarter ending September 2026) did not
  change.
- A card with a negotiated price lists every later price beside it, each from its own start
  date ("Medicare's negotiated price from 2027-01-01: ...", then "... from 2028-01-01: ..."), and
  never as today's price (decisions 81 and 82). The
  line that said CMS had not posted the 2028 prices is gone; Xeljanz and Xolair, dropped before
  CMS set a price, show none (decision 80).
- Data refresh: the NADAC file of 2026-11-04 (was 2026-10-14), 30,102 NDCs in 5,955 products (was
  30,031 in 5,936), and the FDA NDC Directory of 2026-11-06. Part D (data year 2024) and the Part B
  limits (October 2026 quarter) did not change. Schema `openbill.drugs/4`; `data/drugs.json` is
  about 75.5 MB (decision 57).
- The masthead names the NADAC file and its date. A NADAC file is `stale` after 14 days and `out of
  date` after 60, with a line not to rely on the price; the negotiated price file is stale after 92
  days and the fee table after 183 (decision 57).
- NADAC is called "Average invoice price (NADAC)" everywhere: a CMS survey average of retail
  pharmacies' invoice prices, which leaves out off-invoice discounts (decision 58).
- Medicare's figures are named for what they are, "Medicare Part D gross cost" with its year and
  "Medicare Part B payment limit", and "Medicare's price is not your price." follows every Medicare
  figure on every screen. Every Part B comparison is `estimated`, and an insulin pen under the
  pump-insulin code has no Part B figure (decision 62).
- The comparison is "How the two compare": a sentence naming both figures and both years, in
  "times". It never says who keeps the difference; methodology.html says no public file does
  (decision 59).
- A start of 1 with nothing to say how much one package holds is a placeholder: the card shows the
  price for 1 unit and asks for the amount on the label, with no multiple, no estimate and no paid
  difference until then. 1,170 products (decision 63).
- An oral tablet or capsule starts at FDA's package count when every NDC FDA lists gives one count
  under 30, offered first, before 30, 60 and 90: 229 products (decision 64).
- Part D joins 19,902 of 30,102 rows to 1,557 names (was 19,199 rows and 1,456 names), after six join
  changes, each checked by hand (decision 68).
- Search suggestions say what they are, and a different medicine is labelled as one; a suggestion
  two edits away is offered only for words of 7 letters or more, so ADVIL no longer suggests ADVAIR.
  A search with no match no longer says to try the generic name (decision 67).
- Search lists the plain form first: "metformin", "amlodipine" and "naltrexone" start with the
  plain tablet, and strengths read in number order (sertraline 25, 50, 100). Release forms, vials
  and combinations follow, and naming one ("metformin er") still finds it first (decision 54).
- Enter opens a drug only when the search has one answer or you typed its exact name. Otherwise it
  moves to the list and the next Enter is your choice, and Enter on text you already chose from
  never replaces the card.
- Search matches the start of a word, never the middle: "statin" no longer lists NYSTATIN, "lopid"
  no longer lists CLOPIDOGREL, and "syringe" no longer finds syrups. A match on part of a later word
  says "Partial match". Brand names NADAC does not use now find nothing rather than another drug.
- Spelling suggestions no longer offer a word two edits away that starts with a different letter.
- The search list comes back when you return to the box, closes when you click elsewhere or the
  address changes, and the arrow keys move through it.
- A card opened from an NDC names it ("Your NDC") above the figures and keeps it in the address
  (`&ndc=`), so a reload or a shared link keeps it.
- "Sources and method" keeps each NDC and each repeated record behind its own summary: on
  ATORVASTATIN 10 MG at 360 px wide it goes from 53,961 to 9,325 px.
- Preview images are about 40% of their old size, written with a palette and still PNG (decision 55).
- "Data changed" and the sitemap's dates move with the data, not with code changes (decision 55).
- The website deploys after CI has passed for that commit, browser checks included (decision 55).
- A Part B quarter that has not started says so, rather than blaming the reader's clock (decision 55).
- Part B limits come from the newest quarter that has started, not one posted early (decision 55).
- "Wrong? Tell us" links stop at 5,000 characters, which GitHub's form accepts (decision 55).
- A reload opens at the top of the page, so that Back always lands on the card's title (decision 56).
- `tools/check_refresh.py` also stops a new file that drops most NDCs, has an older NADAC week, has
  no reject count, has part of its prices shifted, or has a price that is not a positive number
  (decision 56).
- The website deploy fails, rather than quietly skipping, when it cannot ask GitHub which commit
  `main` is at (decision 56).
- Drug pages say more about their own product and repeat less (decision 52): a table of the
  product's other strengths, forms and brands with their NADAC and Medicare figures per unit;
  where its NADAC price sits in each FDA class (`classStanding()`); for more than 6 NDCs, a
  labeler table and the dates its prices took effect. What every page shares (what NADAC and
  Medicare measure, how the two compare, the fee estimate's method, the starting quantity, the five
  honesty rules) is now a link into methodology.html, and the questions answer only what the rest of
  the page does not. `node tools/uniqueness.mjs` measures it: the median page's own share of its
  prose went from 10.2% to 20.9% (10th percentile 7.2% to 13.6%), and the tests hold it to a floor.
- Links into the website itself are checked against this commit's build of it, not the live
  deploy; the CI `links` job builds the pages first (decision 50).
- The default card, the README and its screenshots show the showcase, ARIPIPRAZOLE 10 MG
  TABLET at 30: average invoice price $3.71 in the NADAC file of 2026-12-02, Medicare Part D gross
  cost for 2024 $46.50, 12.5 times, `estimated`; NADAC + median Medicaid fee $14.21 (decisions 45
  and 57). They used to show metformin.
- `data/drugs.json` grew from about 35 MB to about 38 MB with the pharmacologic classes, and to
  about 75.5 MB with schema /4 (decision 57).
- Starting quantity by dosage form: a product priced per EA starts at 30 only when it is an oral
  tablet or capsule (or lozenge or troche) by FDA's dosage form and route, or by its NADAC
  description when FDA does not list it; kits, pens, syringes, vials, patches, inhalers,
  suppositories and anything undecided start at 1, with 1 / 2 / 3 buttons and a reason that
  names the form. Drug-page titles, descriptions and preview cards quote the card's own pack
  total again (decision 48).
- Starting quantity, refined (decision 49): tablets and films taken under the tongue or against
  the cheek (FDA route `SUBLINGUAL` or `BUCCAL`) start at 30 like swallowed ones; a product whose
  NADAC name says tablet or capsule and most of whose FDA-listed NDCs are oral tablets or
  capsules starts at 30, and the reason names the outlier listing (febuxostat 40 and 80 mg,
  sevelamer 800 mg); a product priced per ML or GM whose FDA package is a shipping case, or a
  carton of 10 or more identical bottles, tubes, vials, jars or ampules, starts at one inner unit
  (TACLONEX: 60 g, not a case of 2,400 g). 132 products change; 3,565 products start at 30 and
  656 at 1 per EA, and 91 priced per ML or GM start at one inner unit.
- The preview images stay PNG (`og/<slug>.png`, `og/site.png`, `og:image:type` `image/png`).
  JPEG at quality 80 was tried and made them 14.4% larger (480.1 MiB against 419.5 MiB), so it
  was reverted (decision 48).
- A name with no row in Part D's file now says "We found no row under this name … CMS shortens some
  long names, and leaves out drugs with under 11 claims." It no longer calls the drug OTC or rare
  (319 cards, decision 75).
- NADAC explanation code 2 is shown as filed. Only code 4 counts as carried forward: 795 rows, down
  from 851 (decision 76).
- The page works out each Part D name's name-wide test when a card first needs it, not every name
  at start (decision 78).
- The page loads faster on a slow phone and no longer freezes while it loads: 1.07 MB gzipped
  instead of 1.68 MB, the first card in 7.2 s instead of 11.5 s on slow 4G at 6× CPU, and no task
  over 0.6 s; every card reads exactly as before (decision 78).
- The archive descriptions in `.zenodo.json` and `CITATION.cff` use the stage 2 wording.
- The wrong-price issue template names the figures with the card's own labels.
- A Medicare negotiated price starts at the reader's own midnight: on the evening of 31 December in
  US time zones the card no longer shows next year's price as today's (decision 81).
- The README and its screenshots show the 2026-12-02 showcase: average invoice price $3.71, 12.5
  times, NADAC + median Medicaid fee $14.21.

### Fixed

- No Medicare Part D total is shown for a name CMS files twice, once plain and once with a star. The
  IMITREX cards had shown $28,423.89, the plain row's, as "all strengths and forms"; the starred row
  has $5,135,591.41 (decision 99).
- No Part D total is shown when the product's own Part D row could not be picked, or is filed under
  another name (decision 99).
- Where CMS flags a name's average per unit as an outlier, the card, the search, the drug page and
  "Use this number" say so beside the name's total (81 cards; decision 99).
- A name's Part D total says that it is every claim in the year, and "not a cost of this product or
  of any one fill" (decision 99).
- VOQUEZNA DUAL PAK no longer starts at "7.2 each": Medicaid's two programs count it in different
  units, so its card says that there is no average fill to use (decision 99).
- My list calls Medicaid's average fill `derived`, and its sources name CMS's State Drug Utilization
  Data (decision 99).
- "Use this number" on an extreme comparison no longer says that OpenBill gives no multiple and then
  gives one (decision 99).
- The since-January line gives prices per unit when both totals round to the same amount (decision 99).
- "Average invoice price this year" is now "Average invoice price, 2026", the year of the file, so it
  stays right in January, before the new year's first file is in (decision 99).
- A page left open past midnight uses the new day for the next card you open: which negotiated price
  is in force, and how old each file is (decision 99).
- Screen readers list a card's headings under the medicine's name, not beside it (decision 99).
- A drug page prints on one Letter sheet again, but for 12 of 5,950; the longer list of sources had
  pushed 1,140 more onto a second (decision 99).
- The A–Z index's letters are full-size targets on a phone (decision 99).
- The weekly chart's highest and lowest prices are readable on a phone (decision 99).
- The weekly refresh no longer stops when the showcase's price moves, at a new quarter or at a new
  year's first file; its pull request names what a person must still check (decision 99).
- In dark mode, a printed list, a drug page's printed sheet and a printed card came out as pale text
  on white paper. Every printed page now uses dark ink (decision 89).
- A printed card no longer shows "Told a price?", "Add to my list" or "Other strengths, forms and
  brands" (decision 89).
- A tap at the bottom of a brand's link to its generic opens the generic's card, not the "What were
  you quoted or charged?" box (decision 89).
- Enter pressed in My list's "Add a medicine" box while the search was loading adds the medicine
  once search is ready, as the main search box does (decision 89).
- A list link too long to read whole says it had more medicines than a list can hold, with no count
  of the part it never read (decision 89).
- A list link with characters such as "!" or "," in its names comes back whole after the page
  rewrites the address; it could lose rows on the next read (decision 89).
- Screen readers hear "Use this number", "Other strengths, forms and brands (11)", "Help paying for
  this" and "Sources and method" without a "+" or "−" after them (decision 89).
- An amount you type that equals one end of a range by NDC says "the same, to the cent, as the low
  end of" (or the high end), and a range whose ends show as one figure gives one difference: "$0.01
  more", never "$0.01 to $0.01 more" (decision 89).
- The fee estimate's working shows a NADAC total under half a cent as "<$0.01", never "$0.00"
  (decision 89).
- methodology.html's "What you were quoted or charged" example quotes the sentence the card says
  (decision 89).
- A drug page's questions at the counter name a generic only when its row links one. 41 pages no
  longer name one: CMS lists no corresponding generic for 34 (EDLUAR 10 MG SL named a zolpidem
  tablet that is swallowed), 5 have a figure no product matches (NEXIUM DR 20 MG named a store
  brand), and 2 are biologics. 10 name the one whose prices match CMS's figure (MEDROL 4 MG, the
  tablet, not the dose pack; decision 84).
- A card's working ("30 × $72.1921665 per tablet") gives the unit price to as many decimals as it
  takes to come to the total beside it; on 18 cards it was a cent off (decision 83).
- One package code without the Medicare figure is "the other", in the singular: "The other's reason
  is in Sources and method." (83 products; decision 83).
- The methodology page says "Code 4 means", not "Codes 4 mean" (decision 83).
- An arrow key pressed straight after typing stays in the search list; before, the list could be
  replaced under it and the focus lost.
- Selecting the search text by dragging past the edge of the box no longer closes the list.
- Back to a card puts its title in view; it used to be about a screen above (decision 56).
- Back, Forward or a link to the same drug at another quantity or amount paid updates the boxes even
  while you are typing in them, so a box never disagrees with the figures beside it.
- A quantity box holding something that is not a number, such as "1e", says so instead of being
  read as empty.
- Enter pressed while the data is still loading is dropped if you then move elsewhere, press
  Escape or keep typing, and Enter in an empty box is not kept at all.
- "Search is ready" is said once, not twice.
- The skip link, or the loading line's link, used while the data loads keeps the focus in the card.
- When the data cannot load, focus on a Try link or in the search box moves to the message.
- "No drug by that name" is no longer said in the search box's status after a real card opens.
- A plain link such as `#top` over a message keeps the message's address, so a reload shows it
  again.
- A note that a link's NDC is not this drug's goes away when you follow a clean link to the same
  drug.
- A link of a bare drug name followed by `&qty=45` opens that drug at 45, and a link whose name is
  only control characters says it names no drug.
- The NDC guessed from a 12-digit number is no longer shown as your NDC once its result opens.
- Links inside the loading and error messages no longer push their lines apart.
- A link's quantity written "5." or "+5" shows as 5 in the box.
- `tools/reverify_spotchecks.py` asks NADAC again when it is busy, names the result it used, and
  says "rewritten" only when it rewrote; a Part B zip with a broken stream gives a reason, not a
  traceback (decision 56).
- A 10-digit NDC without hyphens that fits more than one drug lists them all, FDA's own form first,
  and says to check the hyphens, instead of opening one (`8330100101` opened gabapentin, not the
  metformin package FDA prints that way).
- Search reads NDCs written with dots or slashes, with a lost leading zero (`378-7185-05`), with
  hyphens in no layout, or as labeler and product only (`0378-7185`).
- An NDC NADAC does not list, when another package of the same labeler's product is listed, is
  called a different package instead of silently showing that one. The no-match message says it
  once, and says most of FDA's prescription packages are not in NADAC.
- A 12-digit number is treated as a guess and says it is not an NDC.
- The skip link, and any other `#fragment` or `#utm_source=…` on a link, keeps the card instead
  of replacing it with "That link does not name a drug" (decision 53).
- A drug name in a link works in any case, and without `drug=`; a name the file does not have
  goes into the search box with its results.
- The browser tab's title says what the card says, on messages and failures too.
- A screen reader no longer hears the last drug's prices over the next card: the status names the
  drug, is written once per change, and says when the page is ready.
- An unusable quantity is tied to its field and said in the status.
- A crafted quantity in a link, such as `qty=1e300000000`, is refused at once in plain words
  instead of freezing or crashing the tab.
- A very long name or quantity in a link is cut short on the screen, and the search box takes 200
  characters.
- The search box works while the data loads: what you type is kept, and the results appear when
  it is ready.
- The page stops freezing for seconds on a slow phone (longest task at 6x CPU about 2.9 s to about
  0.6 s), and the card arriving no longer moves the page.
- With JavaScript off or blocked, or when the data cannot load, the page says so plainly, hides
  controls that would do nothing, and links the plain A–Z pages.
- Safari below 16.4 gets the promised message instead of "Loading" forever.
- The stamp goes back to the default card without downloading the page again.
- A saved copy of the page links to the website for the method and the data, not to files it does
  not have.
- The skip link no longer sits over the masthead at a large font size.
- A row with no Part D join no longer says "No Medicare Part D spending row matched this drug by
  brand or generic name", which was false where Part D has a row with the name that the builder
  refused (decision 47).
- A very long `&paid=` in a link no longer stops the card in WebKit and Firefox: `parsePaid()`
  refuses over-long text before any arithmetic.
- Drug pages: a counter question names a generic only when FDA lists the same form, route and
  strength; kit and injectable titles give the unit price; the Part D figure is described as an
  all-strength average with "Medicare's price is not your price."; the preview cards' quantity,
  state chips and dates are legible at link-preview size.
- The Pages build job has read-only permissions and a started deploy is never cancelled; the
  preview renderer runs with JavaScript off; `--out` is emptied only when it holds the
  `.openbill-site` marker.
- A brand's Part D note names the brand CMS averages under ("sold as Abilify"), not the generic.
- Negotiated prices show 6 decimals everywhere, as CMS files them ($4.145072, not $4.14507).
- The negotiated price's freshness line no longer says "file file".
- Part B cards no longer name a plan or PBM as keeping the difference; Part B pays the provider
  (decision 77).
- A wholesale case or multi-pack names its inner unit: "For 1 carton: 60 grams", not "1 package"
  (92 products, decision 77).
- A Part D card whose negotiated price is only an alternate says in Sources and method why it shows
  no multiple against it.
- Sources and method gives "Not compared" for a negotiated price, and one line with the Part D and
  Part B reasons for an NDC with no Medicare figure.
- The chip legend gives the spec's meaning for each state, and each chip on the card points to it.
  The FDA package chip's spoken name starts with its visible text.
- A multiple under 0.01 is read out as "less than 0.01 times".
- A brand search that lists the generic's products says that first to a screen reader.
- Name-wide and time-gap cards no longer show the source line of a multiple they do not show.
- The Effective row in Sources and method no longer ends with a stray quote.
- Drug pages say "(the N NDCs differ)" once, and the questions to ask use the card's own words
  ("with my insurance").
- Old comments with retired phrases are gone from the page's inline script.
- The negotiated price's freshness line says new files "come out when CMS adds, changes or ends a
  price"; it said "files come out as CMS updates it".
- 991 drug pages that show another strength's Medicare figure, but none of their own, now say
  "Medicare's price is not your price." on the page (decision 81).
- methodology.html no longer says some negotiated prices are not published yet; it names only the
  reasons this build has.
- The help page's description says its programs may help you pay; it said they may lower what you
  pay, which the Payment Plan does not.
- The $35 insulin figure's source line no longer says the limit runs only through 2026: the page
  gives no dates, so it shows the day it was read.

## [0.1.0] - 2026-10-18

Phase 1: drugs.

### Added

- NADAC fetch and build. `tools/fetch_nadac.py` finds the newest yearly NADAC dataset on
  data.medicaid.gov, downloads it only when it changes, and records its sha256, size and
  ETag in `tools/cache/manifest.json`. `tools/build_drugs.py` keeps the newest weekly file
  in it (As of Date 2026-10-14, 30,031 NDCs) and writes `data/drugs.json`, one row per NDC
  with a provenance record on every price.
- Fetchers for the FDA NDC Directory (`tools/fetch_fda_ndc.py`), Medicare Part D Spending
  by Drug (`tools/fetch_partd.py`) and the Part B payment limit and crosswalk files
  (`tools/fetch_asp.py`), sharing one cache and sha256 manifest (`tools/cachelib.py`);
  `tools/fetch_all.py` runs them all, and `--offline` verifies the cache without the network.
- FDA NDC Directory identity join: each NADAC NDC matched exactly to its FDA package NDC for
  names, dosage form, strength, labeler and package description.
- Medicare reference prices: Part D average spending per dosage unit (data year 2024),
  joined by brand and generic name, and Part B payment limits (October 2026 quarter), joined
  by exact NDC through the ASP NDC-HCPCS crosswalk and converted to the NADAC unit. Part D
  comes first, because NADAC measures retail pharmacies and Part D pays for drugs they
  dispense; Part B is used when there is no usable Part D figure, and both show in the
  provenance panel. A spread against Part D is always `estimated`; a spread against Part B
  is `derived` only when one labeler bills under the code. An estimated spread at or beyond
  20× or 0.2× (tested on the unrounded ratio) is still shown, but the card's headline is
  "These two figures may not measure the same thing" instead of a sentence such as "Medicare
  paid 99% less", with the multiple beside it and a caveat saying why. A spread just inside a
  threshold gets the digits that keep it from reading as the threshold (0.2046 is "0.205×").
  Part B labelers are counted as companies, however the crosswalk spells them. A Part D spread
  for a product whose NADAC is 20× or more the other products' under the same Part D name says
  so in its first caveat.
- Part D join rules: a row joins a Part D name CMS marks with `*` (an average over several
  routes) only when it has an FDA identity on the route the name's rows share; rows with no
  identity, on another route or in a tie are counted under `multi_route_no_identity`,
  `multi_route_minority` and `multi_route_tie`. A row with no exact FDA package match can be
  matched (never given an identity) through FDA's record for its product code; trade names
  without a release marker can join their one unmarked Part D row when FDA lists only one
  release family for them; and rows matched by the plain generic name move to the Part D
  presentation their NADAC description names (metformin ER gastric and osmotic tablets).
- Part B package reconciliation for kits NADAC prices per EA (counted as whole kits) and for
  crosswalk lines whose billing-unit columns disagree (settled only when FDA's strength gives
  the same number exactly). `counts.part_b_unit_reconciled_by` says which rule reconciled each
  row. A package size that cannot be reconciled is kept as a `quantity` with no unit, because
  the crosswalk does not state one.
- `data/drugs.json` schema `openbill.drugs/3`: Part D figures are written once per CMS brand
  and generic name (`part_d_names`) and Part B limits once per HCPCS code (`part_b_codes`),
  and each row points at them, because those figures are not per NDC. The file is 35.1 MB
  instead of 60.2 MB. `linkRows()` in `src/core/pack.js` joins the rows to the tables.
- The page, `openbill.html`: search a drug and see what pharmacies pay, Medicare's
  reference price and the spread between them, with the state, source, file, effective date
  and retrieved date on every number, a provenance panel, and a prefilled "Wrong? Tell us"
  issue link. A pack total for the quantity entered keeps the state of the price it
  multiplies. A calculated figure shows each input's own date or period beside it. Ages are
  counted against today's UTC date. Works from `file://`, offline, at 360px and up, light and
  dark. Unpacking its data needs Chrome or Edge 103+, Firefox 113+ or Safari 16.4+; an older
  browser is told plainly that it cannot unpack the data.
- `build.js`: a dependency-free bundler that inlines the code, styles, fonts and the packed
  data, deflate-raw compressed by its own deterministic encoder and base64-encoded (the
  packed JSON is 6.5 MB), and writes a hash-based CSP on every page. The page inflates the
  data with the browser's `DecompressionStream`, checks it against the byte count and sha256
  the build recorded, and shows no figures if they differ. `node build.js --check` fails when a
  generated file is out of date.
- `methodology.html`, generated by `build.js` from the same constants and rules the page runs
  and from `data/drugs.json`: what OpenBill shows and does not show, the four states, every
  rule, the honesty wording, each source with its file, sha256 and dates, how the joins work
  and what they cover (the multi-route Part D rule and the Part B kit and strength rules
  included), the NADAC explanation codes, known limitations (the browser floor and UTC ages
  included), how to reproduce the build and how to report a wrong number.
- `docs/DATA-QUALITY.md`, generated by `build.js`: rows and records by state, source and
  reference coverage, unmatched reasons, each source's dates and age, carried-forward NADAC
  rows, outliers, rejected rows, and the quality floors with PASS or FAIL.
- Tests (`node --test`): core units; `data.test.js` (schema and provenance on every record,
  the NDC join, table keys, one shared route per `*` Part D name, consistent Part D joins
  within a product, the kit and strength-check rules); `spotchecks.test.js` (34 values in
  `tests/spotchecks.json`, each pinned to its source file and independently verified; at
  least ten must apply);
  `build.test.js` (generated files in sync, CSP hashes, inline data unpacks to
  `data/drugs.json`); `quality.test.js` (at least 70% of rows filed, an https URL on every
  source, a source URL on every record, no dollar value at or below 0, every record valid,
  every unmatched reason described, methodology.html describing what the page does);
  `docs-links.test.js` (every relative link and anchor in the docs and both pages, the same
  browser floor in every doc that states it, the browsers the Playwright config runs named in
  README and CONTRIBUTING; external links with `OPENBILL_CHECK_EXTERNAL=1`). Browser checks in
  `tests/browser/` (Playwright): Chromium at 360px and desktop, light and dark; Firefox at
  desktop, light; WebKit at 360px light and desktop dark.
- Docs: README, CONTRIBUTING, SECURITY, GOVERNANCE, CODE_OF_CONDUCT, LICENSE (MIT),
  `docs/ARCHITECTURE.md`, `docs/DATA_SOURCES.md` and `docs/DECISIONS.md` (38 decisions); issue forms for a
  wrong price, a missing drug and a bug; a pull request template; the CI workflow; a
  devcontainer.
- README screenshots of the card (`docs/img/`, 360px light and dark, 1280px light), made
  from `openbill.html` by `node tools/shots.mjs`.
- `CITATION.cff` and `.zenodo.json`, so GitHub's "Cite this repository" and Zenodo's record
  for each release carry the same title, author, licence and version; `tests/citation.test.js`
  keeps them in step with `package.json`.

### Changed

- `data/drugs.json` is stored in Git LFS, so each data refresh adds one LFS object instead of a
  full copy to the history. CI fetches and caches the LFS objects; the devcontainer installs Git
  LFS; `build.js` and `tests/lfs.test.js` say plainly when the file is only an LFS pointer
  (decision 35).
- An NDC whose package is not in the FDA NDC Directory may take its route from FDA's record for
  the same product, so it can join a Part D name that averages several routes; the provenance
  panel says so (decision 37). Majority-route rows keep the multi-route average, disclosed
  (decision 36).

[Unreleased]: https://github.com/destinjones/openbill/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/destinjones/openbill/releases/tag/v0.1.0
