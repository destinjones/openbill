# Hand check: ten cards against the government files

A worksheet for checking OpenBill by hand. It covers ten products of different kinds and the
state fee table every card's estimate uses. For each one it gives what the card shows, where to
find each number in the raw government file, the value you should find there, and a box to
tick. It does not replace the spot checks in `tests/spotchecks.json`
([decision 12](DECISIONS.md#12-spot-checks-are-pinned-to-source-files-every-refresh-re-verifies-at-least-ten)).
It is the slower check a person does once per data refresh, without trusting any of our code.
`tools/reverify_spotchecks.py` re-checks the NADAC and Part D spot checks through the government
APIs and does not replace this: Part B, the negotiated prices and the fee table have no API, and
it runs our code ([decision 55](DECISIONS.md#55-the-refresh-harness-page-dates-smaller-preview-images-and-ci-hardening)).

Every expected value below was read from the cached raw files with a short standard-library
Python script that does not import OpenBill's code and does not read `data/drugs.json`. The one
exception is the fee table, a PDF: its expected values are OpenBill's hand transcription, and the
check is that the PDF says the same. The card values come from `summarizeProduct()` in
`src/core/rules.js`, the code the page runs. Every number agrees. What is worth a look is under
[What did not agree](#what-did-not-agree).

Built from: NADAC file of 2026-11-04, FDA NDC Directory of 2026-11-06, Medicare Part D data
year 2024, Medicare Part B October 2026 quarter, Medicare's negotiated price file of 2026-11-02,
and CMS's state Medicaid reimbursement table for the quarter ending September 2026 (posted
2026-10-22). If a file you download has a different sha256 from the one below, the publisher has
replaced it. Your numbers can then differ: that is a data refresh, not a mistake.

## The files

| file | download it from | sha256 (first 12) | how to open it |
|---|---|---|---|
| `nadac-national-average-drug-acquisition-cost-11-04-2026.csv` (117 MB) | <https://download.medicaid.gov/data/nadac-national-average-drug-acquisition-cost-11-04-2026.csv>, listed on the [NADAC 2026 dataset page](https://data.medicaid.gov/dataset/fbb83258-11c7-47f5-8b18-5f8e79f7e704) | `d81d184cee9b` | **Not in Excel** (see below) |
| `DSD_PTD_RY26_P04_V10_DY24_BGM.csv` (5.3 MB) | <https://data.cms.gov/sites/default/files/2026-06/98218f98-166c-4723-8438-c344a4ef96a6/DSD_PTD_RY26_P04_V10_DY24_BGM.csv>, listed on [Medicare Part D Spending by Drug](https://data.cms.gov/summary-statistics-on-use-and-payments/medicare-medicaid-spending-by-drug/medicare-part-d-spending-by-drug) | `5dcc9d7bd7d7` | any spreadsheet; 14,536 rows |
| `october-2026-medicare-part-b-payment-limit-files-final.zip` | <https://www.cms.gov/files/zip/october-2026-medicare-part-b-payment-limit-files-final.zip>, listed on [ASP pricing files](https://www.cms.gov/medicare/payment/part-b-drugs/asp-pricing-files) | `a9b7afa80aae` | open the member `section 508 version of October 2026 Medicare Part B Payment Limit File 091626.csv`; the column headings are on row 9 |
| `october-2026-ndc-hcpcs-crosswalk-final.zip` | <https://www.cms.gov/files/zip/october-2026-ndc-hcpcs-crosswalk-final.zip>, same page | `e6bbf7c61e6d` | open the member `section 508 version of October 2026 ASP NDC-HCPCS Crosswalk 091126.csv`; the column headings are on row 9 |
| `ndctext.zip` | <https://www.accessdata.fda.gov/cder/ndctext.zip>, listed on the [FDA NDC Directory page](https://www.fda.gov/drugs/drug-approvals-and-databases/national-drug-code-directory) | `643f00bad1f7` | `package.txt` and `product.txt`, tab-separated; FDA replaces the file daily, so expect small differences |
| `cms-negotiation-program-selected-drug-list-maximum-fair-price-data-file-20261102.zip` (44 KB) | <https://www.cms.gov/files/zip/cms-negotiation-program-selected-drug-list-maximum-fair-price-data-file-20261102.zip>, listed on [Selected Drugs and Negotiated Prices](https://www.cms.gov/initiatives/medicare-prescription-drug-affordability/overview/medicare-drug-price-negotiation-program/selected-drugs-negotiated-prices) | `49fbb15dbf06` | open the member `CMS_Negotiation_Program_Selected_Drug_List_and_Maximum_Fair_Price_Data_File_20261102.csv` (556 rows); keep the NDC columns as text |
| `medicaid-prescription-reimbursement-quarter-ending-sep-2026.pdf` (536 KB) | <https://www.medicaid.gov/medicaid-prescription-reimbursement-quarter-ending-sep-2026.pdf>, listed on [State Prescription Drug Resources](https://www.medicaid.gov/medicaid/prescription-drugs/state-prescription-drug-resources) | `37228fa0e1ae` | any PDF reader; 32 pages, one block of rows per state |

To check a file's sha256: `Get-FileHash <file>` in PowerShell, `shasum -a 256 <file>` on macOS,
`sha256sum <file>` on Linux. If you ran `python tools/fetch_all.py`, the same files are in
`tools/cache/` and `tools/cache/manifest.json` lists their sha256.

### The NADAC file does not fit in Excel

The 2026 NADAC CSV stacks all 44 weekly files of the year: 1,328,578 data rows, oldest week
first. Excel stops at 1,048,576 rows, and the week OpenBill uses (As of Date `11/04/2026`) is on
lines 1,298,478 to 1,328,579, so Excel drops all of it without any warning. A spreadsheet
would also strip the leading zeros from NDCs such as `00904736806`. Search the file as text instead.
Every line ends with its As of Date, and a description that has no comma is not quoted, so
these commands print the product's lines for that week:

```powershell
# PowerShell (Windows). Takes a minute or two.
$f = 'nadac-national-average-drug-acquisition-cost-11-04-2026.csv'
$name = 'ARIPIPRAZOLE 10 MG TABLET'
foreach ($l in [IO.File]::ReadLines((Resolve-Path $f))) { if ($l.StartsWith("$name,") -and $l.EndsWith(',11/04/2026')) { $l } }
```

```bash
# macOS or Linux
grep -F 'ARIPIPRAZOLE 10 MG TABLET,' nadac-national-average-drug-acquisition-cost-11-04-2026.csv | grep '^ARIPIPRAZOLE 10 MG TABLET,' | grep ',11/04/2026$'
```

The columns are, in order: NDC Description, NDC, NADAC Per Unit, Effective Date, Pricing Unit,
Pharmacy Type Indicator, OTC, Explanation Code, Classification for Rate Setting, Corresponding
Generic Drug NADAC Per Unit, Corresponding Generic Drug Effective Date, As of Date. Count the
lines too. The count is the card's number of NDCs. Drop the last `grep` (or the `EndsWith` test)
to see every week of the year: the lowest and highest NADAC Per Unit across them are the year's
range the card tests for a threefold move.

### The other files

- **Part D:** filter `Brnd_Name` and `Gnrc_Name` to the names given below and `Mftr_Name` to
  `Overall` (one row per name for all manufacturers together; the rows below it are each
  manufacturer). Read the `_2024` columns: `Avg_Spnd_Per_Dsg_Unt_Wghtd_2024`, `Tot_Clms_2024`
  and `Outlier_Flag_2024`. The file also has 2020 to 2023 columns. A spreadsheet may round the
  average for display, so widen the column. The row numbers given below count the heading
  as row 1.
- **Part B payment limit:** the row whose `HCPCS Code` is the code given; read `HCPCS Code Dosage`,
  `Payment Limit`, `Co-insurance Percentage` and `Notes`.
- **Part B crosswalk:** filter `NDC` (written with hyphens, 5-4-2, like `51991-0735-20`). Read
  `_2026_CODE`, `LABELER NAME`, `PKG SIZE`, `PKG QTY` and `BILLUNITSPKG`. Filter
  `_2026_CODE` to count the labelers on a code.
- **FDA:** in `package.txt`, find `NDCPACKAGECODE` as FDA writes it (given below; FDA's
  hyphenated form, padded to 11 digits, is the NADAC NDC). Take its `PRODUCTID` to
  `product.txt` and read `PHARM_CLASSES`. The `[EPC]` entries are the classes OpenBill's drug
  pages use ([the contract](ARCHITECTURE.md#drug-pages-built-on-deploy-not-committed)).
- **Negotiated prices:** filter `NDC-9` (5-4, like `00003-0894`). Read `MFP Effective Date`,
  `MFP End Date`, `NDC-9 MFP per Unit Price` and `Single MFP per 30 DES`. A price applies from
  its effective date through its end date; a blank end date is open.
- **Fee table:** each state's rows give its ingredient cost basis and its professional dispensing
  fee for a Medicaid fee-for-service fill. The page numbers below are the PDF's own.

### The arithmetic the card does

- **Pack total:** quantity × NADAC per unit, rounded half-up to the cent. The same for the
  Medicare figure: quantity × Medicare's price per unit.
- **How the two compare:** Medicare per unit ÷ NADAC per unit, unrounded. At 1.05 or more the
  card says the Medicare figure "is N times the average invoice price", with one decimal (13.0675
  is "13.1"). From 0.95 to under 1.05 it says "about the same as". Under 0.95 it says "N% below"
  (0.6045 is "40% below"). The hero shows the multiple as "13.1×" or "0.60×". Every comparison is
  `estimated`. The card shows no multiple at all ("Not compared") against a negotiated price, on a
  placeholder quantity, for a Part D name whose products the one average does not fit (the
  name-wide tests), or for a NADAC that moved threefold this year
  ([the contract](ARCHITECTURE.md#rules-the-page-applies)).
- **NADAC + median Medicaid fee:** the pack total at NADAC plus $10.50 once per fill, the median
  state fee ([the contract](ARCHITECTURE.md#nadac--the-median-medicaid-fee-estimated) and
  [the fee table](#the-fee-table-the-median-medicaid-dispensing-fee) below). It is always
  `estimated`. No file has it, so you check the arithmetic and the fee, not a price.
- **Unit prices on the card** show at most five decimals: Part D's `1.5499353611` shows as
  `$1.54994`, and NADAC's `0.05480` as `$0.0548`. A negotiated price keeps all six of its
  decimals in the arithmetic line (`$4.145072`). The pack totals use the full figure.

## Summary

Default quantity: 30 for an oral tablet or capsule priced per EA (all nine EA products here),
and one package for the insulin pen. Kits, pens, syringes, patches and other products priced per
EA start at 1, a placeholder that shows no multiple, no estimate and no paid difference
([decisions 48](DECISIONS.md#48-starting-quantity-by-dosage-form-preview-images-stay-png) and
[63](DECISIONS.md#63-a-placeholder-quantity-shows-no-multiple-no-estimate-and-no-paid-difference-fx-01));
none is on this list. An oral solid whose FDA packages all hold one count under 30 starts at that
count ([decision 64](DECISIONS.md#64-a-product-starts-at-fdas-package-count-when-it-is-under-30-fx-02));
none of these ten does, because their FDA counts are 30 or more or disagree.

| # | product | kind | qty | average invoice price (NADAC) | Medicare | how the two compare | NADAC + median Medicaid fee | checked |
|---|---|---|---|---|---|---|---|---|
| 1 | ARIPIPRAZOLE 10 MG TABLET | showcase | 30 | $3.56 | Part D gross cost $46.50 | 13.1× | $14.06 | ☐ |
| 2 | METFORMIN HCL 500 MG TABLET | common generic, name-wide | 30 | $0.44 | Part D gross cost $1.69 | Not compared | $10.94 | ☐ |
| 3 | ATORVASTATIN 20 MG TABLET | common generic | 30 | $0.86 | Part D gross cost $4.36 | 5.1× | $11.36 | ☐ |
| 4 | LISINOPRIL 10 MG TABLET | common generic, name-wide | 30 | $0.54 | Part D gross cost $2.67 | Not compared | $11.04 | ☐ |
| 5 | ELIQUIS 5 MG TABLET | brand, negotiated price | 30 | $165.64 | negotiated price $124.35 | Not compared | $176.14 | ☐ |
| 6 | GRANISETRON HCL 1 MG TABLET | Part B reference | 30 | $38.41 | Part B payment limit $23.22 | 0.60× (40% below) | $48.91 | ☐ |
| 7 | LANTUS SOLOSTAR 100 UNIT/ML | insulin, per ML | 15 mL | $92.46 | Part D gross cost $91.68 | 0.99× (about the same) | $102.96 | ☐ |
| 8 | AMOXICILLIN 500 MG CAPSULE | no Medicare figure | 30 | $2.38 | none | Not compared | $12.88 | ☐ |
| 9 | BENICAR 20 MG TABLET | carried-forward NADAC, name-wide | 30 | $369.49 | Part D gross cost $338.92 | Not compared | $379.99 | ☐ |
| 10 | ALLERGY (LORATADINE) 10 MG TAB | over the counter | 30 | $1.64 | none | Not compared | $12.14 | ☐ |

The fee table, which every row's last figure uses, is checked [after the ten](#the-fee-table-the-median-medicaid-dispensing-fee).

Checked by: ________________ Date: ____________

## 1. ARIPIPRAZOLE 10 MG TABLET (the showcase)

**The card:** 31 NDCs, quantity 30. Average invoice price (NADAC) **$3.56**, `filed` (30 ×
$0.11861 per tablet; CMS NADAC, eff. 2026-10-21, NADAC file of 2026-11-04). Medicare Part D gross
cost, 2024 **$46.50**, `filed` (30 × $1.54994 per tablet; Part D 2024-01-01 to 2024-12-31). How
the two compare: **13.1×**, `estimated`: "Medicare Part D's 2024 average gross cost per tablet is
13.1 times the average invoice price in the NADAC file of 2026-11-04." NADAC + median Medicaid
fee **$14.06**, `estimated` ($3.56 + $10.50). Class: Atypical Antipsychotic.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NDC count | NADAC, `ARIPIPRAZOLE 10 MG TABLET`, As of Date 11/04/2026 | 31 lines | ☐ | |
| NADAC per unit | same lines, NADAC Per Unit | `0.11861` on every line, Pricing Unit `EA` | ☐ | |
| dates and codes | same lines | Effective Date `10/21/2026`, Explanation Code `1`, OTC `N`, Classification `G` | ☐ | |
| the year's range | every week of the file, NDC `00904736806` | lowest `0.09796` (week 06/17/2026), highest `0.11861` (10/21/2026): 1.21 times, under 3 | ☐ | |
| Part D average | Part D, Brnd_Name `Aripiprazole`, Gnrc_Name `Aripiprazole`, Mftr_Name `Overall` (row 872) | Avg_Spnd_Per_Dsg_Unt_Wghtd_2024 `1.5499353611`; Tot_Clms_2024 `3844727`; Outlier_Flag_2024 `0`; Tot_Mftr `24` | ☐ | |
| ODT and injectables are separate | Part D, Gnrc_Name `Aripiprazole` | their own rows: `Aripiprazole ODT` (15.551425783), `Abilify`, `Abilify Maintena`, `Abilify Asimtufii`, `Abilify Mycite`; `Aristada` is `Aripiprazole Lauroxil` | ☐ | |
| the claims-median maker | Part D, the 24 manufacturer rows under that name, sorted by average | claims first reach half of 3,844,727 at `Amneal Pharmace`, average `1.5266391248`; 1.5499353611 ÷ 1.5266391248 = 1.015, under 1.5 | ☐ | |
| class | FDA `package.txt` `0904-7368-06` → `product.txt` PHARM_CLASSES | `Atypical Antipsychotic [EPC]` | ☐ | |
| arithmetic | | 30 × 0.11861 = 3.5583 → $3.56; 30 × 1.5499353611 = 46.498… → $46.50; 1.5499353611 ÷ 0.11861 = 13.0675 → 13.1×; $3.56 + $10.50 = $14.06 | ☐ | |

The name-wide tests pass: the six aripiprazole tablet products that share Part D's
`Aripiprazole` name (2, 5, 10, 15, 20 and 30 mg) have median NADACs from $0.11651 to $0.18278
per tablet, 1.57 times apart (under 3), and the one average is above every one of them, so none
reads the other way. Which NADAC products share a Part D name is OpenBill's join, not a column of
either file, so this part checks the rule's arithmetic, not a source. Two of the 31 NDCs,
`50268-0089-11` and `60687-0179-11`, are not in FDA's `package.txt`. They have no FDA identity,
so no class of their own; the product's class comes from its other NDCs.

## 2. METFORMIN HCL 500 MG TABLET (a name-wide Part D average)

**The card:** 57 NDCs, quantity 30. Average invoice price **$0.44** (30 × $0.01483 per tablet,
eff. 2026-10-21). Medicare Part D gross cost, 2024 **$1.69** (30 × $0.05643 per tablet). How
the two compare: **Not compared**, under the headline "One Part D average covers every strength
and form of Metformin HCl": "Set against that one average, some products under this name come
out above their average invoice price and some below. So we show both figures, but no multiple."
The multiple (3.8×) is in Sources and method only. NADAC + median Medicaid fee **$10.94**.
Class: Biguanide.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NDC count | NADAC, `METFORMIN HCL 500 MG TABLET`, 11/04/2026 | 57 lines | ☐ | |
| NADAC per unit | same lines | `0.01483`, `EA`, Effective Date `10/21/2026`, code `1` | ☐ | |
| the other products | NADAC, 11/04/2026: `METFORMIN HCL 625 MG TABLET` and `METFORMIN HCL 750 MG TABLET` | NADAC Per Unit around `12.5266` and `14.605`: hundreds of times the 500 mg tablet's | ☐ | |
| Part D average | Part D, `Metformin HCl` / `Metformin HCl` / `Overall` (row 8264) | `0.056431518`; claims `23961097`; outlier `0` | ☐ | |
| class | FDA `0378-7185-05` | PHARM_CLASSES `Biguanide [EPC], Biguanides [CS]` | ☐ | |
| arithmetic | | 30 × 0.01483 = 0.4449 → $0.44; 30 × 0.056431518 = 1.6929… → $1.69; 0.056431518 ÷ 0.01483 = 3.805 (1.05 or more); 0.056431518 ÷ 14.605 = 0.0039 (under 0.95), so the products read in opposite directions; $0.44 + $10.50 = $10.94 | ☐ | |

## 3. ATORVASTATIN 20 MG TABLET

**The card:** 69 NDCs, quantity 30. Average invoice price **$0.86** (30 × $0.02858 per tablet).
Medicare Part D gross cost, 2024 **$4.36** (30 × $0.14518 per tablet). How the two compare:
**5.1×**, `estimated`. NADAC + median Medicaid fee **$11.36**. Class: HMG-CoA Reductase
Inhibitor.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NDC count | NADAC, `ATORVASTATIN 20 MG TABLET`, 11/04/2026 | 69 lines | ☐ | |
| NADAC per unit | same lines | `0.02858`, `EA` on every line; Effective Date `10/21/2026`, code `1` | ☐ | |
| Part D average | Part D, `Atorvastatin Calcium` / `Atorvastatin Calcium` / `Overall` (row 1011) | `0.1451833479`; claims `73349032`; outlier `0` | ☐ | |
| class | FDA `0093-5059-10` | `HMG-CoA Reductase Inhibitor [EPC], Hydroxymethylglutaryl-CoA Reductase Inhibitors [MoA]` | ☐ | |
| arithmetic | | 30 × 0.02858 = 0.8574 → $0.86; 30 × 0.1451833479 = 4.3555… → $4.36; ratio 5.0799 → 5.1×; $0.86 + $10.50 = $11.36 | ☐ | |

## 4. LISINOPRIL 10 MG TABLET (a name-wide Part D average)

**The card:** 34 NDCs, quantity 30. Average invoice price **$0.54** (30 × $0.01797 per tablet).
Medicare Part D gross cost, 2024 **$2.67** (30 × $0.08892 per tablet). How the two compare:
**Not compared**, under the headline "One Part D average covers every strength and form of
Lisinopril": "The products under this name have average invoice prices from $0.01394 to $0.05068
per tablet." NADAC + median Medicaid fee **$11.04**. Class: Angiotensin Converting Enzyme
Inhibitor.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NDC count | NADAC, `LISINOPRIL 10 MG TABLET`, 11/04/2026 | 34 lines | ☐ | |
| NADAC per unit | same lines | `0.01797`, `EA`, `10/21/2026`, code `1` | ☐ | |
| the other strengths | NADAC, 11/04/2026: `LISINOPRIL 2.5 MG TABLET` and `LISINOPRIL 30 MG TABLET` | middle values `0.01394` and `0.05068`: 3.64 times apart, 3 or more | ☐ | |
| Part D average | Part D, `Lisinopril` / `Lisinopril` / `Overall` (row 7684) | `0.0889240964`; claims `36247459`; outlier `0` | ☐ | |
| class | FDA `0591-0407-01` | `Angiotensin Converting Enzyme Inhibitor [EPC], Angiotensin-converting Enzyme Inhibitors [MoA]` | ☐ | |
| arithmetic | | 30 × 0.01797 = 0.5391 → $0.54; 30 × 0.0889240964 = 2.6677… → $2.67; ratio 4.948 (Sources and method only); 0.05068 ÷ 0.01394 = 3.636; $0.54 + $10.50 = $11.04 | ☐ | |

## 5. ELIQUIS 5 MG TABLET (a Medicare negotiated price)

**The card:** 3 NDCs, quantity 30. Average invoice price **$165.64** (30 × $5.52144 per tablet).
Medicare negotiated price, 2026 **$124.35**, `filed` (30 × $4.145072 per tablet), with "A Part D
plan's price cannot be more than this, plus any dispensing fee." and "From 2027-01-01: $4.257193
per tablet, $127.72 for 30 tablets." How the two compare: **Not compared**: "We show no multiple
against a negotiated price. The average invoice price is above the negotiated price. That does
not show a loss." Part D's 2024 gross cost ($289.11) is in Sources and method. NADAC + median
Medicaid fee **$176.14**. Class: Factor Xa Inhibitor.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NDCs | NADAC, `ELIQUIS 5 MG TABLET`, 11/04/2026 | 3 lines: `00003089421`, `00003089431`, `00003089470` | ☐ | |
| NADAC per unit | same lines | `5.52144`, `EA`, `10/21/2026`, code `1`, Classification `B` | ☐ | |
| the year's range | every week, NDC `00003089421` | lowest `5.52106` (week 08/19/2026), highest `9.69551` (01/07/2026): 1.76 times, under 3 | ☐ | |
| negotiated price | negotiated price file, NDC-9 `00003-0894` | Selected Drug Name `ELIQUIS; ELIQUIS SPRINKLE`, IPAY `2026`; NDC-11s `-21`, `-31`, `-41`, `-70`, each with two rows: from `01/01/2026` to `12/31/2026`, `$4.145072` per unit and `$231.00` per 30 DES; from `01/01/2027` with no end date, `$4.257193` and `$237.25` | ☐ | |
| Part D average | Part D, `Eliquis` / `Apixaban` / `Overall` (row 4421) | `9.6370356894`; claims `24061332`; Tot_Mftr `1`; outlier `0` | ☐ | |
| identity | FDA `0003-0894-21` | `ELIQUIS`, `apixaban`, "60 TABLET, FILM COATED in 1 BOTTLE, PLASTIC (0003-0894-21)"; PHARM_CLASSES `Factor Xa Inhibitor [EPC], Factor Xa Inhibitors [MoA]` | ☐ | |
| arithmetic | | 30 × 5.52144 = 165.6432 → $165.64; 30 × 4.145072 = 124.35216 → $124.35; 30 × 4.257193 = 127.71579 → $127.72; 30 × 9.6370356894 = 289.111… → $289.11; $165.64 + $10.50 = $176.14. For one bottle of 60: $331.29 and $248.70 | ☐ | |

The negotiated price leads because every NDC on the card has one in force on the NADAC file's
date. The card shows no multiple against it: the price is a ceiling on what a Part D plan pays,
and the maker may give the pharmacy the difference as a refund after the fill, which the invoice
and so NADAC never show. The 30-day figure ($231.00) is only quoted in Sources and method: it is
a price for a 30-day equivalent supply, not for a package, so the card's figure uses the unit
price.

## 6. GRANISETRON HCL 1 MG TABLET (a Part B reference)

**The card:** 7 NDCs, quantity 30. Average invoice price **$38.41** (30 × $1.28049 per tablet).
Medicare Part B payment limit **$23.22** (30 × $0.774 per tablet, Oct 1 to Dec 31, 2026),
`derived`, for 2 of the 7 NDCs; the other 5 say why they have no Medicare figure. How the two
compare: **0.60×**, `estimated`: "Medicare Part B's payment limit per tablet for Oct 1 to Dec 31,
2026 is 40% below the average invoice price in the NADAC file of 2026-11-04." with "The limit is
built from makers' sales prices after many discounts, plus 6%. The average invoice price leaves
out off-invoice discounts." NADAC + median Medicaid fee **$48.91**. Class: Serotonin-3 Receptor
Antagonist.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NDC count | NADAC, `GRANISETRON HCL 1 MG TABLET`, 11/04/2026 | 7 lines, all `1.28049`, `EA`, `10/21/2026` | ☐ | |
| payment limit | Part B payment limit file, HCPCS Code `Q0166` | Short Description "Granisetron hcl 1 mg oral"; dosage `1 MG`; Payment Limit `0.774`; Co-insurance `20.000`; Notes "Added October 2026" | ☐ | |
| crosswalk lines | crosswalk, `_2026_CODE` = `Q0166` | exactly 2 lines, both "Breckenridge Pharmaceutical, Inc.": `51991-0735-20` (PKG SIZE 20, PKG QTY 1, BILLUNITSPKG 20) and `51991-0735-32` (2, 1, 2) | ☐ | |
| per NADAC unit | | 0.774 × 20 ÷ (20 × 1) = $0.774 per EA (and the same for -32) | ☐ | |
| Part D | Part D, `Granisetron HCl*` / `Granisetron HCl` / `Overall` (row 5947) | `3.5997225927`; claims `8229`; Outlier_Flag_2024 `1`, so OpenBill does not use it | ☐ | |
| class | FDA `51991-735-20` | `Serotonin 3 Receptor Antagonists [MoA], Serotonin-3 Receptor Antagonist [EPC]` | ☐ | |
| arithmetic | | 30 × 1.28049 = 38.4147 → $38.41; 30 × 0.774 = $23.22; 0.774 ÷ 1.28049 = 0.6045 → 0.60×, 40% below; $38.41 + $10.50 = $48.91 | ☐ | |

The card says next to the figure that Part B pays for this oral drug at a pharmacy only in
specific circumstances CMS sets for the code. Every Part B comparison is `estimated`, even with
one labeler on the code, because the limit is built from sales prices after discounts NADAC
leaves out ([decision 62](DECISIONS.md#62-one-name-per-medicare-figure-and-every-part-b-comparison-estimated-fx-06)).
Part D also has `Granisetron HCl` / `Granisetron HCl/PF` (row 5944), which the tablets do not join.

## 7. LANTUS SOLOSTAR 100 UNIT/ML (an insulin, priced per ML)

**The card:** 1 NDC, `00088-2219-05`. The quantity starts at 15 mL, one carton, from FDA's package
description. Average invoice price **$92.46** (15 × $6.16433 per mL). Medicare Part D gross cost,
2024 **$91.68** (15 × $6.11195 per mL). How the two compare: **0.99×**, `estimated`: "Medicare
Part D's 2024 average gross cost per mL is about the same as the average invoice price in the
NADAC file of 2026-11-04." NADAC + median Medicaid fee **$102.96**. Class: Insulin Analog.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NADAC | NADAC, `LANTUS SOLOSTAR 100 UNIT/ML`, 11/04/2026 | 1 line: `00088221905`, `6.16433`, `ML`, `10/21/2026`, Explanation Code `1, 5`, Classification `B` | ☐ | |
| package | FDA `0088-2219-05` | "5 SYRINGE in 1 CARTON (0088-2219-05) / 3 mL in 1 SYRINGE (0088-2219-01)" = 15 mL | ☐ | |
| Part D average | Part D, `Lantus Solostar` / `Insulin Glargine,Hum.Rec.Anlog` / `Overall` (row 7268) | `6.1119548718`; claims `5570732`; outlier `0` | ☐ | |
| class | FDA `0088-2219-05` | `Insulin Analog [EPC], Insulin [CS]` | ☐ | |
| arithmetic | | 15 × 6.16433 = 92.46495 → $92.46 (the third decimal is 4, so it rounds down); 15 × 6.1119548718 = 91.679… → $91.68; ratio 0.9915 → "about the same"; $92.46 + $10.50 = $102.96 | ☐ | |

CMS does not say which dosage unit it uses per drug. OpenBill assumes it is NADAC's unit,
here ML ([limitations](../methodology.html#limit-dosage-unit)). The near 1× result supports
that assumption for this product, but it does not prove it.

## 8. AMOXICILLIN 500 MG CAPSULE (no Medicare figure)

**The card:** 19 NDCs, quantity 30. Average invoice price **$2.38** (30 × $0.07925 per capsule).
Medicare: "We don't know yet", with one reason: "Products under Part D's name Amoxicillin are
priced in different units (EA, ML), and capsule is not the clear majority, so we do not use it."
How the two compare: **Not compared**. NADAC + median Medicaid fee **$12.88**. Class:
Penicillin-class Antibacterial.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NDC count | NADAC, `AMOXICILLIN 500 MG CAPSULE`, 11/04/2026 | 19 lines, all `0.07925`, `EA`; Effective Date `10/21/2026` | ☐ | |
| Part D | Part D, `Amoxicillin` / `Amoxicillin` / `Overall` (row 700) | the row **exists**: `0.1532464245`, claims `9463530`. OpenBill does not use it (below) | ☐ | |
| Part B | crosswalk, filter NDC to each of the 19 | no lines | ☐ | |
| class | FDA `0093-3109-05` | `Penicillin-class Antibacterial [EPC], Penicillins [CS]` | ☐ | |
| arithmetic | | 30 × 0.07925 = 2.3775 → $2.38; $2.38 + $10.50 = $12.88 | ☐ | |

Why there is no Part D figure: CMS's `Amoxicillin` row averages capsules, tablets and
suspensions together. Of the NADAC NDCs that join that name, 48 are priced per EA and 51 per ML,
so nobody can say that CMS's average per "dosage unit" is per capsule (`mixed_units`). The count
of NDCs is OpenBill's join, not a column of either file.

## 9. BENICAR 20 MG TABLET (a carried-forward NADAC and a name-wide average)

**The card:** 1 NDC, `00713-0941-30`, marked carried forward. Average invoice price **$369.49**
(30 × $12.31644 per tablet, eff. 2026-07-01). Medicare Part D gross cost, 2024 **$338.92** (30 ×
$11.29735 per tablet). How the two compare: **Not compared**, under the headline "One Part D
average covers every strength and form of Benicar": "Set against that one average, some products
under this name come out above their average invoice price and some below." NADAC + median
Medicaid fee **$379.99**. Class: Angiotensin 2 Receptor Blocker.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NADAC | NADAC, `BENICAR 20 MG TABLET`, 11/04/2026 | 1 line: `00713094130`, `12.31644`, `EA`, Effective Date `07/01/2026`, Explanation Code `2`, Classification `B`, Corresponding Generic Drug NADAC Per Unit `0.08005` (eff. `10/21/2026`) | ☐ | |
| carried forward | the earlier weeks | the same price and effective date in every week from 07/08/2026; the Explanation Code was `3`, then `2`, then `4` (08/19/2026 to 10/14/2026), and is `2` again from 10/21/2026 | ☐ | |
| the other strengths | NADAC, 11/04/2026: `BENICAR 5 MG TABLET` and `BENICAR 40 MG TABLET` | `10.1271` and `17.24162` | ☐ | |
| Part D average | Part D, `Benicar` / `Olmesartan Medoxomil` / `Overall` (row 1342) | `11.297346279`; claims `19325`; outlier `0` | ☐ | |
| class | FDA `0713-0941-30` | `Angiotensin 2 Receptor Antagonists [MoA], Angiotensin 2 Receptor Blocker [EPC]` | ☐ | |
| arithmetic | | 30 × 12.31644 = 369.4932 → $369.49; 30 × 11.297346279 = 338.920… → $338.92; 11.297346279 ÷ 10.1271 = 1.116 (1.05 or more) and ÷ 17.24162 = 0.655 (under 0.95), so the strengths read in opposite directions; $369.49 + $10.50 = $379.99 | ☐ | |

## 10. ALLERGY (LORATADINE) 10 MG TAB (over the counter)

**The card:** 9 NDCs, quantity 30. Average invoice price **$1.64** (30 × $0.0548 per tablet).
Medicare: "We don't know yet", with one reason: "Sold without a prescription. Part D's file
leaves those drugs out." How the two compare: **Not compared**. NADAC + median Medicaid fee
**$12.14**. No class: FDA gives none.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NDC count | NADAC, `ALLERGY (LORATADINE) 10 MG TAB`, 11/04/2026 | 9 lines, all `0.05480`, `EA`, `10/21/2026`, OTC `Y` | ☐ | |
| Part D | Part D, any name containing "loratadine" | only `Desloratadine` rows (`Clarinex`, `Clarinex-D 12 Hour`, `Desloratadine`); no loratadine | ☐ | |
| class | FDA `51660-526-01` | PHARM_CLASSES is blank | ☐ | |
| arithmetic | | 30 × 0.0548 = 1.644 → $1.64; $1.64 + $10.50 = $12.14 | ☐ | |

## The fee table: the median Medicaid dispensing fee

**Every card:** "NADAC + median Medicaid fee" adds **$10.50** once per fill, `estimated`: the
median of 50 state Medicaid professional dispensing fees (49 states and DC, each on its lowest
standard tier), from CMS's table for the quarter ending September 2026
([decision 61](DECISIONS.md#61-nadac-plus-the-median-state-medicaid-dispensing-fee-in-place-of-decision-39s-estimate)).
It is the fee a state plan pays a pharmacy for a Medicaid fee-for-service fill, not anyone's cash
price. The expected values are OpenBill's transcription,
`tools/sources/medicaid_dispensing_fees.csv`; check that the PDF says the same.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| the file | the PDF's first page | "Quarter Ending September 2026", 32 pages | ☐ | |
| the middle | Kansas (page 8), South Carolina (page 23), South Dakota (page 23) | each: professional dispensing fee $10.50, one tier | ☐ | |
| the ends | Ohio (page 21), Montana (page 16) | Ohio's lowest tier $8.30 (100,000 or more prescriptions a year) is the lowest fee used; Montana's lowest tier $12.83 the highest | ☐ | |
| left out | Texas (page 26) | a formula with a fixed and a variable component, no dollar fee | ☐ | |
| left out | Guam (page 5), Puerto Rico (page 22) | territories ($4.40 and $8.96), not among the 50 states and DC | ☐ | |
| the count | all 53 entries | 50 used: 24 below $10.50, 3 at it, 23 above | ☐ | |
| arithmetic | | the median of 50 is the mean of the 25th and 26th lowest; with 24 below and 3 at $10.50, both are $10.50 | ☐ | |

A tiered state (14 of them) counts its lowest standard tier. On the highest tiers the median is
$10.755, which the card's panel gives as "$10.76 (exactly $10.755)".

## What did not agree

No number disagreed. Three things are worth a look:

1. **Resolved in stage 2: the reason for a missing Medicare figure.** The 2026-10-14 check found
   that every card with no Part D figure gave one generic paragraph, because the rows did not
   carry the builder's reason. Each row now carries its code (`part_d_unmatched`,
   `part_b_unmatched`), and the card gives that row's own line
   ([decision 68](DECISIONS.md#68-part-d-join-changes-and-a-reason-on-every-row-without-a-medicare-figure-fx-11)):
   amoxicillin's names the mixed units, loratadine's says it is sold without a prescription, and
   granisetron's five NDCs without a figure say Part D flags the average as an outlier. The
   granisetron tablets used to be refused as an ambiguous name; after the join changes of
   2026-11 they join `Granisetron HCl*` (flag `1`), so no Part D figure is used either way.
2. **Benicar's explanation code changed from `4` to `2`** in the 10/21/2026 file, with the same
   price and effective date (it was `2` for four weeks in July and August too). CMS's methodology
   says code 2 is not currently used. The card shows the code as filed, and since decision 76
   only code 4 counts as carried forward, so a code-2 week is not called carried over.
3. **Not every NDC has an FDA identity.** For example, 2 of the 31 aripiprazole NDCs and 11 of the 69
   atorvastatin NDCs are not in `package.txt`. Their figures are unaffected; they just have no
   class or FDA names of their own.

## Notes

&nbsp;

&nbsp;

&nbsp;
