# Generic check: thirty brand and generic pairs for a pharmacist to read

A worksheet for a pharmacist. A brand's card on OpenBill now opens with a row under its name that
names a generic and links that generic's card
([decision 84](DECISIONS.md#84-a-brands-generic-on-file-under-its-name-n1)). The link is chosen by
rules over government data, not by a person who knows the medicines. This worksheet asks a
pharmacist to read thirty of those links and say whether each is right.

**No clinical review has been done.** No pharmacist, doctor or other clinician has read any pair
the row links. The owner arranges the reading; until it is done, this worksheet's verdict column
stays empty and decision 84 says so. The card itself never says the two are the same medicine,
equivalent or interchangeable: it calls the generic "a different product", gives CMS's figure for
it, and says "Ask your pharmacist or prescriber; do not switch on your own."

## How the row picks a generic

A brand's row links a generic only when all of these hold (`genericOption()` in
`src/core/related.js`):

1. CMS's NADAC file lists a price for a corresponding generic on the brand's own row, in its
   column Corresponding Generic Drug NADAC Per Unit. Without that figure the row names no generic,
   however well the names match (so ARMOUR THYROID is never linked to NIVA THYROID).
2. The generic is a product of its own in the file whose every package code NADAC classes as
   generic (rate-setting class G).
3. The FDA NDC Directory lists the same dosage forms (a coating set aside), routes and strengths
   for both.
4. NADAC's names agree: both or neither mark a modified release (ER, XR, DR, ODT and the like),
   both name the same device (pen, vial, cartridge, syringe) or none, and every number in the
   brand's name is in the generic's.
5. Both are priced per the same unit, and the generic's own NADAC prices span every value CMS
   lists on the brand's rows. When several products fit, the one with the most package codes is
   linked.

In the NADAC file of 2026-12-02 this links 452 brands (class A). 232 more carry CMS's figure with
no product that fits (class B: the row gives the figure and no link), and 987 carry no figure
(class C: the row says the file lists none). Generics and biologics get no row.

## How the thirty were drawn

```
node tools/generic_check.mjs --seed 84 --n 30
```

The tool orders every class A pair by the sha256 of `84|<brand name>` and takes the first thirty,
so the same seed and the same data always give the same pairs. Data: the NADAC file of 2026-12-02
and the FDA NDC Directory of 2026-12-02, as in `data/drugs.json` at the commit that added this
worksheet. A later data refresh can link other pairs; rerun the tool with the same seed to see
them, and keep this table as the record of what was read.

## What to mark

For each pair, in the last column:

- **Yes**: the generic is a generic version of the brand: the same active ingredient, strength,
  dosage form and route, and you would expect a pharmacy to dispense it for a prescription
  written for the brand where substitution is allowed (for example, FDA's Orange Book rates it
  AB to the brand, or it is the brand's authorized generic).
- **No**: it is not. Say why in a few words (another salt, release mechanism, device or
  indication; not rated as substitutable).
- **Unsure**: say what would settle it.

A **No** is a fault in the rules above: open an issue with the pair and your reason. The owner
decides whether the rule changes or the pair is held back, and records it in a decision.

The columns: the brand and the generic as NADAC names them; CMS's figure on the brand's rows,
per unit, with the effective date CMS gives it; the generic's own NADAC prices per unit and how
many package codes (NDCs) it has; the unit; and what the FDA NDC Directory lists for each:
nonproprietary names, dosage forms, routes and strengths, as FDA writes them. CMS's figure and
the generic's own price agree in every pair below; that is evidence the row found the product CMS
meant, not evidence the two are interchangeable.

## The pairs

Read by: (nobody yet). Date read: (not yet).

| # | brand (NADAC name) | generic the row links | CMS’s figure on the brand’s rows (Corresponding Generic Drug NADAC Per Unit, its effective date) | the generic’s own NADAC per unit (its NDCs) | unit | FDA: brand | FDA: generic | pharmacist’s verdict |
|---|---|---|---|---|---|---|---|---|
| 1 | CLIMARA 0.0375 MG/DAY PATCH | ESTRADIOL 0.0375 MG PATCH(1/WK) | $14.07672 (eff. 2026-11-18) | $14.07672 (4 NDCs) | EA | Estradiol; PATCH; TRANSDERMAL; .0375 mg/d | Estradiol / estradiol; PATCH; TRANSDERMAL; .0375 mg/d | |
| 2 | CLIMARA 0.05 MG/DAY PATCH | ESTRADIOL 0.05 MG PATCH (1/WK) | $13.01852 (eff. 2026-11-18) | $13.01852 (4 NDCs) | EA | Estradiol; PATCH; TRANSDERMAL; .05 mg/d | Estradiol / estradiol; PATCH; TRANSDERMAL; .05 mg/d | |
| 3 | ABILIFY 30 MG TABLET | ARIPIPRAZOLE 30 MG TABLET | $0.18429 (eff. 2026-11-18) | $0.18429 (27 NDCs) | EA | ARIPIPRAZOLE; TABLET; ORAL; 30 mg/1 | Aripiprazole / aripiprazole; TABLET; ORAL; 30 mg/1 | |
| 4 | ZYPREXA 20 MG TABLET | OLANZAPINE 20 MG TABLET | $0.16141 (eff. 2026-11-18) | $0.16141 (16 NDCs) | EA | Olanzapine; TABLET; ORAL; 20 mg/1 | Olanzapine; TABLET / TABLET, FILM COATED; ORAL; 20 mg/1 | |
| 5 | AVAPRO 150 MG TABLET | IRBESARTAN 150 MG TABLET | $0.1139 (eff. 2026-11-18) | $0.1139 (20 NDCs) | EA | irbesartan; TABLET, FILM COATED; ORAL; 150 mg/1 | IRBESARTAN / Irbesartan; TABLET / TABLET, FILM COATED; ORAL; 150 mg/1 | |
| 6 | VYTORIN 10-20 MG TABLET | EZETIMIBE-SIMVASTATIN 10-20 MG | $0.18139 (eff. 2026-11-18) | $0.18139 (5 NDCs) | EA | ezetimibe and simvastatin; TABLET; ORAL; 10 mg/1; 20 mg/1 | Ezetimibe and Simvastatin; TABLET; ORAL; 10 mg/1; 20 mg/1 | |
| 7 | GEODON 80 MG CAPSULE | ZIPRASIDONE HCL 80 MG CAPSULE | $0.29253 (eff. 2026-11-18) | $0.29253 (13 NDCs) | EA | ziprasidone; CAPSULE; ORAL; 80 mg/1 | Ziprasidone / Ziprasidone HCl / Ziprasidone Hydrochloride / ziprasidone; CAPSULE; ORAL; 80 mg/1 | |
| 8 | EVOXAC 30 MG CAPSULE | CEVIMELINE HCL 30 MG CAPSULE | $0.63801 (eff. 2026-11-18) | $0.63801 (10 NDCs) | EA | cevimeline hydrochloride; CAPSULE; ORAL; 30 mg/1 | CEVIMELINE HYDROCHLORIDE / Cevimeline / Cevimeline Hydrochloride / cevimeline hydrochloride; CAPSULE; ORAL; 30 mg/1 | |
| 9 | FOCALIN 10 MG TABLET | DEXMETHYLPHENIDATE 10 MG TAB | $0.33333 (eff. 2026-11-18) | $0.33333 (5 NDCs) | EA | dexmethylphenidate hydrochloride; TABLET; ORAL; 10 mg/1 | Dexmethylphenidate Hydrochloride / Dexmethylphenidate hydrochloride / dexmethylphenidate hydrochloride; TABLET; ORAL; 10 mg/1 | |
| 10 | ZYPREXA 5 MG TABLET | OLANZAPINE 5 MG TABLET | $0.08767 (eff. 2026-11-18) | $0.08767 (15 NDCs) | EA | Olanzapine; TABLET; ORAL; 5 mg/1 | Olanzapine; TABLET / TABLET, FILM COATED; ORAL; 5 mg/1 | |
| 11 | DEPAKOTE ER 500 MG TABLET | DIVALPROEX SOD ER 500 MG TAB | $0.2005 (eff. 2026-11-18) | $0.2005 (32 NDCs) | EA | Divalproex Sodium; TABLET, EXTENDED RELEASE; ORAL; 500 mg/1 | Divalproex Sodium / Divalproex sodium / divalproex sodium; TABLET, EXTENDED RELEASE / TABLET, FILM COATED, EXTENDED RELEASE; ORAL; 500 mg/1 | |
| 12 | LATUDA 60 MG TABLET | LURASIDONE HCL 60 MG TABLET | $0.30459 (eff. 2026-11-18) | $0.30459 (19 NDCs) | EA | lurasidone hydrochloride; TABLET, FILM COATED; ORAL; 60 mg/1 | LURASIDONE HYDROCHLORIDE / Lurasidone Hydrochloride / Lurasidone hydrochloride / lurasidone hydrochloride; TABLET / TABLET, COATED / TABLET, FILM COATED; ORAL; 60 mg/1 | |
| 13 | LUMIGAN 0.01% EYE DROPS | BIMATOPROST 0.01% EYE DROPS | $40.2109 to $43.77029 (3 prices) (eff. 2026-11-18) | $40.2109 to $43.77029 (3 prices) (6 NDCs) | ML | bimatoprost; SOLUTION/ DROPS; OPHTHALMIC; .1 mg/mL | Bimatoprost; SOLUTION/ DROPS; OPHTHALMIC; .1 mg/mL | |
| 14 | RHOFADE 1% CREAM | OXYMETAZOLINE 1% CREAM | $19.38571 (eff. 2026-11-18) | $19.38571 (2 NDCs) | GM | oxymetazoline hydrochloride; CREAM; TOPICAL; 10 mg/g | Oxymetazoline Hydrochloride / oxymetazoline hydrochloride; CREAM; TOPICAL; 10 mg/g | |
| 15 | VYVANSE 50 MG CAPSULE | LISDEXAMFETAMINE 50 MG CAPSULE | $2.77926 (eff. 2026-11-18) | $2.77926 (17 NDCs) | EA | lisdexamfetamine dimesylate; CAPSULE; ORAL; 50 mg/1 | LISDEXAMFETAMINE DIMESYLATE / Lisdexamfetamine / Lisdexamfetamine Dimesylate / Lisdexamfetamine dimesylate / Lisdexamfetamine dimesylate capsules / lisdexamfetamine / lisdexamfetamine dimesylate; CAPSULE; ORAL; 50 mg/1 | |
| 16 | CORTEF 10 MG TABLET | HYDROCORTISONE 10 MG TABLET | $0.17849 (eff. 2026-11-18) | $0.17849 (12 NDCs) | EA | hydrocortisone; TABLET; ORAL; 10 mg/1 | HYDROCORTISONE / Hydrocortisone / hydrocortisone; TABLET; ORAL; 10 mg/1 | |
| 17 | ADZENYS XR-ODT 18.8 MG TABLET | AMPHETAMINE ER 18.8 MG ODT | $14.93979 (eff. 2026-11-18) | $14.93979 (3 NDCs) | EA | Amphetamine; TABLET, ORALLY DISINTEGRATING; ORAL; 18.8 mg/1 | Amphetamine / Amphetamine Extended-Release; TABLET, ORALLY DISINTEGRATING; ORAL; 18.8 mg/1 | |
| 18 | LIPITOR 10 MG TABLET | ATORVASTATIN 10 MG TABLET | $0.02283 (eff. 2026-11-18) | $0.02283 (66 NDCs) | EA | atorvastatin calcium; TABLET, FILM COATED; ORAL; 10 mg/1 | ATORVASTATIN CALCIUM / Atorvastatin Calcium / Atorvastatin calcium / atorvastatin calcium / atorvastatin calcium, film coated; TABLET / TABLET, FILM COATED; ORAL; 10 mg/1 | |
| 19 | PROCENTRA 5 MG/5 ML SOLUTION | DEXTROAMPHETAMINE 5 MG/5 ML | $1.16648 (eff. 2026-11-18) | $1.16648 (2 NDCs) | ML | dextroamphetamine sulfate; SOLUTION; ORAL; 5 mg/5mL | Dextroamphetamine / dextroamphetamine sulfate; SOLUTION; ORAL; 5 mg/5mL | |
| 20 | VYVANSE 70 MG CAPSULE | LISDEXAMFETAMINE 70 MG CAPSULE | $2.43776 (eff. 2026-11-18) | $2.43776 (17 NDCs) | EA | lisdexamfetamine dimesylate; CAPSULE; ORAL; 70 mg/1 | LISDEXAMFETAMINE DIMESYLATE / Lisdexamfetamine / Lisdexamfetamine Dimesylate / Lisdexamfetamine dimesylate / Lisdexamfetamine dimesylate capsules / lisdexamfetamine / lisdexamfetamine dimesylate; CAPSULE; ORAL; 70 mg/1 | |
| 21 | CRESTOR 20 MG TABLET | ROSUVASTATIN CALCIUM 20 MG TAB | $0.04458 (eff. 2026-11-18) | $0.04458 (47 NDCs) | EA | Rosuvastatin; TABLET, FILM COATED; ORAL; 20 mg/1 | ROSUVASTATIN CALCIUM / Rosuvastatin / Rosuvastatin Calcium / Rosuvastatin calcium; TABLET / TABLET, COATED / TABLET, FILM COATED; ORAL; 20 mg/1 | |
| 22 | LESCOL XL 80 MG TABLET | FLUVASTATIN ER 80 MG TABLET | $2.92788 (eff. 2026-11-18) | $2.92788 (5 NDCs) | EA | fluvastatin sodium; TABLET, EXTENDED RELEASE; ORAL; 80 mg/1 | Fluvastatin Sodium / fluvastatin sodium; TABLET, EXTENDED RELEASE / TABLET, FILM COATED, EXTENDED RELEASE; ORAL; 80 mg/1 | |
| 23 | MAXALT 10 MG TABLET | RIZATRIPTAN 10 MG TABLET | $0.32171 (eff. 2026-11-18) | $0.32171 (14 NDCs) | EA | rizatriptan benzoate; TABLET; ORAL; 10 mg/1 | Rizatriptan / Rizatriptan Benzoate; TABLET / TABLET, FILM COATED; ORAL; 10 mg/1 | |
| 24 | LAMICTAL 150 MG TABLET | LAMOTRIGINE 150 MG TABLET | $0.06963 (eff. 2026-11-18) | $0.06963 (19 NDCs) | EA | lamotrigine; TABLET; ORAL; 150 mg/1 | LAMOTRIGINE / Lamotrigine; TABLET; ORAL; 150 mg/1 | |
| 25 | NORVASC 5 MG TABLET | AMLODIPINE BESYLATE 5 MG TAB | $0.01012 (eff. 2026-11-18) | $0.01012 (37 NDCs) | EA | amlodipine besylate; TABLET; ORAL; 5 mg/1 | AMLODIPINE BESYLATE / Amlodipine Besylate / Amlodipine besylate / amlodipine besylate; TABLET; ORAL; 5 mg/1 | |
| 26 | LYRICA 200 MG CAPSULE | PREGABALIN 200 MG CAPSULE | $0.06547 (eff. 2026-11-18) | $0.06547 (22 NDCs) | EA | PREGABALIN; CAPSULE; ORAL; 200 mg/1 | PREGABALIN / PREGABALIN capsules, CV / Pregabalin / pregabalin; CAPSULE; ORAL; 200 mg/1 | |
| 27 | PROMETRIUM 100 MG CAPSULE | PROGESTERONE 100 MG CAPSULE | $0.2392 (eff. 2026-11-18) | $0.2392 (6 NDCs) | EA | Progesterone; CAPSULE; ORAL; 100 mg/1 | PROGESTERONE / Progesterone; CAPSULE; ORAL; 100 mg/1 | |
| 28 | VIMPAT 150 MG TABLET | LACOSAMIDE 150 MG TABLET | $0.23293 (eff. 2026-11-18) | $0.23293 (14 NDCs) | EA | lacosamide; TABLET, FILM COATED; ORAL; 150 mg/1 | LACOSAMIDE / Lacosamide / lacosamide; TABLET / TABLET, FILM COATED; ORAL; 150 mg/1 | |
| 29 | TOPAMAX 100 MG TABLET | TOPIRAMATE 100 MG TABLET | $0.06199 (eff. 2026-11-18) | $0.06199 (21 NDCs) | EA | topiramate; TABLET, COATED; ORAL; 100 mg/1 | Topiramate / topiramate; TABLET / TABLET, FILM COATED; ORAL; 100 mg/1 | |
| 30 | ABILIFY 15 MG TABLET | ARIPIPRAZOLE 15 MG TABLET | $0.12985 (eff. 2026-11-18) | $0.12985 (30 NDCs) | EA | ARIPIPRAZOLE; TABLET; ORAL; 15 mg/1 | Aripiprazole / aripiprazole; TABLET; ORAL; 15 mg/1 | |
