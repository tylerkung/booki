import assert from 'node:assert/strict';
import fs from 'node:fs';

const page = fs.readFileSync(new URL('../landing/cfb-bowl-pool.html', import.meta.url), 'utf8');

assert.match(page, /rel="canonical" href="https:\/\/bookisports\.com\/cfb-bowl-pool"/);
assert.match(page, /property="og:url" content="https:\/\/bookisports\.com\/cfb-bowl-pool"/);
assert.match(page, /href="\/dashboard\/\?mode=signup" class="btn-primary">Start Pro &mdash; \$49\.99\/month/);
assert.match(page, /href="\/dashboard\/\?mode=signup" class="btn-secondary">Free for up to 3 members/);
assert.match(page, /src="\/invite-handoff\.js"/);
assert.match(page, /src="\/cta-params\.js"/);
assert.match(page, /Not a sportsbook/);
assert.match(page, /Booki never holds money/);
assert.equal(/Booki is a sportsbook/i.test(page), false);
assert.equal(/Booki takes bets/i.test(page), false);
assert.equal(page.includes('cfb-bowl-pool.html'), false);
assert.equal(page.includes('$59.99'), false);
assert.equal(page.includes('App Store'), false);

const linked = [
  'landing/features.html',
  'landing/about.html',
  'landing/blog/how-we-built-booki.html',
  'landing/blog/spreadsheet-template-tracking-picks.html',
  'landing/blog/how-to-be-a-bookie-for-friends.html',
  'landing/sitemap.xml',
  'landing/llms.txt',
];
for (const file of linked) {
  const text = fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  assert.equal(text.includes('/cfb-bowl-pool'), true, file);
  assert.equal(text.includes('cfb-bowl-pool.html'), false, file);
}

const untouched = [
  'landing/pph-software-alternative.html',
  'landing/vs/payperhead.html',
  'landing/vs/perhead-cr.html',
  'landing/vs/realbookies.html',
  'landing/vs/price-per-player.html',
  'landing/vs/ace-per-head.html',
];
for (const file of untouched) {
  const text = fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  assert.equal(text.includes('/cfb-bowl-pool'), false, file);
  assert.equal(text.includes('bowl-pool'), false, file);
}

console.log('sprint2-bowl-pool: passed');
