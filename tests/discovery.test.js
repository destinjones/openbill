// How search engines find the site (SITE-02, decision 97): robots.txt where a crawler reads it, and
// the verification files only for the tokens the owner sets.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VERIFICATION, verificationFiles, robotsTxt } from '../src/build/discovery.js';
import { SITE_URL } from '../src/core/config.js';

test('no verification token is set, so no verification file is written (the owner supplies them)', () => {
  assert.deepEqual({ ...VERIFICATION }, { google: '', bing: '' });
  assert.ok(Object.isFrozen(VERIFICATION));
  assert.deepEqual(verificationFiles(), []);
  assert.deepEqual(verificationFiles({ google: '  ', bing: '' }), []);
});

test('a token writes the file each engine asks for, with the content it gives', () => {
  assert.deepEqual(verificationFiles({ google: '1a2b3c4d5e6f7a8b', bing: '0123456789ABCDEF0123456789ABCDEF' }), [
    { file: 'google1a2b3c4d5e6f7a8b.html', text: 'google-site-verification: google1a2b3c4d5e6f7a8b.html' },
    { file: 'BingSiteAuth.xml', text: '<?xml version="1.0"?>\n<users>\n\t<user>0123456789ABCDEF0123456789ABCDEF</user>\n</users>\n' },
  ]);
  // A token of the wrong shape stops the build: never a file that names a path or breaks the XML.
  for (const google of ['../x', 'a b', 'short', '<script>', 'google1a2b3c4d.html/x']) assert.throws(() => verificationFiles({ google }), /Google token/, google);
  for (const bing of ['</user><x>', 'abc', 'a-b-c-d-e-f-g-h-i-j']) assert.throws(() => verificationFiles({ bing }), /Bing token/, bing);
});

test('robots.txt: written at a host root only; the project site prints the one for its host', () => {
  const site = robotsTxt(SITE_URL);
  assert.equal(site.atRoot, false, `${SITE_URL} is a folder of its host`);
  assert.equal(site.host, new URL(SITE_URL).host);
  assert.match(site.text, /^User-agent: \*\nDisallow:\n$/m);
  assert.ok(site.text.endsWith(`\nSitemap: ${SITE_URL}sitemap.xml\n`));
  const root = robotsTxt('https://example.org/');
  assert.equal(root.atRoot, true);
  assert.ok(root.text.includes('Sitemap: https://example.org/sitemap.xml'));
  for (const bad of ['http://example.org/', 'https://example.org/x', 'https://example.org/?a=1']) assert.throws(() => robotsTxt(bad), /site address/, bad);
});
