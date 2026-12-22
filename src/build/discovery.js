// How search engines find the site (SITE-02, decision 97): robots.txt with the sitemap, and the files
// Google Search Console and Bing Webmaster Tools read to verify who owns the site. Pure: no fs, no
// clock; tools/site.mjs writes what these return.
//
// The verification tokens are the owner's to supply. Until they are set below, no verification file
// is written. A token is not a secret: each engine reads it from the public site.

/**
 * The owner's tokens, as each engine gives them:
 * - google: the part between "google" and ".html" of the file Search Console offers for an
 *   HTML-file verification (Settings, Ownership verification, HTML file), for the URL-prefix
 *   property of the site's address. The file is written as google<token>.html.
 * - bing: the value inside <user>…</user> of the BingSiteAuth.xml file Bing Webmaster Tools offers.
 * Empty: no file. The owner has not supplied either (decision 97).
 */
export const VERIFICATION = Object.freeze({ google: '', bing: '' });

const GOOGLE_TOKEN = /^[A-Za-z0-9_-]{8,64}$/;
const BING_TOKEN = /^[A-Za-z0-9]{16,64}$/;

/**
 * The verification files for the tokens that are set: [{ file, text }], in a fixed order. A token
 * that is set but not of the engine's shape stops the build rather than publishing a file that
 * cannot verify anything.
 * @param {{ google?: string, bing?: string }} tokens
 * @returns {{ file: string, text: string }[]}
 */
export function verificationFiles(tokens = VERIFICATION) {
  const out = [];
  const google = String((tokens && tokens.google) || '').trim();
  const bing = String((tokens && tokens.bing) || '').trim();
  if (google) {
    if (!GOOGLE_TOKEN.test(google)) throw new Error(`discovery: the Google token ${JSON.stringify(google)} is not the part of google<token>.html Search Console gives`);
    // The file's whole content is this one line, as Search Console gives it.
    out.push({ file: `google${google}.html`, text: `google-site-verification: google${google}.html` });
  }
  if (bing) {
    if (!BING_TOKEN.test(bing)) throw new Error(`discovery: the Bing token ${JSON.stringify(bing)} is not the value Bing Webmaster Tools gives`);
    out.push({ file: 'BingSiteAuth.xml', text: `<?xml version="1.0"?>\n<users>\n\t<user>${bing}</user>\n</users>\n` });
  }
  return out;
}

/**
 * robots.txt for the host the site is on, naming the sitemap. A crawler reads robots.txt only at a
 * host's root, so `atRoot` says whether the site itself is there: a project site such as
 * https://destinjones.github.io/openbill/ is not, and its robots.txt belongs to the host's user site
 * (the repository <user>.github.io), which tools/site.mjs --robots prints for the owner to add.
 * @param {string} siteUrl the site's address, ending in "/"
 * @returns {{ atRoot: boolean, host: string, text: string }}
 */
export function robotsTxt(siteUrl) {
  const u = new URL(siteUrl);
  if (u.protocol !== 'https:' || !u.pathname.endsWith('/') || u.search || u.hash) throw new Error(`discovery: ${siteUrl} is not an https:// site address ending in /`);
  const atRoot = u.pathname === '/';
  const text = [
    `# robots.txt for ${u.host}${atRoot ? '' : `, written for OpenBill at ${u.pathname}`}`,
    '# Every path may be crawled. OpenBill lists its pages in its sitemap.',
    'User-agent: *',
    'Disallow:',
    '',
    `Sitemap: ${u.origin}${u.pathname}sitemap.xml`,
    '',
  ].join('\n');
  return { atRoot, host: u.host, text };
}
