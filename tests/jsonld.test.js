// The JSON-LD shape check (tests/schemaorg.js) itself: it passes a sound graph and names each fault
// the pages once had or could have (SITE-04, decision 97).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ldProblems, SCHEMA, ENUMS } from './schemaorg.js';

const PAGE = 'https://example.org/drug/x/';
const sound = () => ({
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebPage',
      '@id': PAGE,
      url: PAGE,
      name: 'X 10 MG TABLET: $3.71 average invoice price for 30 tablets',
      description: 'X 10 MG TABLET: $3.71 for 30 tablets. Medicare’s price is not your price.',
      inLanguage: 'en',
      isPartOf: { '@type': 'WebSite', '@id': 'https://example.org/#website', name: 'OpenBill', url: 'https://example.org/' },
      breadcrumb: { '@id': `${PAGE}#breadcrumb` },
      dateModified: '2026-12-09',
      mainEntity: { '@id': `${PAGE}#drug` },
      mentions: [
        { '@type': 'DrugCost', costCurrency: 'USD', costPerUnit: 0.12366, drugUnit: 'EA', costOrigin: 'CMS NADAC, file 2026-12-02' },
        { '@type': 'DrugCost', costCurrency: 'USD', costPerUnit: '<$0.01', drugUnit: 'ML', costOrigin: 'Part B', costCategory: 'https://schema.org/ReimbursementCap' },
      ],
    },
    { '@type': 'BreadcrumbList', '@id': `${PAGE}#breadcrumb`, itemListElement: [{ '@type': 'ListItem', position: 1, name: 'OpenBill', item: 'https://example.org/' }] },
    {
      '@type': 'Drug',
      '@id': `${PAGE}#drug`,
      name: 'X 10 MG TABLET',
      url: PAGE,
      nonProprietaryName: 'x',
      drugClass: [{ '@type': 'DrugClass', name: 'Y', url: 'https://example.org/class/y/' }],
      prescriptionStatus: 'https://schema.org/OTC',
      code: [{ '@type': 'MedicalCode', codeValue: '12345-6789-01', codingSystem: 'NDC' }],
    },
    { '@type': 'FAQPage', '@id': `${PAGE}#faq`, mainEntity: [{ '@type': 'Question', name: 'Why?', acceptedAnswer: { '@type': 'Answer', text: 'Because.' } }] },
  ],
});

test('ldProblems: a sound graph has none', () => {
  assert.deepEqual(ldProblems(sound()), []);
});

test('ldProblems: Drug.cost, the property schema.org does not have, is named', () => {
  const doc = sound();
  doc['@graph'][2].cost = doc['@graph'][0].mentions;
  assert.deepEqual(ldProblems(doc), ['@graph[2]: Drug has no property cost on schema.org']);
});

test('ldProblems: an unknown type, a wrong value type, an enumeration without its URL', () => {
  const doc = sound();
  doc['@graph'].push({ '@type': 'Offer', price: 3.71 });
  doc['@graph'][0].mentions[1].costCategory = 'ReimbursementCap';
  doc['@graph'][1].itemListElement[0].position = '1';
  doc['@graph'][0].dateModified = '9 December 2026';
  assert.deepEqual(ldProblems(doc).sort(), [
    '@graph[0].dateModified: "9 December 2026" is not Date',
    '@graph[0].mentions[1].costCategory: "ReimbursementCap" is not DrugCostCategory',
    '@graph[1].itemListElement[0].position: "1" is not Integer',
    '@graph[4]: @type "Offer" is not one this check knows',
  ]);
});

test('ldProblems: a reference must name a node of an allowed type in the same graph', () => {
  const doc = sound();
  doc['@graph'][0].mainEntity = { '@id': `${PAGE}#nothing` };
  doc['@graph'][0].breadcrumb = { '@id': `${PAGE}#drug` };
  assert.deepEqual(ldProblems(doc).sort(), [
    '@graph[0].breadcrumb: refers to a Drug, not BreadcrumbList',
    `@graph[0].mainEntity: refers to ${PAGE}#nothing, which is not in the graph`,
  ]);
});

test('ldProblems: an @id defined twice, a nested object of the wrong type, a missing @context', () => {
  const doc = sound();
  doc['@graph'][3]['@id'] = `${PAGE}#drug`;
  doc['@graph'][0].isPartOf = { '@type': 'Drug', name: 'Z' };
  delete doc['@context'];
  assert.deepEqual(ldProblems(doc).sort(), [
    '@context is not https://schema.org',
    `@graph[0].isPartOf: a Drug where WebSite is expected`,
    `@graph[3]: @id ${PAGE}#drug is defined twice`,
  ]);
});

test('the check knows only schema.org names, and its enumerations are schema.org members', () => {
  for (const [type, props] of Object.entries(SCHEMA)) {
    assert.match(type, /^[A-Z][A-Za-z]+$/);
    for (const [k, range] of Object.entries(props)) {
      assert.match(k, /^[a-z][A-Za-z]+$/, `${type}.${k}`);
      for (const t of range) assert.ok(['Text', 'URL', 'Number', 'Integer', 'Date'].includes(t) || t in SCHEMA || t in ENUMS, `${type}.${k}: ${t}`);
    }
  }
  assert.ok(!('cost' in SCHEMA.Drug), 'schema.org has no Drug.cost');
});
