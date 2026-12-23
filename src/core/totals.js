// The part_d_totals table of data/drugs.json (schema openbill.drugs/5; N7, decision 92): Part D's
// total spending, claims and beneficiaries in its data year under one exact CMS brand name. A name
// is looked up letter for letter, spacing and case aside; nothing here widens it. The rule that
// says which card shows a total is partDTotal() in rules.js; the search's is searchScreen().

/**
 * A name as the totals table compares it (the builder's totals_name): spacing folded, upper case,
 * nothing else, so 'Ozempic' is FDA's 'OZEMPIC' and CMS's 'Xyz*' is no FDA name.
 * @param {unknown} name
 * @returns {string}
 */
export function totalsName(name) {
  return typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').toUpperCase() : '';
}

const totalsIndexes = new WeakMap();

/** totalsName() of each part_d_totals key → its key and entry; a name two keys read as is neither's. */
function totalsIndex(totals) {
  let m = totalsIndexes.get(totals);
  if (!m) {
    m = new Map();
    for (const [k, e] of Object.entries(totals)) {
      if (!e || typeof e !== 'object' || Array.isArray(e)) continue;
      const n = totalsName(k);
      if (n) m.set(n, m.has(n) ? null : Object.freeze({ key: k, entry: e }));
    }
    totalsIndexes.set(totals, m);
  }
  return m;
}

/**
 * The part_d_totals entry a name is under, exactly (totalsName), or null.
 * @param {object|null|undefined} totals doc.part_d_totals
 * @param {string} name an FDA proprietary name
 * @returns {{ key: string, entry: object }|null}
 */
export function totalUnderName(totals, name) {
  if (!totals || typeof totals !== 'object' || Array.isArray(totals)) return null;
  const n = totalsName(name);
  return (n && totalsIndex(totals).get(n)) || null;
}
