// Decision 78: over a network the page reads its data block as the block arrives, and the card it
// shows is the card it shows when it reads the block whole, as it does wherever reading early is not
// possible or goes wrong. The page is served here in pieces, 20 ms apart, so the parser hands the
// block over a piece at a time. Chromium reads early at this pacing, and so did Playwright 1.63's
// WebKit on Windows on 2026-12-02 (review LT-1); the tests of the fallback run in every engine whose
// plain load reads early, and are skipped, with the reason, where it does not.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FILE = path.join(ROOT, 'openbill.html');
const PIECE = 64 * 1024;

// A context a test opens itself outlives the test: the worker's browser keeps it, with its page
// and the whole data unpacked, for every test that worker runs next. Each test here opens two or
// three, so they are closed when it ends; left open, later WebKit tests on the worker ran out of
// time.
const opened = [];
async function newContext(browser) {
  const context = await browser.newContext();
  opened.push(context);
  return context;
}
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((context) => context.close()));
});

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

// The first DecompressionStream the page makes gets the last piece of its output changed in a way
// that keeps its length and leaves it valid UTF-8 and JSON: one digit near the end goes up by one
// ("1/35" becomes "1/36"). Only finishRead()'s sha256 comparison can tell (review CT-1).
function alterTheEarlyRead() {
  const Real = window.DecompressionStream;
  let first = true;
  window.__altered = null;
  window.DecompressionStream = function (format) {
    const stream = new Real(format);
    if (!first) return stream;
    first = false;
    let held = null;
    const t = new TransformStream({
      transform(chunk, c) {
        if (held) c.enqueue(held);
        held = chunk;
      },
      flush(c) {
        if (!held) return;
        const b = held.slice();
        for (let i = b.length - 1; i > 0; i--) {
          if (b[i] >= 0x31 && b[i] <= 0x38 && b[i - 1] >= 0x30 && b[i - 1] <= 0x39) {
            window.__altered = { at: i, from: String.fromCharCode(b[i]) };
            b[i] += 1;
            break;
          }
        }
        c.enqueue(b);
      },
    });
    return { writable: stream.writable, readable: stream.readable.pipeThrough(t) };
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
  const context = await newContext(browser);
  await context.addInitScript(noEarlyRead);
  return load(await context.newPage(), url);
}

/** Skips the test unless a plain load in this engine reads the block as it arrives at this pacing. */
async function needsEarlyRead(browser, url) {
  const plain = await load(await (await newContext(browser)).newPage(), url);
  test.skip(!plain.streamed, 'this engine read the block whole at this pacing, so there is no early read to set aside');
}

test('the card read as the block arrives is the card read whole', async ({ browser, browserName }) => {
  test.setTimeout(120_000);
  const server = await trickle();
  try {
    const early = await load(await (await newContext(browser)).newPage(), server.url);
    const whole = await readWhole(browser, server.url);
    if (browserName === 'chromium') expect(early.streamed, 'Chromium reads the block as it arrives').toBe(true);
    else console.log(`[${browserName}] read the block as it arrived: ${early.streamed}`);
    expect(whole.streamed).toBe(false);
    expect(early.errors).toEqual([]);
    expect(whole.errors).toEqual([]);
    expect(early.title).toBe(whole.title);
    expect(early.card).toBe(whole.card);
  } finally {
    server.close();
  }
});

test('a damaged early read is set aside, and the block is read whole', async ({ browser }) => {
  test.setTimeout(180_000);
  const server = await trickle();
  try {
    await needsEarlyRead(browser, server.url);
    const context = await newContext(browser);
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

// Review CT-1: the bit flip above usually makes the inflater fail, so the sha256 check was never
// reached. Here the early read inflates cleanly to bytes of the right length that are not the
// block's; the page must still set it aside.
test('an early read that inflates to other bytes of the same length is set aside', async ({ browser }) => {
  test.setTimeout(180_000);
  const server = await trickle();
  try {
    await needsEarlyRead(browser, server.url);
    const context = await newContext(browser);
    await context.addInitScript(alterTheEarlyRead);
    const page = await context.newPage();
    const altered = await load(page, server.url);
    const changed = await page.evaluate(() => window.__altered);
    const whole = await readWhole(browser, server.url);
    expect(changed, 'a digit near the end of the early read was changed').not.toBeNull();
    expect(altered.errors).toEqual([]);
    expect(altered.streamed, 'a doc that does not match the block is never used').toBe(false);
    expect(altered.card).toBe(whole.card);
  } finally {
    server.close();
  }
});
