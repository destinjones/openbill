// Project constants shared by the page, the methodology page and the issue links.

export const REPO_URL = 'https://github.com/destinjones/openbill';
export const APP_NAME = 'OpenBill';

/** The live website (GitHub Pages, deployed from main); canonical URLs start here. Ends in "/". */
export const SITE_URL = 'https://destinjones.github.io/openbill/';

/**
 * How to cite OpenBill: the CITATION.cff fields that "Use this number" puts in a footnote, an APA
 * reference and a BibTeX entry (N8, decision 87). CITATION.cff stays the source; tests/citation.test.js
 * holds these equal to it. doi is the all-versions DOI, which resolves to the newest release.
 */
export const CITATION = Object.freeze({
  title: 'OpenBill',
  authors: Object.freeze([Object.freeze({ given: 'Destin', family: 'Jones' })]),
  version: '0.1.0',
  released: '2026-10-18',
  doi: '10.5281/zenodo.23457871',
});

/**
 * The website's offline helper and its web app manifest (J21, decision 90): files at the site's root
 * that tools/site.mjs writes and the page asks for on the website only, never from a file.
 */
export const OFFLINE_WORKER = 'sw.js';
export const MANIFEST_FILE = 'manifest.webmanifest';
