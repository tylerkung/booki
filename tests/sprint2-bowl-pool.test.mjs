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

const home = fs.readFileSync(new URL('../landing/index.html', import.meta.url), 'utf8');
const heroStart = home.indexOf('<section class="v2-hero">');
const heroEnd = home.indexOf('</section>', heroStart);
const hero = home.slice(heroStart, heroEnd);
assert.match(hero, /<h1 class="v2-display">Be The House\.<\/h1>/);
assert.match(hero, /<p class="v2-hero-sub">Modern flat-rate PPH software\.<\/p>/);
assert.match(hero, /<p class="v2-lede">Set player credit limits\. Booki auto-grades picks and tracks balances\. Settle up anytime\.<\/p>/);
assert.match(hero, /href="dashboard\/\?mode=signup" class="btn-primary">Get Started Free/);
assert.equal(hero.includes('v2-fine'), false);
assert.equal(hero.includes('v2-season'), false);
assert.equal(hero.includes('Every bet, every line, and every limit'), false);
const seasonAt = home.indexOf('class="v2-season"');
const closerAt = home.indexOf('class="v2-closer"');
assert.equal(seasonAt > closerAt, true);
assert.match(home, /Bowl season runs through the CFP title game on January 25\. <a href="\/cfb-bowl-pool">Run your group's bowl pool/);
assert.match(home, /class="v2-comply">Booki is pick-tracking software, not a sportsbook\. No money moves through Booki\. Organizers settle off-platform\./);
assert.match(home, /Flat-rate PPH software for your group\./);
assert.match(home, /Every bet, every line, every settle-up\. One board for your whole group\./);
assert.match(home, /<title>Booki — Be The House\.<\/title>/);
assert.match(home, /href="dashboard\/\?mode=signup" class="btn-primary">Get Started Free/);
assert.match(home, /src="\/invite-handoff\.js"/);
assert.match(home, /src="\/cta-params\.js"/);
assert.equal(home.includes('Track Picks Like a Pro'), false);

const help = fs.readFileSync(new URL('../landing/help/free-vs-pro.html', import.meta.url), 'utf8');
assert.match(help, /\$49\.99 per month/);
assert.equal(help.includes('$59.99'), false);
assert.equal(/App Store/i.test(help), false);

console.log('sprint2-bowl-pool: passed');
