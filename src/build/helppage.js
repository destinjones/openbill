// The help page, help/index.html (feature N6, decision 79): every official route in
// src/core/help.js, with its sentences, its published limits (each a record with its state, its
// year and its source line), its phone numbers and its links. Every drug page links here, and so
// does the footer of every static page. tools/site.mjs writes it on every deploy.
//
// DOM-free and pure, like drugpage.js, whose page parts it shares: no fs, no clock, no network.
// Stale chips are judged on the date the site's data last changed (model.dataDate), as the drug
// pages' stale notes are, so the same commit always gives the same bytes. The page has no script
// at all, not even a JSON-LD block, and links only to core's government hosts (isHelpHost).

import { html, joinHtml, link, chip, provTexts, headHtml, masthead, footer, crumbs, page, ogImagePath } from './drugpage.js';
import { helpView, isHelpHost, HELP_INTRO, HELP_RETRIEVED } from '../core/help.js';
import { NOT_YOUR_PRICE, say } from '../core/words.js';
import { SITE_URL, APP_NAME } from '../core/config.js';

/** The help page sits one folder below the site root. */
const UP = '../';

export const HELP_PATH = 'help/';

/**
 * The page's title and meta description (each under its cap: 70 and 160 characters). They say
 * "help you pay", never "lower": the Payment Plan, one of the routes, does not lower a cost, as
 * Medicare.gov and the route itself say, and SHIP counseling lowers no price (review C2).
 */
export const HELP_TITLE = `Help paying for a drug: official routes | ${APP_NAME}`;
export const HELP_META = 'Government programs that may help you pay for a drug: Extra Help, Part D limits, the Payment Plan, SHIP counseling and Medicaid, each with its source.';

function govLink(url, text) {
  if (!isHelpHost(url)) throw new Error(`helppage: refusing a link off the government hosts: ${JSON.stringify(url)}`);
  return link(url, text, ' rel="noopener"');
}

function telLink(tel, text) {
  if (!/^(?:\+1\d{10}|\d{3})$/.test(String(tel))) throw new Error(`helppage: refusing a phone link ${JSON.stringify(tel)}`);
  return html`<a class="tel" href="tel:${tel}">${text}</a>`;
}

function staleChip(stale) {
  return stale ? html` <span class="chip chip-stale">stale</span>` : '';
}

function tableHtml(t) {
  const records = t.rows.flatMap((r) => r.cells.map((c) => c.record));
  return html`<table class="compare help-table">
<caption>${t.caption} ${chip(t.state)}${staleChip(t.stale)}</caption>
<thead><tr><td></td>${joinHtml(
    t.cols.map((c) => html`<th scope="col">${c.label}${staleChip(c.stale)}</th>`),
    '',
  )}</tr></thead>
<tbody>${joinHtml(
    t.rows.map((r) => html`<tr><th scope="row">${r.label}</th>${joinHtml(r.cells.map((c) => html`<td class="num" data-help="${c.id}">${c.text}</td>`), '')}</tr>`),
    '\n',
  )}</tbody>
</table>
${joinHtml(
    provTexts(records).map((t2) => html`<p class="prov mono" data-prov="help">${t2}</p>`),
    '\n',
  )}`;
}

function routeHtml(r) {
  const notes = r.notes.map((n) => (n === NOT_YOUR_PRICE ? html`<p class="not-yours"><strong>${n}</strong></p>` : html`<p class="why">${n}</p>`));
  const phones = r.phones.map((p) => html`<p class="help-phone">${p.lead} ${telLink(p.tel, p.number)}${p.tty ? html`, TTY ${telLink(p.ttyTel, p.tty)}` : ''}.</p>`);
  return html`<section class="prose help-route" id="${r.id}" aria-labelledby="h-${r.id}">
<h2 id="h-${r.id}">${r.name}</h2>
${joinHtml(
    r.lines.map((l) => html`<p>${l}</p>`),
    '\n',
  )}
${r.table ? tableHtml(r.table) : ''}
${joinHtml(notes, '\n')}
${joinHtml(phones, '\n')}
<ul class="link-list">${joinHtml(
    r.links.map((l) => html`<li>${govLink(l.url, l.text)}</li>`),
    '',
  )}</ul>
<p class="prov mono">Read on ${r.source.site}, “${r.source.title}”, on ${HELP_RETRIEVED}.</p>
</section>`;
}

/**
 * The help page: help/index.html.
 * @param {object} model drugpage.js buildModel()
 * @returns {{ path: string, file: string, html: string, title: string, description: string, view: object }}
 */
export function renderHelpPage(model) {
  const view = helpView(model.dataDate, { page: true });
  const canonical = `${SITE_URL}${HELP_PATH}`;
  const crumbList = [
    { name: APP_NAME, href: UP, url: SITE_URL },
    { name: 'Help paying for a drug', href: '', url: canonical },
  ];
  const body = html`<a class="skip" href="#main">Skip to the routes</a>
${masthead(model, UP)}
${crumbs(crumbList)}
<main id="main">
<h1 class="page-title">Help paying for a drug</h1>
<p class="lede">${HELP_INTRO} No figure here is a price for any drug.</p>
<p>Every sentence, limit and phone number below was read on the government page it links to, on ${HELP_RETRIEVED}. Limits change each January; a year that has passed by ${model.dataDate}, the date this site’s data last changed, is marked stale.</p>
${joinHtml(view.routes.map(routeHtml), '\n')}
<section class="prose" aria-labelledby="h-not">
<h2 id="h-not">What this page leaves out</h2>
<p>Only government pages and the national SHIP locator are linked. ${APP_NAME} does not check whether you qualify for anything, asks for nothing about you, and links to no company, card or sales page.</p>
</section>
</main>
${footer(model, UP)}`;
  const head = headHtml({
    title: HELP_TITLE,
    description: HELP_META,
    canonical,
    ogImage: `${SITE_URL}${ogImagePath('site')}`,
    ogAlt: say('press.og_alt'),
    up: UP,
  });
  return {
    path: HELP_PATH,
    file: `${HELP_PATH}index.html`,
    html: page({ head: head.s, body: body.s, ld: '' }),
    title: HELP_TITLE,
    description: HELP_META,
    view,
  };
}
