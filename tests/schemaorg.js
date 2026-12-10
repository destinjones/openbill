// The shape of the static pages' JSON-LD (SITE-04, decision 97), checked without a network: every
// node's @type and every property it carries are schema.org's, each value is of a type schema.org
// allows for that property, and every reference ({ "@id" } alone) names a node in the same graph.
// Google's Rich Results Test needs the live page; this is what CI can check on every build.
//
// The types and properties are the ones the pages write, each with the value types schema.org gives
// for it (narrowed to what OpenBill writes), read from schema.org on 2026-12-09: Drug, DrugClass,
// DrugCost, DrugCostCategory, DrugPrescriptionStatus, MedicalCode, WebPage, CollectionPage, WebSite,
// BreadcrumbList, ListItem, FAQPage, Question, Answer. schema.org has no `cost` property: Drug.cost
// was dropped, so a DrugCost hangs from the page (WebPage.mentions, range Thing) instead.

const TEXT = 'Text';
const URL = 'URL';
const NUMBER = 'Number';
const INTEGER = 'Integer';
const DATE = 'Date';

const PAGE = Object.freeze({
  url: [URL],
  name: [TEXT],
  description: [TEXT],
  inLanguage: [TEXT],
  isPartOf: ['WebSite'],
  breadcrumb: ['BreadcrumbList'],
  dateModified: [DATE],
  mainEntity: ['Drug', 'DrugClass'],
  mentions: ['DrugCost'],
});

export const SCHEMA = Object.freeze({
  WebSite: { name: [TEXT], url: [URL] },
  WebPage: PAGE,
  CollectionPage: PAGE,
  BreadcrumbList: { itemListElement: ['ListItem'] },
  // ListItem.item is a Thing; Google's breadcrumb examples give its URL, as the pages do.
  ListItem: { position: [INTEGER], name: [TEXT], item: [URL] },
  Drug: {
    name: [TEXT],
    url: [URL],
    nonProprietaryName: [TEXT],
    proprietaryName: [TEXT],
    dosageForm: [TEXT],
    administrationRoute: [TEXT],
    drugClass: ['DrugClass'],
    prescriptionStatus: ['DrugPrescriptionStatus'],
    code: ['MedicalCode'],
  },
  DrugClass: { name: [TEXT], url: [URL], drug: ['Drug'] },
  MedicalCode: { codeValue: [TEXT], codingSystem: [TEXT] },
  // costPerUnit is a Number, or Text for a figure under a cent ("<$0.01").
  DrugCost: { costCurrency: [TEXT], costPerUnit: [NUMBER, TEXT], drugUnit: [TEXT], costOrigin: [TEXT], costCategory: ['DrugCostCategory'] },
  FAQPage: { mainEntity: ['Question'] },
  Question: { name: [TEXT], acceptedAnswer: ['Answer'] },
  Answer: { text: [TEXT] },
});

/** schema.org enumerations, written as their full URLs. */
export const ENUMS = Object.freeze({
  DrugCostCategory: ['ReimbursementCap', 'Retail', 'Wholesale'],
  DrugPrescriptionStatus: ['OTC', 'PrescriptionOnly'],
});

const isRef = (v) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 1 && typeof v['@id'] === 'string';

/**
 * Every problem with one JSON-LD document ({ "@context", "@graph" }), as text; [] when it is sound.
 * @param {object} doc
 * @returns {string[]}
 */
export function ldProblems(doc) {
  const out = [];
  if (!doc || doc['@context'] !== 'https://schema.org') out.push('@context is not https://schema.org');
  const graph = doc && doc['@graph'];
  if (!Array.isArray(graph) || graph.length === 0) return [...out, '@graph is not a list of nodes'];
  const ids = new Map(); // @id → @type, for every node that has both
  const refs = []; // [path, @id, allowed types]
  const visit = (node, at) => {
    const type = node['@type'];
    if (typeof type !== 'string' || !(type in SCHEMA)) {
      out.push(`${at}: @type ${JSON.stringify(type)} is not one this check knows`);
      return;
    }
    if ('@id' in node) {
      if (typeof node['@id'] !== 'string' || !/^https:\/\//.test(node['@id'])) out.push(`${at}: @id ${JSON.stringify(node['@id'])} is not an https:// URL`);
      else if (ids.has(node['@id'])) out.push(`${at}: @id ${node['@id']} is defined twice`);
      else ids.set(node['@id'], type);
    }
    const props = SCHEMA[type];
    for (const [k, v] of Object.entries(node)) {
      if (k === '@type' || k === '@id') continue;
      if (k.startsWith('@')) {
        out.push(`${at}: ${k} is not expected`);
        continue;
      }
      if (!Object.hasOwn(props, k)) {
        out.push(`${at}: ${type} has no property ${k} on schema.org`);
        continue;
      }
      const values = Array.isArray(v) ? v : [v];
      if (values.length === 0) out.push(`${at}.${k}: an empty list`);
      values.forEach((x, i) => {
        const p = Array.isArray(v) ? `${at}.${k}[${i}]` : `${at}.${k}`;
        const why = valueProblem(x, props[k], p, visit, refs);
        if (why) out.push(`${p}: ${why}`);
      });
    }
  };
  graph.forEach((node, i) => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) out.push(`@graph[${i}] is not a node`);
    else visit(node, `@graph[${i}]`);
  });
  for (const [at, id, allowed] of refs) {
    if (!ids.has(id)) out.push(`${at}: refers to ${id}, which is not in the graph`);
    else if (!allowed.includes(ids.get(id))) out.push(`${at}: refers to a ${ids.get(id)}, not ${allowed.join(' or ')}`);
  }
  return out;
}

function valueProblem(x, allowed, at, visit, refs) {
  const types = allowed.filter((t) => t in SCHEMA);
  if (isRef(x)) {
    if (!types.length) return `a reference where ${allowed.join(' or ')} is expected`;
    refs.push([at, x['@id'], types]);
    return null;
  }
  if (x && typeof x === 'object') {
    if (!types.length) return `an object where ${allowed.join(' or ')} is expected`;
    if (!types.includes(x['@type'])) return `a ${x['@type']} where ${types.join(' or ')} is expected`;
    visit(x, at);
    return null;
  }
  for (const t of allowed) {
    if (t === TEXT && typeof x === 'string' && x.trim() !== '') return null;
    if (t === URL && typeof x === 'string' && /^https:\/\/[^\s]+$/.test(x)) return null;
    if (t === NUMBER && typeof x === 'number' && Number.isFinite(x)) return null;
    if (t === INTEGER && Number.isInteger(x)) return null;
    if (t === DATE && typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x)) return null;
    if (t in ENUMS && typeof x === 'string' && ENUMS[t].some((m) => x === `https://schema.org/${m}`)) return null;
  }
  return `${JSON.stringify(x)} is not ${allowed.join(' or ')}`;
}
