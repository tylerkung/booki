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
const heroStart = home.indexOf('<section class="v2-hero">');
const heroEnd = home.indexOf('</section>', heroStart);
const hero = home.slice(heroStart, heroEnd);
const oddsButtons = hero.match(/<button type="button" class="pg-odds-btn" aria-pressed="false"/g) || [];
assert.equal(oddsButtons.length, 18);
assert.equal((hero.match(/aria-pressed="false"/g) || []).length, 18);
assert.match(home, /querySelectorAll\('\.v2-product-board \.pg-odds-btn'\)/);
assert.match(home, /setAttribute\('aria-pressed', pressed \? 'false' : 'true'\)/);
assert.match(home, /classList\.toggle\('pg-odds-active', !pressed\)/);
assert.equal(home.includes('Sunday Board'), false);
assert.equal(home.includes('Sample snapshot'), false);
assert.equal(home.includes('DraftKings lines · Dec 11, 2026 · picks lock at kickoff'), false);
assert.match(home, /Player Ledger/);
assert.match(home, /Running Balances/);
assert.match(home, /Set credit limits/);
assert.match(home, /Players join/);
assert.match(home, /Booki grades\. Balances track\./);
assert.match(home, /<s>\$5–\$10<\/s>/);
assert.match(home, /parlay tracking, and an append-only ledger\./);
assert.match(home, /append-only ledger — reducing disputes/);
assert.equal(/tamper/i.test(home), false);
assert.equal(home.includes('$10–$20'), false);
assert.equal(home.includes('$10-$20'), false);
assert.match(home, /href="dashboard\/\?mode=signup"/);
assert.match(home, /src="\/cta-params\.js"/);
const seasonAt = home.indexOf('class="v2-season"');
const closerAt = home.indexOf('class="v2-closer"');
assert.equal(seasonAt > closerAt, true);

const features = fs.readFileSync(new URL('../landing/features.html', import.meta.url), 'utf8');
assert.match(features, /Flat-rate PPH software for organizers\./);
assert.match(features, /append-only ledger, parlay tracking/);
assert.equal(/tamper/i.test(features), false);
assert.match(features, /Lines across popular sports\./);
assert.match(features, /href="\/cfb-bowl-pool"/);
assert.match(features, /rel="canonical" href="https:\/\/bookisports\.com\/features"/);
assert.match(features, /Settle up anytime/);

const pph = fs.readFileSync(new URL('../landing/pph-software-alternative.html', import.meta.url), 'utf8');
assert.match(pph, /Start Pro &mdash; \$49\.99\/month/);
assert.match(pph, /\$1–\$9/);
assert.equal(pph.includes('$5–$10'), false);
assert.equal(pph.includes('$5-$10'), false);
assert.match(pph, /Published per-head rates checked in December 2026 run from \$1 to \$9 per active player per week/);
assert.match(pph, /Grading &amp; balances/);
assert.equal(pph.includes('live standings'), false);
assert.match(pph, /rel="canonical" href="https:\/\/bookisports\.com\/pph-software-alternative"/);

for (const file of pages.filter((name) => name.includes('/vs/'))) {
  const html = fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  assert.match(html, /Start Pro &mdash; \$49\.99\/month/, file);
}

const payperhead = fs.readFileSync(new URL('../landing/vs/payperhead.html', import.meta.url), 'utf8');
assert.match(payperhead, /<title>Booki vs PayPerHead\.com \(2026\): \$6–\$9 Per Head vs \$49\.99<\/title>/);
assert.equal(payperhead.includes('$8–$10'), false);
assert.equal(payperhead.includes('$8-$10'), false);
assert.match(payperhead, /Core \$6\/head, Advanced \$9\/head/);
assert.match(payperhead, /append-only ledger/);
assert.equal(/tamper/i.test(payperhead), false);

const ace = fs.readFileSync(new URL('../landing/vs/ace-per-head.html', import.meta.url), 'utf8');
assert.match(ace, /<title>AcePerHead Alternative \(2026\): \$3\/Head vs \$49\.99 Flat \| Booki<\/title>/);
assert.match(ace, /Bookie\.Software lists \$1 per active player/);
assert.match(ace, /append-only ledger/);
assert.equal(/tamper/i.test(ace), false);
assert.match(ace, /<h1>Booki vs Ace Per Head: A \$3 Per Head Rate Is Still Per Head<\/h1>/);
assert.match(ace, /even against Ace's advertised \$3 floor/);
assert.equal(ace.includes('lowest advertised head rate'), false);
assert.equal(ace.includes('The Cheapest Per Head Is Still Per Head'), false);

const pricePerPlayer = fs.readFileSync(new URL('../landing/vs/price-per-player.html', import.meta.url), 'utf8');
assert.equal(/or less/i.test(pricePerPlayer), false);
assert.match(pricePerPlayer, /\$7 per active player per week/);
assert.match(pricePerPlayer, /at \$1 a head a group with 11 or fewer active players a week pays less than Booki Pro/);
assert.equal(pricePerPlayer.includes('no realistic friend-group size'), false);
assert.match(pricePerPlayer, /append-only ledger/);
assert.equal(/tamper/i.test(pricePerPlayer), false);
assert.match(pricePerPlayer, /<title>Price Per Player Alternative \(2026\): Per Head vs \$49\.99 Flat \| Booki<\/title>/);

const realbookies = fs.readFileSync(new URL('../landing/vs/realbookies.html', import.meta.url), 'utf8');
assert.match(realbookies, /Limited-Time Offer/);
assert.match(realbookies, /Expires Sept 8th 2024/);
assert.match(realbookies, /as shown Dec 2026/);
assert.match(realbookies, /append-only ledger/);
assert.equal(/tamper/i.test(realbookies), false);
assert.match(realbookies, /<title>RealBookies Alternative \(2026\):/);

console.log('option2-pph-copy: passed');
