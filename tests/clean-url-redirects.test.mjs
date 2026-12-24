import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'path';

const rules = [
  ['/pph-software-alternative.html', '/pph-software-alternative'],
  ['/vs/perhead-cr.html', '/vs/perhead-cr'],
  ['/vs/realbookies.html', '/vs/realbookies'],
  ['/vs/price-per-player.html', '/vs/price-per-player'],
  ['/vs/ace-per-head.html', '/vs/ace-per-head'],
  ['/vs/payperhead.html', '/vs/payperhead'],
];

const toml = fs.readFileSync(new URL('../landing/netlify.toml', import.meta.url), 'utf8');
for (const [from, to] of rules) {
  const block = toml.slice(toml.indexOf(`from = "${from}"`));
  assert.equal(block.startsWith(`from = "${from}"`), true, from);
  assert.match(block.slice(0, 180), new RegExp(`to = "${to.replace(/\//g, '\\/')}"`));
  assert.match(block.slice(0, 180), /status = 301/);
  assert.match(block.slice(0, 220), /force = true/);
  const file = from.replace(/^\//, '');
  assert.equal(fs.existsSync(new URL('../landing/' + file, import.meta.url)), true, file);
}

const canonicalCleanup = [
  ['/index.html', '/'],
  ['/blog/index.html', '/blog/'],
  ['/help/index.html', '/help/'],
  ['/about.html', '/about'],
  ['/features.html', '/features'],
  ['/privacy.html', '/privacy'],
  ['/terms.html', '/terms'],
  ['/invite.html', '/invite'],
  ['/bookie-ledger-software.html', '/bookie-ledger-software'],
  ['/how-to-run-your-own-sportsbook.html', '/how-to-run-your-own-sportsbook'],
  ['/blog/best-bookie-software-small-books.html', '/blog/best-bookie-software-small-books'],
  ['/blog/best-pph-software-small-bookies.html', '/blog/best-pph-software-small-bookies'],
  ['/blog/common-mistakes-independent-organizers.html', '/blog/common-mistakes-independent-organizers'],
  ['/blog/how-organizers-track-weekly-settlements.html', '/blog/how-organizers-track-weekly-settlements'],
  ['/blog/how-to-be-a-bookie-for-friends.html', '/blog/how-to-be-a-bookie-for-friends'],
  ['/blog/how-we-built-booki.html', '/blog/how-we-built-booki'],
  ['/blog/pay-per-head-pricing-breakdown.html', '/blog/pay-per-head-pricing-breakdown'],
  ['/blog/pph-vs-manual-ledger-systems.html', '/blog/pph-vs-manual-ledger-systems'],
  ['/blog/spreadsheet-template-tracking-picks.html', '/blog/spreadsheet-template-tracking-picks'],
  ['/blog/wagerlab-vs-booki.html', '/blog/wagerlab-vs-booki'],
  ['/blog/price-per-head-software-features.html', '/blog/price-per-head-software-features'],
  ['/help/credit-and-win-limits.html', '/help/credit-and-win-limits'],
  ['/help/free-vs-pro.html', '/help/free-vs-pro'],
  ['/help/how-odds-work.html', '/help/how-odds-work'],
  ['/help/how-picks-are-graded.html', '/help/how-picks-are-graded'],
  ['/help/how-to-run-your-group.html', '/help/how-to-run-your-group'],
  ['/help/settling-up.html', '/help/settling-up'],
];
for (const [from, to] of canonicalCleanup) {
  const block = toml.slice(toml.indexOf(`from = "${from}"`));
  assert.equal(block.startsWith(`from = "${from}"`), true, from);
  assert.match(block.slice(0, 220), new RegExp(`to = "${to.replace(/[\\/]/g, '\\$&')}"`));
  assert.match(block.slice(0, 220), /status = 301/);
  assert.match(block.slice(0, 260), /force = true/);
  assert.equal(fs.existsSync(new URL('../landing/' + from.replace(/^\//, ''), import.meta.url)), true, from);
}

const bowlRedirects = [
  ['/cfb-bowl-pool.html', '/cfb-bowl-pool'],
  ['/bowl-pool', '/cfb-bowl-pool'],
  ['/cfp-bowl-pool', '/cfb-bowl-pool'],
];
for (const [from, to] of bowlRedirects) {
  const block = toml.slice(toml.indexOf(`from = "${from}"`));
  assert.equal(block.startsWith(`from = "${from}"`), true, from);
  assert.match(block.slice(0, 160), new RegExp(`to = "${to}"`));
  assert.match(block.slice(0, 180), /status = 301/);
  assert.match(block.slice(0, 220), /force = true/);
}
assert.equal(fs.existsSync(new URL('../landing/cfb-bowl-pool.html', import.meta.url)), true);

const root = fs.readFileSync(new URL('../netlify.toml', import.meta.url), 'utf8');
assert.equal(root.includes('pph-software-alternative.html'), false);

function walk(dir, acc = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, acc);
    else if (name.endsWith('.html') || name.endsWith('.xml') || name.endsWith('.txt')) acc.push(p);
  }
  return acc;
}

const needles = rules.map(([from]) => from.slice(1));
for (const file of walk('landing')) {
  if (file.endsWith('netlify.toml')) continue;
  const text = fs.readFileSync(file, 'utf8');
  for (const needle of needles) {
    assert.equal(text.includes(needle), false, `${file} still links ${needle}`);
  }
}

console.log('clean-url-redirects: passed');
