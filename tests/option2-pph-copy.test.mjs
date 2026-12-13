import assert from 'node:assert/strict';
import fs from 'node:fs';

const pages = [
  'landing/index.html',
  'landing/features.html',
  'landing/pph-software-alternative.html',
  'landing/vs/payperhead.html',
  'landing/vs/perhead-cr.html',
  'landing/vs/realbookies.html',
  'landing/vs/price-per-player.html',
  'landing/vs/ace-per-head.html',
];

for (const file of pages) {
  const html = fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  assert.equal(/standings/i.test(html), false, file + ' standings');
  assert.equal(/monday/i.test(html), false, file + ' Monday settle-up');
  assert.equal(/no credit card required/i.test(html), false, file + ' credit card');
  assert.match(html, /logo-booki-blk\.svg/, file + ' logo');
  assert.match(html, /alt="Booki"/, file + ' alt');
}

const home = fs.readFileSync(new URL('../landing/index.html', import.meta.url), 'utf8');
assert.match(home, /Player Ledger/);
assert.match(home, /Running Balances/);
assert.match(home, /Set credit limits/);
assert.match(home, /Players join/);
assert.match(home, /Booki grades\. Balances track\./);
assert.match(home, /<s>\$5–\$10<\/s>/);
assert.equal(home.includes('$10–$20'), false);
assert.equal(home.includes('$10-$20'), false);
assert.match(home, /href="dashboard\/\?mode=signup"/);
assert.match(home, /src="\/cta-params\.js"/);
const seasonAt = home.indexOf('class="v2-season"');
const closerAt = home.indexOf('class="v2-closer"');
assert.equal(seasonAt > closerAt, true);

const features = fs.readFileSync(new URL('../landing/features.html', import.meta.url), 'utf8');
assert.match(features, /Flat-rate PPH software for organizers\./);
assert.match(features, /Lines across popular sports\./);
assert.match(features, /href="\/cfb-bowl-pool"/);
assert.match(features, /rel="canonical" href="https:\/\/bookisports\.com\/features\.html"/);
assert.match(features, /Settle up anytime/);

const pph = fs.readFileSync(new URL('../landing/pph-software-alternative.html', import.meta.url), 'utf8');
assert.match(pph, /Start Pro &mdash; \$49\.99\/month/);
assert.match(pph, /\$5–\$10/);
assert.match(pph, /Grading &amp; balances/);
assert.equal(pph.includes('live standings'), false);
assert.match(pph, /rel="canonical" href="https:\/\/bookisports\.com\/pph-software-alternative"/);

for (const file of pages.filter((name) => name.includes('/vs/'))) {
  const html = fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  assert.match(html, /Start Pro &mdash; \$49\.99\/month/, file);
}

console.log('option2-pph-copy: passed');
