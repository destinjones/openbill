// Browser checks for the static pages (src/build/drugpage.js, src/site/site.css): what text and
// numbers cannot say, on the pages the stage 4 review found wrong (docs/DECISIONS.md, decision 99).
// How many sheets of paper a drug page prints on, the size of its links on a phone, and whether its
// chart's figures can be read there. The pages are rendered here from data/drugs.json, as
// tools/site.mjs renders them, into a temporary folder, and opened from file:// URLs.

import { test, expect } from '@playwright/test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { buildModel, renderDrugPage, renderAzIndexPage, renderClassIndexPage, renderLetterPage, SHOWCASE, SITE_CSP } from '../../src/build/drugpage.js';
import { FONT_DIR, fontFiles } from '../../tools/site.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

test.describe('the static pages', () => {
  // The two phones: page.pdf() is Chromium's alone, and the rest is layout, the same in both themes.
  test.skip(({ isMobile, colorScheme }) => !(isMobile && colorScheme === 'light'), 'checked once in each engine, at 360px');
  // One worker, in order: the pages' model is worked out once for the three tests.
  test.describe.configure({ mode: 'default' });

  let tmp;
  let model;
  let azIndex; // the first index rendered works out every product's facts: up to a minute on a busy machine

  test.beforeAll(() => {
    test.setTimeout(240_000);
    model = buildModel(JSON.parse(readFileSync(path.join(ROOT, 'data/drugs.json'), 'utf8')));
    azIndex = renderAzIndexPage(model);
    tmp = mkdtempSync(path.join(os.tmpdir(), 'openbill-static-'));
    mkdirSync(path.join(tmp, 'assets/fonts'), { recursive: true });
    cpSync(path.join(ROOT, 'src/site/site.css'), path.join(tmp, 'assets/site.css'));
    for (const f of fontFiles()) cpSync(path.join(ROOT, FONT_DIR, f), path.join(tmp, 'assets/fonts', f));
  });

  test.afterAll(() => {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  });

  /** Opens a rendered page ({ file, html }) from the folder. */
  async function show(page, r) {
    const f = path.join(tmp, r.file);
    mkdirSync(path.dirname(f), { recursive: true });
    writeFileSync(f, r.html);
    const problems = [];
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text());
    });
    await page.goto(pathToFileURL(f).href);
    expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')).toBe(SITE_CSP);
    expect(problems, r.file).toEqual([]);
  }

  const drug = (name) => (model.byName.has(name) ? renderDrugPage(model, model.byName.get(name)) : null);

  // BEH-1: ten sources in one column pushed the build line of 1,140 sheets onto a second page.
  test('printed on Letter paper, a drug page is one sheet, the stand-in amount and its ten sources included', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'page.pdf() is Chromium only');
    const names = ['ALBUTEROL HFA 90 MCG INHALER', 'ADVAIR HFA 115-21 MCG INHALER', 'ACETAMINOPHEN 160 MG/5 ML LIQ', SHOWCASE.drug].filter((n) => model.byName.has(n));
    expect(names.length, 'the showcase at least is in the data (decision 55)').toBeGreaterThan(0);
    for (const name of names) {
      await show(page, drug(name));
      await page.emulateMedia({ media: 'print' });
      const sheet = page.locator('.footer-sources');
      expect(await sheet.locator('li').count(), name).toBeGreaterThan(6);
      const pdf = await page.pdf({ format: 'Letter', preferCSSPageSize: true });
      expect((pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length, `${name}: sheets of paper`).toBe(1);
      await page.emulateMedia({ media: null });
    }
  });

  // BEH-3: the A–Z index's letters were 44px tall and 7 to 15px wide.
  test('every link that stands alone is at least 44 by 44 CSS px at 360px, the A–Z index’s letters too, and nothing scrolls sideways', async ({ page }) => {
    const pages = [azIndex, renderClassIndexPage(model), renderLetterPage(model, model.letterOrder.at(-1)), drug(SHOWCASE.drug), drug('ALBUTEROL HFA 90 MCG INHALER')].filter(Boolean);
    for (const r of pages) {
      await show(page, r);
      const small = await page.evaluate(() => {
        const out = [];
        for (const el of document.querySelectorAll('a, button, summary, input, select')) {
          const b = el.getBoundingClientRect();
          if (!b.width && !b.height) continue;
          // A link inside a sentence is as tall as its line (WCAG 2.2, 2.5.8, the inline exception).
          if (el.tagName === 'A' && el.closest('p, li.prose-li, td:not(.num), dd') && !el.closest('nav, .link-list, .jump, .letters, .crumbs, .card-cta, .footer-links, .compare')) continue;
          if (b.height < 43.99 || b.width < 43.99) out.push(`${el.className || el.tagName} "${el.textContent.trim().slice(0, 30)}" ${b.width.toFixed(0)}x${b.height.toFixed(0)}`);
        }
        return out;
      });
      expect(small, r.file).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${r.file}: sideways`).toBeLessThanOrEqual(0);
    }
    await show(page, azIndex);
    expect(await page.locator('.link-list a').count(), 'a link for each letter at least').toBeGreaterThanOrEqual(model.letterOrder.length);
  });

  // BEH-4: the chart's own text shrank with the drawing, to 7px on a phone.
  test('the weekly chart’s highest and lowest figures are the page’s own text, 12px or more at 360px, and the drawing holds none', async ({ page }) => {
    let r = null;
    for (const name of ['ACARBOSE 25 MG TABLET', ...model.products.map((p) => p.name)]) {
      r = drug(name);
      if (r && r.html.includes('class="weekly-chart"')) break;
      r = null;
    }
    test.skip(!r, 'no product has a weekly chart in this data (decision 55)');
    await show(page, r);
    const chart = page.locator('figure.weekly');
    await expect(chart.locator('svg.weekly-chart')).toHaveCount(1);
    await expect(chart.locator('svg text')).toHaveCount(0);
    const edges = chart.locator('.weekly-edge');
    await expect(edges).toHaveCount(2);
    await expect(edges.nth(0)).toHaveText(/^Highest: \$[\d,.]+$/);
    await expect(edges.nth(1)).toHaveText(/^Lowest: \$[\d,.]+$/);
    for (const px of await edges.evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize)))) expect(px).toBeGreaterThanOrEqual(12);
    const [hi, svg, lo] = [await edges.nth(0).boundingBox(), await chart.locator('svg').boundingBox(), await edges.nth(1).boundingBox()];
    expect(hi.y + hi.height, 'the highest above the drawing').toBeLessThanOrEqual(svg.y + 1);
    expect(lo.y, 'the lowest under it').toBeGreaterThanOrEqual(svg.y + svg.height - 1);
    // A screen reader hears both in the drawing's own label, once.
    const label = await chart.locator('svg').getAttribute('aria-label');
    for (const e of await edges.allTextContents()) expect(label).toContain(e.split(': ')[1]);
    for (const h of await edges.evaluateAll((els) => els.map((e) => e.getAttribute('aria-hidden')))) expect(h).toBe('true');
  });
});
