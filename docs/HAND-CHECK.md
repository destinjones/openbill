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

Built from: NADAC file of 2026-12-02, FDA NDC Directory of 2026-12-02, Medicare Part D data
year 2024, Medicare Part B October 2026 quarter, Medicare's negotiated price file of 2026-11-25,
CMS's state Medicaid reimbursement table for the quarter ending September 2026 (posted
2026-10-22), and State Drug Utilization Data's national rows for 2025 Q3 to 2026 Q2 with the
rebate program's unit types (both read 2026-12-09). If a file you download has a different sha256 from the one below, the publisher has
replaced it. Your numbers can then differ: that is a data refresh, not a mistake.

## The files

| file | download it from | sha256 (first 12) | how to open it |
|---|---|---|---|
| `nadac-national-average-drug-acquisition-cost-12-02-2026.csv` (126 MB) | <https://download.medicaid.gov/data/nadac-national-average-drug-acquisition-cost-12-02-2026.csv>, listed on the [NADAC 2026 dataset page](https://data.medicaid.gov/dataset/fbb83258-11c7-47f5-8b18-5f8e79f7e704) | `2e9367b84b21` | **Not in Excel** (see below) |
| `DSD_PTD_RY26_P04_V10_DY24_BGM.csv` (5.3 MB) | <https://data.cms.gov/sites/default/files/2026-06/98218f98-166c-4723-8438-c344a4ef96a6/DSD_PTD_RY26_P04_V10_DY24_BGM.csv>, listed on [Medicare Part D Spending by Drug](https://data.cms.gov/summary-statistics-on-use-and-payments/medicare-medicaid-spending-by-drug/medicare-part-d-spending-by-drug) | `5dcc9d7bd7d7` | any spreadsheet; 14,536 rows |
| `october-2026-medicare-part-b-payment-limit-files-final.zip` | <https://www.cms.gov/files/zip/october-2026-medicare-part-b-payment-limit-files-final.zip>, listed on [ASP pricing files](https://www.cms.gov/medicare/payment/part-b-drugs/asp-pricing-files) | `a9b7afa80aae` | open the member `section 508 version of October 2026 Medicare Part B Payment Limit File 091626.csv`; the column headings are on row 9 |
| `october-2026-ndc-hcpcs-crosswalk-final.zip` | <https://www.cms.gov/files/zip/october-2026-ndc-hcpcs-crosswalk-final.zip>, same page | `e6bbf7c61e6d` | open the member `section 508 version of October 2026 ASP NDC-HCPCS Crosswalk 091126.csv`; the column headings are on row 9 |
| `ndctext.zip` | <https://www.accessdata.fda.gov/cder/ndctext.zip>, listed on the [FDA NDC Directory page](https://www.fda.gov/drugs/drug-approvals-and-databases/national-drug-code-directory) | `b5084b5b4fda` | `package.txt` and `product.txt`, tab-separated; FDA replaces the file daily, so expect small differences |
| `cms_negotiation_program_selected_drug_list_and_maximum_fair_price_data_file_20261125.zip` (60 KB; `tools/cache/` calls it `selected-drug-list-mfp-data-file-20261125.zip`) | <https://www.cms.gov/files/zip/selected-drug-list-mfp-data-file.zip>, listed on [Selected Drugs and Negotiated Prices](https://www.cms.gov/initiatives/medicare-prescription-drug-affordability/overview/medicare-drug-price-negotiation-program/selected-drugs-negotiated-prices). The address does not change from file to file, so it gives you CMS's newest one: check the sha256 | `70b90c5daa3e` | open the member `CMS_Negotiation_Program_Selected_Drug_List_and_Maximum_Fair_Price_Data_File_20261125.csv` (736 rows); keep the NDC columns as text |
| `sdud-national-2025q3-2026q2.csv` (27.7 MB) | assembled by `tools/fetch_sdud.py` from the datastores of [State Drug Utilization Data 2025](https://data.medicaid.gov/dataset/158a1baa-5506-400a-8ec3-97756f0b0536) and [2026](https://data.medicaid.gov/dataset/2957a7f9-9a15-453e-9afd-3bbdcbac8fd3), State `XX` only; or ask either datastore for one NDC ([below](#stage-4-medicaids-average-fill)) | `6b5fcc1536d5` | any spreadsheet; 319,800 rows; keep the NDC column as text |
| `mdrp-unit-types-2025q1-2026q3.csv` (7.5 MB) | assembled by `tools/fetch_sdud.py` from [Drug Products in the Medicaid Drug Rebate Program](https://data.medicaid.gov/dataset/0ad65fe5-3ad3-5d79-a3f9-7893ded7963a) (NDC, Year, Quarter, Unit Type) | `e96f69c9cf3c` | any spreadsheet; 331,263 rows; keep the NDC column as text |
| `medicaid-prescription-reimbursement-quarter-ending-sep-2026.pdf` (536 KB) | <https://www.medicaid.gov/medicaid-prescription-reimbursement-quarter-ending-sep-2026.pdf>, listed on [State Prescription Drug Resources](https://www.medicaid.gov/medicaid/prescription-drugs/state-prescription-drug-resources) | `37228fa0e1ae` | any PDF reader; 32 pages, one block of rows per state |

To check a file's sha256: `Get-FileHash <file>` in PowerShell, `shasum -a 256 <file>` on macOS,
`sha256sum <file>` on Linux. If you ran `python tools/fetch_all.py`, the same files are in
`tools/cache/` and `tools/cache/manifest.json` lists their sha256.

### The NADAC file does not fit in Excel

The 2026 NADAC CSV stacks all 48 weekly files of the year: 1,449,135 data rows, oldest week
first. Excel stops at 1,048,576 rows, and the week OpenBill uses (As of Date `12/02/2026`) is on
lines 1,418,980 to 1,449,136, so Excel drops all of it without any warning. A spreadsheet
would also strip the leading zeros from NDCs such as `00904736806`. Search the file as text instead.
Every line ends with its As of Date, and a description that has no comma is not quoted, so
these commands print the product's lines for that week:

```powershell
# PowerShell (Windows). Takes a minute or two.
$f = 'nadac-national-average-drug-acquisition-cost-12-02-2026.csv'
$name = 'ARIPIPRAZOLE 10 MG TABLET'
foreach ($l in [IO.File]::ReadLines((Resolve-Path $f))) { if ($l.StartsWith("$name,") -and $l.EndsWith(',12/02/2026')) { $l } }
```

```bash
# macOS or Linux
grep -F 'ARIPIPRAZOLE 10 MG TABLET,' nadac-national-average-drug-acquisition-cost-12-02-2026.csv | grep '^ARIPIPRAZOLE 10 MG TABLET,' | grep ',12/02/2026$'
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
  its effective date through its end date; a blank end date is open. This file writes dates
  without leading zeros (`1/1/2028`). Its Xeljanz and Xolair rows have no dates and no prices:
  CMS set none, and OpenBill shows none.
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
  `$1.54994`, and NADAC's `6.16310` as `$6.1631`. A negotiated price keeps all six of its
  decimals in the arithmetic line (`$4.145072`), less any zeros at the end (`4.400440` shows as
  `$4.40044`). The pack totals use the full figure.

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
| 1 | ARIPIPRAZOLE 10 MG TABLET | showcase | 30 | $3.71 | Part D gross cost $46.50 | 12.5× | $14.21 | ☐ |
| 2 | METFORMIN HCL 500 MG TABLET | common generic, name-wide | 30 | $0.44 | Part D gross cost $1.69 | Not compared | $10.94 | ☐ |
| 3 | ATORVASTATIN 20 MG TABLET | common generic | 30 | $0.85 | Part D gross cost $4.36 | 5.1× | $11.35 | ☐ |
| 4 | LISINOPRIL 10 MG TABLET | common generic, name-wide | 30 | $0.54 | Part D gross cost $2.67 | Not compared | $11.04 | ☐ |
| 5 | ELIQUIS 5 MG TABLET | brand, negotiated price, future prices | 30 | $165.63 | negotiated price $124.35 | Not compared | $176.13 | ☐ |
| 6 | GRANISETRON HCL 1 MG TABLET | Part B reference | 30 | $36.10 | Part B payment limit $23.22 | 0.64× (36% below) | $46.60 | ☐ |
| 7 | LANTUS SOLOSTAR 100 UNIT/ML | insulin, per ML | 15 mL | $92.45 | Part D gross cost $91.68 | 0.99× (about the same) | $102.95 | ☐ |
| 8 | AMOXICILLIN 500 MG CAPSULE | no Medicare figure | 30 | $2.33 | none | Not compared | $12.83 | ☐ |
| 9 | BENICAR 20 MG TABLET | NADAC back from carried forward, name-wide | 30 | $370.90 | Part D gross cost $338.92 | Not compared | $381.40 | ☐ |
| 10 | ALLERGY (LORATADINE) 10 MG TAB | over the counter | 30 | $1.64 | none | Not compared | $12.14 | ☐ |

The fee table, which every row's last figure uses, is checked [after the ten](#the-fee-table-the-median-medicaid-dispensing-fee).

Checked by: ________________ Date: ____________

## 1. ARIPIPRAZOLE 10 MG TABLET (the showcase)

**The card:** 31 NDCs, quantity 30. Average invoice price (NADAC) **$3.71**, `filed` (30 ×
$0.12366 per tablet; CMS NADAC, eff. 2026-11-18, NADAC file of 2026-12-02). Medicare Part D gross
cost, 2024 **$46.50**, `filed` (30 × $1.54994 per tablet; Part D 2024-01-01 to 2024-12-31). How
the two compare: **12.5×**, `estimated`: "Medicare Part D's 2024 average gross cost per tablet is
12.5 times the average invoice price in the NADAC file of 2026-12-02." NADAC + median Medicaid
fee **$14.21**, `estimated` ($3.71 + $10.50). Class: Atypical Antipsychotic.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NDC count | NADAC, `ARIPIPRAZOLE 10 MG TABLET`, As of Date 12/02/2026 | 31 lines | ☐ | |
| NADAC per unit | same lines, NADAC Per Unit | `0.12366` on every line, Pricing Unit `EA` | ☐ | |
| dates and codes | same lines | Effective Date `11/18/2026`, Explanation Code `1`, OTC `N`, Classification `G` | ☐ | |
| the year's range | every week of the file, NDC `00904736806` | lowest `0.09796` (week 06/17/2026), highest `0.12366` (11/18/2026): 1.26 times, under 3 | ☐ | |
| Part D average | Part D, Brnd_Name `Aripiprazole`, Gnrc_Name `Aripiprazole`, Mftr_Name `Overall` (row 872) | Avg_Spnd_Per_Dsg_Unt_Wghtd_2024 `1.5499353611`; Tot_Clms_2024 `3844727`; Outlier_Flag_2024 `0`; Tot_Mftr `24` | ☐ | |
| ODT and injectables are separate | Part D, Gnrc_Name `Aripiprazole` | their own rows: `Aripiprazole ODT` (15.551425783), `Abilify`, `Abilify Maintena`, `Abilify Asimtufii`, `Abilify Mycite`; `Aristada` is `Aripiprazole Lauroxil` | ☐ | |
| the claims-median maker | Part D, the 24 manufacturer rows under that name, sorted by average | claims first reach half of 3,844,727 at `Amneal Pharmace`, average `1.5266391248`; 1.5499353611 ÷ 1.5266391248 = 1.015, under 1.5 | ☐ | |
| class | FDA `package.txt` `0904-7368-06` → `product.txt` PHARM_CLASSES | `Atypical Antipsychotic [EPC]` | ☐ | |
| arithmetic | | 30 × 0.12366 = 3.7098 → $3.71; 30 × 1.5499353611 = 46.498… → $46.50; 1.5499353611 ÷ 0.12366 = 12.5338 → 12.5×; $3.71 + $10.50 = $14.21 | ☐ | |

The name-wide tests pass: the six aripiprazole tablet products that share Part D's
`Aripiprazole` name (2, 5, 10, 15, 20 and 30 mg) have median NADACs from $0.12248 to $0.18457
per tablet, 1.51 times apart (under 3), and the one average is above every one of them, so none
reads the other way. Which NADAC products share a Part D name is OpenBill's join, not a column of
either file, so this part checks the rule's arithmetic, not a source. Two of the 31 NDCs,
`50268-0089-11` and `60687-0179-11`, are not in FDA's `package.txt`. They have no FDA identity,
so no class of their own; the product's class comes from its other NDCs.

## 2. METFORMIN HCL 500 MG TABLET (a name-wide Part D average)

**The card:** 57 NDCs, quantity 30. Average invoice price **$0.44** (30 × $0.01482 per tablet,
eff. 2026-11-18). Medicare Part D gross cost, 2024 **$1.69** (30 × $0.05643 per tablet). How
the two compare: **Not compared**, under the headline "One Part D average covers every strength
and form of Metformin HCl": "Set against that one average, some products under this name come
out above their average invoice price and some below. So we show both figures, but no multiple."
The multiple (3.8×) is in Sources and method only. NADAC + median Medicaid fee **$10.94**.
Class: Biguanide.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NDC count | NADAC, `METFORMIN HCL 500 MG TABLET`, 12/02/2026 | 57 lines | ☐ | |
| NADAC per unit | same lines | `0.01482`, `EA`, Effective Date `11/18/2026`, code `1` | ☐ | |
| the other products | NADAC, 12/02/2026: `METFORMIN HCL 625 MG TABLET` and `METFORMIN HCL 750 MG TABLET` | NADAC Per Unit around `12.5266` and `14.605`: hundreds of times the 500 mg tablet's | ☐ | |
| Part D average | Part D, `Metformin HCl` / `Metformin HCl` / `Overall` (row 8264) | `0.056431518`; claims `23961097`; outlier `0` | ☐ | |
| class | FDA `0378-7185-05` | PHARM_CLASSES `Biguanide [EPC], Biguanides [CS]` | ☐ | |
| arithmetic | | 30 × 0.01482 = 0.4446 → $0.44; 30 × 0.056431518 = 1.6929… → $1.69; 0.056431518 ÷ 0.01482 = 3.808 (1.05 or more); 0.056431518 ÷ 14.605 = 0.0039 (under 0.95), so the products read in opposite directions; $0.44 + $10.50 = $10.94 | ☐ | |

## 3. ATORVASTATIN 20 MG TABLET

**The card:** 65 NDCs, quantity 30. Average invoice price **$0.85** (30 × $0.02841 per tablet).
Medicare Part D gross cost, 2024 **$4.36** (30 × $0.14518 per tablet). How the two compare:
**5.1×**, `estimated`. NADAC + median Medicaid fee **$11.35**. Class: HMG-CoA Reductase
Inhibitor.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NDC count | NADAC, `ATORVASTATIN 20 MG TABLET`, 12/02/2026 | 65 lines | ☐ | |
| NADAC per unit | same lines | `0.02841`, `EA` on every line; Effective Date `11/18/2026`, code `1` | ☐ | |
| Part D average | Part D, `Atorvastatin Calcium` / `Atorvastatin Calcium` / `Overall` (row 1011) | `0.1451833479`; claims `73349032`; outlier `0` | ☐ | |
| class | FDA `0093-5059-10` | `HMG-CoA Reductase Inhibitor [EPC], Hydroxymethylglutaryl-CoA Reductase Inhibitors [MoA]` | ☐ | |
| arithmetic | | 30 × 0.02841 = 0.8523 → $0.85; 30 × 0.1451833479 = 4.3555… → $4.36; ratio 5.1103 → 5.1×; $0.85 + $10.50 = $11.35 | ☐ | |

## 4. LISINOPRIL 10 MG TABLET (a name-wide Part D average)

**The card:** 34 NDCs, quantity 30. Average invoice price **$0.54** (30 × $0.01806 per tablet).
Medicare Part D gross cost, 2024 **$2.67** (30 × $0.08892 per tablet). How the two compare:
**Not compared**, under the headline "One Part D average covers every strength and form of
Lisinopril": "The products under this name have average invoice prices from $0.0141 to $0.04894
per tablet." NADAC + median Medicaid fee **$11.04**. Class: Angiotensin Converting Enzyme
Inhibitor.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NDC count | NADAC, `LISINOPRIL 10 MG TABLET`, 12/02/2026 | 34 lines | ☐ | |
| NADAC per unit | same lines | `0.01806`, `EA`, `11/18/2026`, code `1` | ☐ | |
| the other strengths | NADAC, 12/02/2026: `LISINOPRIL 2.5 MG TABLET` (26 lines) and `LISINOPRIL 30 MG TABLET` (21) | middle values `0.01410` and `0.04894`: 3.47 times apart, 3 or more | ☐ | |
| Part D average | Part D, `Lisinopril` / `Lisinopril` / `Overall` (row 7684) | `0.0889240964`; claims `36247459`; outlier `0` | ☐ | |
| class | FDA `0591-0407-01` | `Angiotensin Converting Enzyme Inhibitor [EPC], Angiotensin-converting Enzyme Inhibitors [MoA]` | ☐ | |
| arithmetic | | 30 × 0.01806 = 0.5418 → $0.54; 30 × 0.0889240964 = 2.6677… → $2.67; ratio 4.924 (Sources and method only); 0.04894 ÷ 0.0141 = 3.471; $0.54 + $10.50 = $11.04 | ☐ | |

## 5. ELIQUIS 5 MG TABLET (a Medicare negotiated price)

**The card:** 3 NDCs, quantity 30. Average invoice price **$165.63** (30 × $5.52099 per tablet).
Medicare negotiated price, 2026 **$124.35**, `filed` (30 × $4.145072 per tablet), with "A Part D
plan's price cannot be more than this, plus any dispensing fee." and two future prices: "Medicare's
negotiated price from 2027-01-01: $4.257193 per tablet, $127.72 for 30 tablets." and "Medicare's
negotiated price from 2028-01-01: $4.40044 per tablet, $132.01 for 30 tablets." How the two
compare: **Not compared**: "We show no multiple against a negotiated price. The average invoice
price is above the negotiated price. That does not show a loss." Part D's 2024 gross cost
($289.11) is in Sources and method. NADAC + median Medicaid fee **$176.13**. Class: Factor Xa
Inhibitor.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NDCs | NADAC, `ELIQUIS 5 MG TABLET`, 12/02/2026 | 3 lines: `00003089421`, `00003089431`, `00003089470` | ☐ | |
| NADAC per unit | same lines | `5.52099`, `EA`, `11/18/2026`, code `1`, Classification `B` | ☐ | |
| the year's range | every week, NDC `00003089421` | lowest `5.52099` (week 11/18/2026), highest `9.69551` (01/07/2026): 1.76 times, under 3 | ☐ | |
| negotiated price | negotiated price file, NDC-9 `00003-0894` | Selected Drug Name `ELIQUIS; ELIQUIS SPRINKLE`, IPAY `2026`; NDC-11s `-21`, `-31`, `-41`, `-70`, each with three rows: from `1/1/2026` to `12/31/2026`, `$4.145072` per unit and `$231.00` per 30 DES; from `1/1/2027` to `12/31/2027`, `$4.257193` and `$237.25`; from `1/1/2028` with no end date, `$4.400440` and `$245.23` | ☐ | |
| Part D average | Part D, `Eliquis` / `Apixaban` / `Overall` (row 4421) | `9.6370356894`; claims `24061332`; Tot_Mftr `1`; outlier `0` | ☐ | |
| identity | FDA `0003-0894-21` | `ELIQUIS`, `apixaban`, "60 TABLET, FILM COATED in 1 BOTTLE, PLASTIC (0003-0894-21)"; PHARM_CLASSES `Factor Xa Inhibitor [EPC], Factor Xa Inhibitors [MoA]` | ☐ | |
| arithmetic | | 30 × 5.52099 = 165.6297 → $165.63; 30 × 4.145072 = 124.35216 → $124.35; 30 × 4.257193 = 127.71579 → $127.72; 30 × 4.40044 = 132.0132 → $132.01; 30 × 9.6370356894 = 289.111… → $289.11; $165.63 + $10.50 = $176.13. For one bottle of 60: $331.26 and $248.70 (from 2027-01-01 $255.43, from 2028-01-01 $264.03) | ☐ | |

The negotiated price leads because every NDC on the card has one in force on the NADAC file's
date. The 2027 and 2028 prices are shown only as future prices, each from its own start date,
never as today's ([decision 80](DECISIONS.md#80-negotiated-prices-for-2028-from-the-cms-file-of-2026-11-25)).
The card shows no multiple against it: the price is a ceiling on what a Part D plan pays,
and the maker may give the pharmacy the difference as a refund after the fill, which the invoice
and so NADAC never show. The 30-day figure ($231.00) is only quoted in Sources and method: it is
a price for a 30-day equivalent supply, not for a package, so the card's figure uses the unit
price.

## 6. GRANISETRON HCL 1 MG TABLET (a Part B reference)

**The card:** 7 NDCs, quantity 30. Average invoice price **$36.10** (30 × $1.20332 per tablet).
Medicare Part B payment limit **$23.22** (30 × $0.774 per tablet, Oct 1 to Dec 31, 2026),
`derived`, for 2 of the 7 NDCs; the other 5 say why they have no Medicare figure. How the two
compare: **0.64×**, `estimated`: "Medicare Part B's payment limit per tablet for Oct 1 to Dec 31,
2026 is 36% below the average invoice price in the NADAC file of 2026-12-02." with "The limit is
built from makers' sales prices after many discounts, plus 6%. The average invoice price leaves
out off-invoice discounts." NADAC + median Medicaid fee **$46.60**. Class: Serotonin-3 Receptor
Antagonist.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NDC count | NADAC, `GRANISETRON HCL 1 MG TABLET`, 12/02/2026 | 7 lines, all `1.20332`, `EA`, `11/18/2026` | ☐ | |
| payment limit | Part B payment limit file, HCPCS Code `Q0166` | Short Description "Granisetron hcl 1 mg oral"; dosage `1 MG`; Payment Limit `0.774`; Co-insurance `20.000`; Notes "Added October 2026" | ☐ | |
| crosswalk lines | crosswalk, `_2026_CODE` = `Q0166` | exactly 2 lines, both "Breckenridge Pharmaceutical, Inc.": `51991-0735-20` (PKG SIZE 20, PKG QTY 1, BILLUNITSPKG 20) and `51991-0735-32` (2, 1, 2) | ☐ | |
| per NADAC unit | | 0.774 × 20 ÷ (20 × 1) = $0.774 per EA (and the same for -32) | ☐ | |
| Part D | Part D, `Granisetron HCl*` / `Granisetron HCl` / `Overall` (row 5947) | `3.5997225927`; claims `8229`; Outlier_Flag_2024 `1`, so OpenBill does not use it | ☐ | |
| class | FDA `51991-735-20` | `Serotonin 3 Receptor Antagonists [MoA], Serotonin-3 Receptor Antagonist [EPC]` | ☐ | |
| arithmetic | | 30 × 1.20332 = 36.0996 → $36.10; 30 × 0.774 = $23.22; 0.774 ÷ 1.20332 = 0.6432 → 0.64×, 36% below; $36.10 + $10.50 = $46.60 | ☐ | |

The card says next to the figure that Part B pays for this oral drug at a pharmacy only in
specific circumstances CMS sets for the code. Every Part B comparison is `estimated`, even with
one labeler on the code, because the limit is built from sales prices after discounts NADAC
leaves out ([decision 62](DECISIONS.md#62-one-name-per-medicare-figure-and-every-part-b-comparison-estimated-fx-06)).
Part D also has `Granisetron HCl` / `Granisetron HCl/PF` (row 5944), which the tablets do not join.

## 7. LANTUS SOLOSTAR 100 UNIT/ML (an insulin, priced per ML)

**The card:** 1 NDC, `00088-2219-05`. The quantity starts at 15 mL, one carton, from FDA's package
description. Average invoice price **$92.45** (15 × $6.1631 per mL). Medicare Part D gross cost,
2024 **$91.68** (15 × $6.11195 per mL). How the two compare: **0.99×**, `estimated`: "Medicare
Part D's 2024 average gross cost per mL is about the same as the average invoice price in the
NADAC file of 2026-12-02." NADAC + median Medicaid fee **$102.95**. Class: Insulin Analog.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NADAC | NADAC, `LANTUS SOLOSTAR 100 UNIT/ML`, 12/02/2026 | 1 line: `00088221905`, `6.16310`, `ML`, `11/18/2026`, Explanation Code `1, 5`, Classification `B` | ☐ | |
| package | FDA `0088-2219-05` | "5 SYRINGE in 1 CARTON (0088-2219-05) / 3 mL in 1 SYRINGE (0088-2219-01)" = 15 mL | ☐ | |
| Part D average | Part D, `Lantus Solostar` / `Insulin Glargine,Hum.Rec.Anlog` / `Overall` (row 7268) | `6.1119548718`; claims `5570732`; outlier `0` | ☐ | |
| class | FDA `0088-2219-05` | `Insulin Analog [EPC], Insulin [CS]` | ☐ | |
| arithmetic | | 15 × 6.1631 = 92.4465 → $92.45 (the third decimal is 6, so it rounds up); 15 × 6.1119548718 = 91.679… → $91.68; ratio 0.9917 → "about the same"; $92.45 + $10.50 = $102.95 | ☐ | |

CMS does not say which dosage unit it uses per drug. OpenBill assumes it is NADAC's unit,
here ML ([limitations](../methodology.html#limit-dosage-unit)). The near 1× result supports
that assumption for this product, but it does not prove it.

## 8. AMOXICILLIN 500 MG CAPSULE (no Medicare figure)

**The card:** 19 NDCs, quantity 30. Average invoice price **$2.33** (30 × $0.07753 per capsule).
Medicare: "We don't know yet", with one reason: "Products under Part D's name Amoxicillin are
priced in different units (EA, ML), and capsule is not the clear majority, so we do not use it."
How the two compare: **Not compared**. NADAC + median Medicaid fee **$12.83**. Class:
Penicillin-class Antibacterial.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NDC count | NADAC, `AMOXICILLIN 500 MG CAPSULE`, 12/02/2026 | 19 lines, all `0.07753`, `EA`; Effective Date `11/18/2026` | ☐ | |
| Part D | Part D, `Amoxicillin` / `Amoxicillin` / `Overall` (row 700) | the row **exists**: `0.1532464245`, claims `9463530`. OpenBill does not use it (below) | ☐ | |
| Part B | crosswalk, filter NDC to each of the 19 | no lines | ☐ | |
| class | FDA `0093-3109-05` | `Penicillin-class Antibacterial [EPC], Penicillins [CS]` | ☐ | |
| arithmetic | | 30 × 0.07753 = 2.3259 → $2.33; $2.33 + $10.50 = $12.83 | ☐ | |

Why there is no Part D figure: CMS's `Amoxicillin` row averages capsules, tablets and
suspensions together. Of the NADAC NDCs that join that name, 49 are priced per EA and 51 per ML,
so nobody can say that CMS's average per "dosage unit" is per capsule (`mixed_units`). The count
of NDCs is OpenBill's join, not a column of either file.

## 9. BENICAR 20 MG TABLET (a NADAC back from carried forward, and a name-wide average)

**The card:** 1 NDC, `00713-0941-30`. Its price was carried forward in earlier weeks and has a
new one, with code 1, from the 11/18/2026 file, so the card does not say it was carried over. Average invoice price
**$370.90** (30 × $12.36333 per tablet, eff. 2026-11-18). Medicare Part D gross cost, 2024
**$338.92** (30 × $11.29735 per tablet). How the two compare: **Not compared**, under the headline "One Part D
average covers every strength and form of Benicar": "Set against that one average, some products
under this name come out above their average invoice price and some below." NADAC + median
Medicaid fee **$381.40**. Class: Angiotensin 2 Receptor Blocker.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NADAC | NADAC, `BENICAR 20 MG TABLET`, 12/02/2026 | 1 line: `00713094130`, `12.36333`, `EA`, Effective Date `11/18/2026`, Explanation Code `1`, Classification `B`, Corresponding Generic Drug NADAC Per Unit `0.08029` (eff. `11/18/2026`) | ☐ | |
| the earlier weeks | every week of the file, NDC `00713094130` | 36 weeks, from 04/01/2026. `12.31644` (eff. 07/01/2026) in every week from 07/08/2026 to 11/11/2026, with Explanation Code `3`, then `2`, then `4` (08/19/2026 to 10/14/2026), then `2` again; `12.36333`, code `1`, from 11/18/2026. Lowest `11.20676` (weeks from 05/20/2026), highest `12.36333`: 1.10 times, under 3 | ☐ | |
| carried forward | NADAC, 12/02/2026, `BENICAR 5 MG TABLET` | 1 line: `00713094030`, `10.12710`, Effective Date `07/01/2026`, Explanation Code `4`: this one is carried forward, and its card says the price was carried over from an earlier file | ☐ | |
| the other strengths | NADAC, 12/02/2026: `BENICAR 5 MG TABLET` and `BENICAR 40 MG TABLET` | `10.12710` and `17.17208` | ☐ | |
| Part D average | Part D, `Benicar` / `Olmesartan Medoxomil` / `Overall` (row 1342) | `11.297346279`; claims `19325`; outlier `0` | ☐ | |
| class | FDA `0713-0941-30` | `Angiotensin 2 Receptor Antagonists [MoA], Angiotensin 2 Receptor Blocker [EPC]` | ☐ | |
| arithmetic | | 30 × 12.36333 = 370.8999 → $370.90; 30 × 11.297346279 = 338.920… → $338.92; 11.297346279 ÷ 10.1271 = 1.116 (1.05 or more) and ÷ 17.17208 = 0.658 (under 0.95), so the strengths read in opposite directions; $370.90 + $10.50 = $381.40 | ☐ | |

## 10. ALLERGY (LORATADINE) 10 MG TAB (over the counter)

**The card:** 5 NDCs, quantity 30. Average invoice price **$1.64** (30 × $0.05478 per tablet).
Medicare: "We don't know yet", with one reason: "Sold without a prescription. Part D's file
leaves those drugs out." How the two compare: **Not compared**. NADAC + median Medicaid fee
**$12.14**. No class: FDA gives none.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NDC count | NADAC, `ALLERGY (LORATADINE) 10 MG TAB`, 12/02/2026 | 5 lines, all `0.05478`, `EA`, `11/18/2026`, OTC `Y` | ☐ | |
| Part D | Part D, any name containing "loratadine" | only `Desloratadine` rows (`Clarinex`, `Clarinex-D 12 Hour`, `Desloratadine`); no loratadine | ☐ | |
| class | FDA `51660-526-01` | PHARM_CLASSES is blank | ☐ | |
| arithmetic | | 30 × 0.05478 = 1.6434 → $1.64; $1.64 + $10.50 = $12.14 | ☐ | |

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

## Stage 4: a name CMS cut, and Part D's total under a name

Two checks for stage 4 ([decision 91](DECISIONS.md#91-part-d-names-cms-cut-at-30-characters) and
[decision 92](DECISIONS.md#92-owner-call-what-part-d-spent-under-a-name-n7)), read the same way
from the raw files, on 2026-12-09.

### TRIAMTERENE-HYDROCHLOROTHIAZIDE 37.5-25 MG TB (a Part D name CMS cut at 30 characters)

**The card:** 12 NDCs, quantity 30. Average invoice price **$2.91** (30 × $0.09694 per tablet).
Medicare Part D gross cost, 2024 **$3.66**, `filed` (30 × $0.12205 per tablet). How the two
compare: **1.3×**. Before decision 91 the card had no Medicare figure and said "We found no row
under this name in Medicare Part D's 2024 file." It shows no Part D total: FDA's proprietary name,
"Triamterene and Hydrochlorothiazide", is not a name CMS files.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NDC count | NADAC, `TRIAMTERENE-HYDROCHLOROTHIAZIDE 37.5-25 MG TB`, 12/02/2026 | 12 lines, all `0.09694`, `EA`, `11/18/2026`, Explanation Code `1`, OTC `N`, Classification `G` | ☐ | |
| the cut name | Part D, Mftr_Name `Overall`, any Brnd_Name starting "Triamterene" (line 13265 of the CSV) | two rows: `Triamterene` and `Triamterene-Hydrochlorothiazid` (30 characters; Gnrc_Name `Triamterene/Hydrochlorothiazid`, also 30) | ☐ | |
| Part D average | that row | Avg_Spnd_Per_Dsg_Unt_Wghtd_2024 `0.1220538304`; Tot_Clms_2024 `2790633`; Outlier_Flag_2024 `0`; Tot_Mftr `10` | ☐ | |
| the makers | the 10 maker rows under it | Zydus, Viona, Sandoz, Marlex, Lannett, Chartwell, Bluepoint, Apotex, Advagen, Actavis/Teva | ☐ | |
| FDA's names | FDA `package.txt` → `product.txt` for the 12 NDCs | 11 have a package record: "Triamterene and Hydrochlorothiazide" (Zydus writes it in lower case), TABLET, ORAL, HUMAN PRESCRIPTION DRUG; labelers Actavis, Apotex, BluePoint, American Health Packaging, Zydus, Advagen | ☐ | |
| arithmetic | | 30 × 0.09694 = 2.9082 → $2.91; 30 × 0.1220538304 = 3.6616… → $3.66; 0.1220538304 ÷ 0.09694 = 1.259 → 1.3× | ☐ | |

### OZEMPIC 1 MG/DOSE (4 MG/3 ML) PEN, and a search for REVLIMID (Part D's total under a name)

**The card:** after its own figures, "Medicare Part D total cost, 2024" **$12,970,296,347**,
`filed`, "Medicare's price is not your price.", "All strengths and forms under the name Ozempic.
Gross, before rebates. Includes what patients paid." It is never per pen and never compared.
**The search** for REVLIMID, which NADAC does not list: "Medicare Part D total cost in 2024, under
the name Revlimid: $4,179,511,486.30 (filed). Medicare's price is not your price."

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| one row | Part D, Brnd_Name `Ozempic`, Mftr_Name `Overall` (line 10106) | exactly one Overall row; Gnrc_Name `Semaglutide`; Tot_Mftr `1` | ☐ | |
| the total | that row | Tot_Spndng_2024 `12970296347`; Tot_Clms_2024 `10417182`; Tot_Benes_2024 `1952637`; Avg_Spnd_Per_Clm_2024 `1245.0868524`; Avg_Spnd_Per_Bene_2024 `6642.451386` | ☐ | |
| the five years (drug page) | same row, Tot_Spndng_2020 to _2023 | `1455812267.1`, `2621694348.3`, `4628160643.4`, `9194048435.1` | ☐ | |
| the other names | Part D, Gnrc_Name `Semaglutide` | `Ozempic`, `Rybelsus` and `Wegovy`, each its own row: Ozempic's total is not theirs | ☐ | |
| FDA's name | FDA `0169-4130-13` → `product.txt` | PROPRIETARYNAME `Ozempic`, HUMAN PRESCRIPTION DRUG | ☐ | |
| REVLIMID | Part D, Brnd_Name `Revlimid`, Mftr_Name `Overall` (line 11456) | one row; Gnrc_Name `Lenalidomide`; Tot_Spndng_2024 `4179511486.3` | ☐ | |
| not in NADAC | NADAC, 12/02/2026 | no description starts with REVLIMID or LENALIDOMIDE | ☐ | |
| not the generic | Part D | `Lenalidomide` is a row of its own: the search for "lenalidomide" shows no total | ☐ | |
| arithmetic | | none: the totals are shown as CMS files them, to the cent where CMS gives cents | ☐ | |

## Stage 4: Medicaid's average fill

[Decision 94](DECISIONS.md#94-owner-call-medicaids-average-fill-n4): a card that is not an oral
tablet or capsule, with no one package amount, starts at Medicaid's average fill, the units state
Medicaid programs reimbursed for the product divided by its prescriptions. Four products, read on
2026-12-09 from the cached files and again from the live datastore (they agreed to the last
digit). For each NDC, add up the rows of 2025 Q3, 2025 Q4, 2026 Q1 and 2026 Q2 whose State is `XX`,
both Utilization Types (`FFSU`, `MCOU`); a row with Suppression Used `true` has no numbers and adds
nothing. To ask the datastore for one NDC:
`https://data.medicaid.gov/api/1/datastore/query/2957a7f9-9a15-453e-9afd-3bbdcbac8fd3/0?conditions[0][property]=ndc&conditions[0][value]=66993001968&conditions[1][property]=state&conditions[1][value]=XX`
(the 2026 dataset; `158a1baa-5506-400a-8ec3-97756f0b0536` for 2025).

### ALBUTEROL HFA 90 MCG INHALER (starts at the fill, grams)

**The card:** the chip "11.6 g, average Medicaid fill", pressed; "This is Medicaid's average fill,
not your prescription. Check your label."; "For 11.6 grams, Medicaid's average fill". Average
invoice price (NADAC) **$17.34 – $24.26** (11.6 × $1.49523 to $2.09106 per gram), Medicare Part D
gross cost, 2024 **$27.69** (11.6 × $2.38734 per gram), and How the two compare "Not compared":
nothing is compared until the reader taps or types an amount.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| one NDC's rows | SDUD, NDC `66993001968`, State `XX`, the four quarters | 8 rows, none suppressed; Units Reimbursed add to `57304165.293`, Number of Prescriptions to `2897461`, Total Amount Reimbursed to `124310490.51` (spot checks `sdud-albuterol-hfa-90-inhaler-66993001968-*`) | ☐ | |
| its unit | rebate program file, NDC `66993001968`, 2025 Q3 to 2026 Q2 | Unit Type `GM` in each quarter, NADAC's unit | ☐ | |
| the product | the same sums for the card's 12 NDCs | 11 have rows; `69238129101` is counted in `EA` (3,142 prescriptions) and left out; the other 10 add to `123706027.862` g over `10618864` prescriptions | ☐ | |
| arithmetic | | 123,706,027.862 ÷ 10,618,864 = 11.6496… → 11.6 g; 11.6 × 1.49523 = 17.3447 → $17.34; 11.6 × 2.09106 = 24.2563 → $24.26 | ☐ | |
| the checks | FDA `package.txt` | every package is 200 actuations, not grams, so there is no floor; the amount reimbursed is 1.45 times NADAC's price for the same units, inside a quarter to 20 times | ☐ | |

### AMOXICILLIN 400 MG/5 ML SUSP (starts at the fill, mL; no Medicare figure)

**The card:** the chip "159.1 mL, average Medicaid fill"; NADAC **$5.34 – $7.24** (159.1 × $0.03354
to $0.04551 per mL); no Medicare figure (Part D files Amoxicillin in two units).

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| one NDC's rows | SDUD, NDC `00143988701` | 8 rows, none suppressed; units `230091396.978`, prescriptions `1330997`, amount `15460871.41` | ☐ | |
| its unit | rebate program file | `ML` in each quarter | ☐ | |
| the product | all 18 NDCs | all `ML`; units `804278366.725` over `5054108` prescriptions | ☐ | |
| FDA's packages | `package.txt` | 50, 75 and 100 mL bottles: the floor is 25 mL and the ceiling 1,000 mL | ☐ | |
| arithmetic | | 804,278,366.725 ÷ 5,054,108 = 159.1336… → 159.1 mL; 159.1 × 0.03354 = 5.3362 → $5.34; 159.1 × 0.04551 = 7.2406 → $7.24 | ☐ | |

### DICLOFENAC SODIUM 1% GEL (starts at the fill, grams; over the counter)

**The card:** the chip "131.8 g, average Medicaid fill"; NADAC **$10.60 – $14.84** (131.8 × $0.08043
to $0.11262 per gram); no Medicare figure (sold without a prescription).

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| one NDC's rows | SDUD, NDC `43598097710` | 8 rows, none suppressed; units `151362142.347`, prescriptions `1175942`, amount `21017224.11` | ☐ | |
| its unit | rebate program file | `GM` in each quarter | ☐ | |
| the product | all 10 NDCs | all `GM`; units `401778528.217` over `3048998` prescriptions | ☐ | |
| FDA's packages | `package.txt` | 50 g and 100 g tubes: the floor is 25 g and the ceiling 1,000 g | ☐ | |
| arithmetic | | 401,778,528.217 ÷ 3,048,998 = 131.7740… → 131.8 g; 131.8 × 0.08043 = 10.6007 → $10.60; 131.8 × 0.11262 = 14.8433 → $14.84 | ☐ | |

### FLUTICASONE PROP 50 MCG SPRAY (no fill: two units)

**The card:** a placeholder at 1, "Medicaid's average fill: We don't know yet. NADAC prices this
product's NDCs in different units, so there is no one fill to show."

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NADAC's units | NADAC, `FLUTICASONE PROP 50 MCG SPRAY`, 12/02/2026 | 12 lines: 6 priced per `GM` ($0.43889), 6 per `ML` ($0.67357 to $0.91125) | ☐ | |
| one NDC's rows | SDUD, NDC `60505082901` | 8 rows; units `74535406.436`, prescriptions `4670196`, amount `68671875.6`; Unit Type `GM` | ☐ | |
| why no fill | | grams and millilitres cannot be added up, so there is no one fill, whatever the rows say | ☐ | |

### ATORVASTATIN 20 MG TABLET (an oral tablet: the fill on a line)

The card keeps 30 / 60 / 90 and says, under the chips, "Medicaid's average fill for this product:
52.0 tablets", `derived`: 194,775,804.497 tablets over 3,746,284 prescriptions, = 51.99…, from the
56 of its 65 NDCs with prescriptions (60 have rows, every one `TAB`; 4 have every row suppressed).
The quantity stays 30.

## Stage 4: price over time

[Decision 95](DECISIONS.md#95-owner-call-price-over-time-the-same-year-check-and-the-since-january-line-n5):
a Part D card in the plain, extreme or time-gap form adds the same-year check, Part D's average per
unit for 2024 over the product's NADAC in the weekly file of 2024-07-03 of NADAC's own 2024 file;
and a card whose NADAC moved by a quarter or more in the file's year adds the since-January line. Read on
2026-12-09 from the cached 2024 file
(`nadac-national-average-drug-acquisition-cost-12-25-2024.csv`, sha256 `f9ed76c6c404…`) with
Python's csv module, not the builder (spot checks `same-year-*`). In that file, keep the rows whose
As of Date is `07/03/2024`; within one NDC and week, the row with the latest Effective Date counts.
To ask the datastore for one NDC:
`https://data.medicaid.gov/api/1/datastore/query/99315a95-37ac-4eee-946a-3c523b4c481e/0?conditions[0][property]=ndc&conditions[0][value]=00169266015&conditions[1][property]=as_of_date&conditions[1][value]=2024-07-03`
(`tools/reverify_spotchecks.py` asks it the same way).

### TRESIBA FLEXTOUCH 100 UNIT/ML (time gap: not compared, the same-year check about 0.99 times)

**The card:** How the two compare "Not compared" with the time line (decision 26 and owner call 4),
then "Same year: 2024 Part D $32.08457 per mL over NADAC $32.53955 per mL in the file of
2024-07-03 = 0.99 times", `estimated`, and "Medicare's price is not your price." in the same
paragraph. Under the estimate: "Since 2026-01-07: $487.79 to $135.50 for 1 package (15 mL)",
`filed`.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NADAC, mid-2024 | NADAC 2024, NDC `00169266015`, As of Date `07/03/2024` | one row: NADAC Per Unit `32.53955`, Effective Date `06/19/2024`, Pricing Unit `ML` (spot check `same-year-tresiba-flextouch-100`) | ☐ | |
| Part D, 2024 | Part D 2024, `Tresiba Flextouch U-100` / `Insulin Degludec`, Overall | Avg Spnd Per Dsg Unt Wghtd `32.08456827`, per mL | ☐ | |
| arithmetic | | 32.08456827 ÷ 32.53955 = 0.98602 → "0.99 times" | ☐ | |
| since January | NADAC 2026, NDC `00169266015`, As of Dates `01/07/2026` and `12/02/2026` | `32.51903` (effective `12/17/2025`) and `9.03322` (effective `11/18/2026`); 15 × 32.51903 = 487.785 → $487.79; 15 × 9.03322 = 135.498 → $135.50 | ☐ | |

### ARIPIPRAZOLE 10 MG TABLET × 30 (the showcase: 12.5× today, 13.0 times in the same year)

**The card:** 12.5× as before; under its first line "Same year: 2024 Part D $1.54994 per tablet over
NADAC $0.11928 per tablet in the file of 2024-07-03 = 13.0 times". No lead: the two multiples
tell the same story. After the estimate: "Since 2026-01-07: $3.53 to $3.71 for 30 tablets",
and "29 of this product's 31 NDCs were in the file of 2026-01-07; the first figure is theirs."

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| NADAC, mid-2024 | NADAC 2024, the card's 31 NDCs, As of Date `07/03/2024` | 26 of them priced per `EA`, every one at `0.11928` (Effective Date `06/19/2024`); the lower middle, the 13th by value then NDC, is `43598096730` (spot check `same-year-aripiprazole-10-tab`) | ☐ | |
| Part D, 2024 | Part D 2024, `Aripiprazole` / `Aripiprazole`, Overall | `1.5499353611` per tablet | ☐ | |
| arithmetic | | 1.5499353611 ÷ 0.11928 = 12.994 → "13.0 times" | ☐ | |
| since January | NADAC 2026, `01/07/2026` and `12/02/2026` | the 29 NDCs in the first file all at `0.11763`; today `0.12366`: 30 × 0.11763 = 3.5289 → $3.53; 30 × 0.12366 = 3.7098 → $3.71 | ☐ | |

### ACITRETIN 10 MG CAPSULE × 30 ("Most of this gap is time.")

**The card:** 2.6× today. The comparison leads with "Most of this gap is time.", then its first line,
then "Same year: 2024 Part D $7.46341 per capsule over NADAC $4.70809 per capsule in the file of
2024-07-03 = 1.6 times". Since January: $108.22 to $86.78 for 30 capsules.

| what | where | expect | ☐ | notes |
|---|---|---|---|---|
| the lead | | 2.6 ÷ 1.585 = 1.64, more than 1.25; the natural log of 1.585, 0.46, is under half that of 2.6, 0.48, at both ends of the card's multiple |\|ln 1.585\| = 0.46 ≤ \|ln 2.6\| ÷ 2 = 0.48 at both ends of the card's multiple | ☐ | |
| NADAC, mid-2024 | NADAC 2024, the card's 5 NDCs | 4 priced; the lower middle `4.70809` | ☐ | |
| arithmetic | | 7.4634127782 ÷ 4.70809 = 1.5852 → "1.6 times" | ☐ | |

### METFORMIN HCL 500 MG TABLET (the data only)

Its card is not compared, as Part D's average does not fit the name's products (decision 66), so it
shows no same-year check (owner call
95-1). The data still carries each NDC's mid-2024 NADAC: 45 of its 57 NDCs are in the 2024-07-03
file; the lower middle, `62135068090`, is `0.01520` per `EA`, effective `06/19/2024` (spot check
`same-year-metformin-500-tab`).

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
2. **Benicar 20 mg's explanation code went `3`, `2`, `4` and `2`** over the weeks from
   07/08/2026 with the same price and effective date, and from the 11/18/2026 file it has a new
   price with code `1`. CMS's methodology says code 2 is not currently used. The card shows the
   code as filed, and since decision 76 only code 4 counts as carried forward, so a code-2 week
   was not called carried over. Benicar 5 mg, code `4` with a price effective 07/01/2026, is.
3. **Not every NDC has an FDA identity.** For example, 2 of the 31 aripiprazole NDCs and 11 of the 65
   atorvastatin NDCs are not in `package.txt`. Their figures are unaffected; they just have no
   class or FDA names of their own.

## Notes

&nbsp;

&nbsp;

&nbsp;
