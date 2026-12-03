// Decision 78: over a network the page reads its data block as the block arrives (in Chromium), and
// the card it shows is the card it shows when it reads the block whole, as it does wherever reading
// early is not possible or goes wrong. The page is served here in pieces, 20 ms apart, so the
// parser hands the block over a piece at a time.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FILE = path.join(ROOT, 'openbill.html');
const PIECE = 64 * 1024;

/** A server that sends openbill.html PIECE bytes at a time, 20 ms apart. */
async function trickle() {
  const html = readFileSync(FILE);
  const server = http.createServer(async (req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    for (let at = 0; at < html.length; at += PIECE) {
      if (!res.write(html.subarray(at, at + PIECE))) await new Promise((r) => res.once('drain', r));
      await new Promise((r) => setTimeout(r, 20));
    }
    res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** Loads the page and returns its card, its title, the read path it took and any page errors. */
async function load(page, url) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(url);
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  const got = await page.evaluate(() => ({
    card: document.getElementById('card').innerHTML,
    title: document.title,
    streamed: JSON.parse(document.documentElement.dataset.timings).streamed,
  }));
  return { ...got, errors };
}

// The first DecompressionStream the page makes (the one that reads the block as it arrives) gets
// one byte of its third piece changed, as a damaged or interrupted read would.
function damageTheEarlyRead() {
  const Real = window.DecompressionStream;
  let first = true;
  window.DecompressionStream = function (format) {
    const stream = new Real(format);
    if (!first) return stream;
    first = false;
    const writer = stream.writable.getWriter();
    const write = writer.write.bind(writer);
    let n = 0;
    writer.write = (chunk) => write(n++ === 2 ? chunk.map((b, i) => (i === 0 ? b ^ 1 : b)) : chunk);
    stream.writable.getWriter = () => writer;
    return stream;
  };
}

// The first DecompressionStream the page asks for cannot be made, so it reads the block whole.
function noEarlyRead() {
  const Real = window.DecompressionStream;
  let first = true;
  window.DecompressionStream = function (format) {
    if (first) {
      first = false;
      throw new TypeError('not this time');
    }
    return new Real(format);
  };
}

/** The page read whole: served the same way, with the early read ruled out. */
async function readWhole(browser, url) {
  const context = await browser.newContext();
  await context.addInitScript(noEarlyRead);
  return load(await context.newPage(), url);
}

test('the card read as the block arrives is the card read whole', async ({ browser, browserName }) => {
  test.setTimeout(120_000);
  const server = await trickle();
  try {
    const early = await load(await (await browser.newContext()).newPage(), server.url);
    const whole = await readWhole(browser, server.url);
    if (browserName === 'chromium') expect(early.streamed, 'Chromium reads the block as it arrives').toBe(true);
    expect(whole.streamed).toBe(false);
    expect(early.errors).toEqual([]);
    expect(whole.errors).toEqual([]);
    expect(early.title).toBe(whole.title);
    expect(early.card).toBe(whole.card);
  } finally {
    server.close();
  }
});

test('a damaged early read is set aside, and the block is read whole', async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'the early read is Chromium’s; elsewhere the block is read whole already');
  test.setTimeout(120_000);
  const server = await trickle();
  try {
    const context = await browser.newContext();
    await context.addInitScript(damageTheEarlyRead);
    const damaged = await load(await context.newPage(), server.url);
    const whole = await readWhole(browser, server.url);
    expect(damaged.streamed).toBe(false);
    expect(damaged.errors).toEqual([]);
    expect(damaged.card).toBe(whole.card);
  } finally {
    server.close();
  }
});
