import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(
  new URL('../landing/blog/best-pph-software-small-bookies.html', import.meta.url),
  'utf8'
);

assert.match(html, /flat-rate pick-tracking and bankroll tool/);
assert.equal(html.includes('flat-rate sportsbook manager'), false);

for (const href of ['/vs/payperhead', '/vs/perhead-cr', '/vs/realbookies', '/vs/price-per-player', '/vs/ace-per-head']) {
  assert.equal(html.includes(`href="${href}"`), true, href);
  assert.equal(html.includes(`${href}.html`), false, href);
}

assert.match(html, /switch from pay per head/);
assert.match(html, /Compare Booki vs your current PPH/);
assert.match(html, /Booki vs PayPerHead\.com/);
const compareAt = html.indexOf('Compare Booki vs your current PPH');
const faqAt = html.indexOf('Frequently Asked Questions');
assert.equal(compareAt > 0 && compareAt < faqAt, true);

assert.match(html, /Ready to ditch per-head billing\?/);
assert.match(html, /Stay on PPH if you need casino, racebook, a call center, or a branded sportsbook site\./);
const proButtons = html.match(/Start Pro &mdash; \$49\.99\/month/g) || [];
assert.equal(proButtons.length >= 2, true);
assert.equal(html.includes('Get Started Free'), false);
assert.match(html, /href="\.\.\/dashboard\/\?mode=signup"[^>]*>Start Pro &mdash; \$49\.99\/month/);

assert.match(html, /rel="canonical" href="https:\/\/bookisports\.com\/blog\/best-pph-software-small-bookies"/);
assert.match(html, /property="og:url" content="https:\/\/bookisports\.com\/blog\/best-pph-software-small-bookies"/);
assert.match(html, /"datePublished": "2026-03-06"/);
assert.match(html, /"dateModified": "2026-12-16"/);
assert.match(html, /"@type": "FAQPage"/);

assert.match(html, /<title>7 Best PPH Bookie Software Options for Small Books \(2026\) — Booki<\/title>/);
assert.match(html, /<h1>7 Best PPH Bookie Software Options for Small Books \(2026\)<\/h1>/);
assert.match(html, /Updated December 2026/);
assert.match(html, /Rates checked December 2026/);
assert.equal(html.includes('BookieVault'), false);
assert.equal(html.includes('tamper'), false);
assert.equal(html.includes('SHA-256'), false);
assert.match(html, /Append-only ledger/);
assert.match(html, /a couple of clicks/);
assert.match(html, /<td>Booki<\/td>[\s\S]*?<td>No<\/td>/);
assert.match(html, /href="\/pph-software-alternative"/);
assert.match(html, /class="blog-table-wrap"/);
assert.match(html, /Swipe sideways to see all columns/);

console.log('blog-pph-links: passed');
