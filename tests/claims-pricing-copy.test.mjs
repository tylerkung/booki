import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'dashboard' || entry.name === 'admin' || entry.name === 'design') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else if (entry.name.endsWith('.html')) acc.push(full);
  }
  return acc;
}

function decode(html) {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&amp;/g, '&')
    .replace(/&rsquo;/g, '’')
    .replace(/&lsquo;/g, '‘')
    .replace(/&ldquo;/g, '“')
    .replace(/&rdquo;/g, '”')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function jsonLdBlocks(html) {
  const blocks = [];
  const re = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
  let match;
  while ((match = re.exec(html))) blocks.push(match[1]);
  return blocks;
}

function faqEntries(html, file) {
  const faqs = [];
  for (const block of jsonLdBlocks(html)) {
    let data;
    try {
      data = JSON.parse(block);
    } catch (error) {
      assert.fail(`${file} JSON-LD did not parse: ${error.message}`);
    }
    const nodes = [];
    const visit = (node) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach(visit);
        return;
      }
      nodes.push(node);
      if (node['@graph']) visit(node['@graph']);
    };
    visit(data);
    for (const node of nodes) {
      if (node['@type'] !== 'FAQPage' || !Array.isArray(node.mainEntity)) continue;
      for (const question of node.mainEntity) {
        faqs.push({
          name: question.name,
          text: question.acceptedAnswer.text,
        });
      }
    }
  }
  return faqs;
}

function visibleFaqs(html) {
  const found = [];
  const summaryRe = /<summary>([^<]+)<\/summary>\s*<p>([\s\S]*?)<\/p>/g;
  const headingRe = /<h3>([^<]+)<\/h3>\s*<p>([\s\S]*?)<\/p>/g;
  let match;
  while ((match = summaryRe.exec(html))) {
    found.push({ name: decode(match[1]), text: decode(match[2]) });
  }
  while ((match = headingRe.exec(html))) {
    found.push({ name: decode(match[1]), text: decode(match[2]) });
  }
  return found;
}

const mondayAllow = new Set([
  'landing/blog/spreadsheet-template-tracking-picks.html',
  'landing/blog/how-we-built-booki.html',
  'landing/blog/how-to-be-a-bookie-for-friends.html',
  'landing/blog/how-organizers-track-weekly-settlements.html',
  'landing/blog/common-mistakes-independent-organizers.html',
  'landing/how-to-run-your-own-sportsbook.html',
  'landing/help/credit-and-win-limits.html',
  'landing/cfb-bowl-pool.html',
]);

const claimBan = /tamper|one[- ]tap|immutable|immutab|cryptograph|impossible to alter|dispute-proof|single tap|single action/i;
const htmlFiles = walk(path.join(root, 'landing'));

for (const file of htmlFiles) {
  const rel = path.relative(root, file);
  const html = fs.readFileSync(file, 'utf8');
  assert.equal(claimBan.test(html), false, rel + ' overclaim');
  assert.equal(/standings/i.test(html), false, rel + ' standings');
  assert.equal(/no credit card required/i.test(html), false, rel + ' credit card');
  if (!mondayAllow.has(rel)) {
    assert.equal(/monday/i.test(html), false, rel + ' Monday');
  }
  assert.equal(/frosted|backdrop-filter|glassmorphism/i.test(html), false, rel + ' frosted panel');

  const faqs = faqEntries(html, rel);
  const byName = new Map(faqs.map((item) => [item.name, decode(item.text)]));
  for (const visible of visibleFaqs(html)) {
    if (!byName.has(visible.name)) continue;
    assert.equal(visible.text, byName.get(visible.name), rel + ' FAQ sync: ' + visible.name);
  }
}

const ledger = read('landing/bookie-ledger-software.html');
assert.match(ledger, /Append-only ledger: entries can't be edited or deleted through the app, and corrections are added as new entries\./);
assert.equal(ledger.includes('SHA-256'), false);
assert.match(ledger, /"name": "Can ledger entries be edited or deleted\?"/);
assert.match(ledger, /<h3>Append-Only Ledger<\/h3>/);
assert.match(ledger, /<h3>A Clear Record for Disputes<\/h3>/);
assert.match(ledger, /payments happen directly between organizer and members, off Booki/);
assert.match(ledger, /See each member's record, win rate, net P&amp;L and pick history; Pro adds a sport-by-sport breakdown\./);
assert.match(ledger, /href="dashboard\/\?mode=signup"/);
assert.match(ledger, /rel="canonical" href="https:\/\/bookisports\.com\/bookie-ledger-software"/);

const home = read('landing/index.html');
const whatIs = 'Booki is a pick tracking platform with built-in odds integration, automated grading, and settlement reconciliation for friend groups and private leagues. It replaces spreadsheets and group chats with auto-imported odds from major sportsbooks, real-time line movement updates, parlay tracking, and an append-only ledger. Organizers invite members, set credit limits and win limits, and the system handles bankroll management automatically.';
assert.equal(home.split(whatIs).length - 1, 2);
assert.match(home, /<s>\$5–\$10<\/s>/);
const hero = home.slice(home.indexOf('<section class="v2-hero">'), home.indexOf('</section>', home.indexOf('<section class="v2-hero">')));
assert.match(hero, /Modern flat-rate PPH software\./);
assert.equal(hero.includes('append-only'), false);
assert.equal(hero.includes('$1–$9'), false);

const features = read('landing/features.html');
assert.match(features, /<h1 class="v2-page-h">Flat-rate PPH software for organizers\.<\/h1>/);
assert.match(features, /content="Booki Features — Automated grading, real-time odds integration, append-only ledger, parlay tracking, and bankroll management for private sports groups\."/);

const about = read('landing/about.html');
assert.match(about, /advertising \$1 to \$9 per head per week/);
assert.match(about, /Log a settle-up in a couple of clicks and balances update instantly\. Payments happen directly between organizer and members, off Booki\./);
assert.equal(about.includes('$10/head/week'), false);
assert.equal((about.match(/no credit card required/ig) || []).length, 0);
assert.equal((home.match(/no credit card required/ig) || []).length, 0);

function walkAll(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkAll(full, acc);
    else if (entry.name.endsWith('.html')) acc.push(full);
  }
  return acc;
}

const creditCardHits = [];
for (const file of walkAll(path.join(root, 'landing'))) {
  const html = fs.readFileSync(file, 'utf8');
  const count = (html.match(/no credit card required/ig) || []).length;
  if (count > 0) creditCardHits.push(path.relative(root, file) + ' (' + count + ')');
}
assert.deepEqual(creditCardHits, []);

const shaSentence = 'Every ledger entry is linked to the one before it with a SHA-256 hash';
const shaAllow = new Set([
  'landing/blog/best-pph-software-small-bookies.html',
  'landing/blog/cheapest-pay-per-head-small-groups.html',
]);
const shaHits = [];
for (const file of walkAll(path.join(root, 'landing'))) {
  const rel = path.relative(root, file);
  if (shaAllow.has(rel)) continue;
  const html = fs.readFileSync(file, 'utf8');
  if (html.includes(shaSentence) || html.includes('SHA-256')) shaHits.push(rel);
}
assert.deepEqual(shaHits, []);

const built = read('landing/blog/how-we-built-booki.html');
assert.match(built, /Append-only ledger: entries can't be edited or deleted through the app, and corrections are added as new entries\./);
assert.equal(built.includes('SHA-256'), false);
assert.equal(read('landing/about.html').includes('SHA-256'), false);

const perhead = read('landing/vs/perhead-cr.html');
assert.match(perhead, /<title>PerHead\.CR Alternative \(2026\): \$7 Per Head vs \$49\.99 Flat \| Booki<\/title>/);
assert.match(perhead, /Settlement reconciliation, append-only ledger/);
assert.match(perhead, /the cheaper structure is a flat ledger\. Start Pro/);

const price = read('landing/vs/price-per-player.html');
assert.match(price, /<title>Price Per Player Alternative \(2026\): Per Head vs \$49\.99 Flat \| Booki<\/title>/);
assert.match(price, /Bookie\.Software lists \$1 per active player, and at \$1 a head a group with 11 or fewer active players a week pays less than Booki Pro\./);

const realbookies = read('landing/vs/realbookies.html');
assert.match(realbookies, /<title>RealBookies Alternative \(2026\): \$9 Per Head vs \$49\.99 Flat \| Booki<\/title>/);

const breakdown = read('landing/blog/pay-per-head-pricing-breakdown.html');
assert.match(breakdown, /<td>Published range<\/td><td>\$1–\$9 per head, per week<\/td>/);
assert.match(breakdown, /\$7 is a common advertised per-head rate; some providers advertise lower \(Bookie\.Software lists \$1 per active player, AcePerHead "as low as \$3\/head"\)\./);
assert.match(breakdown, /At the \$7 and \$10 rates in this table, then, there is no realistic group size at which per-head billing is the cheaper structure\./);
assert.match(breakdown, /Bookie\.Software lists \$1 per active player \(checked December 2026\)/);
assert.equal(breakdown.includes('cheapest advertised per-head rate'), false);
assert.equal(breakdown.includes('Industry standard'), false);
assert.match(breakdown, /At \$7 per head per week, per-head pricing is only cheaper/);

const blogIndex = read('landing/blog/index.html');
assert.match(blogIndex, /\$1–\$9\/member\/week/);
assert.match(blogIndex, /Get Started Free/);
assert.equal(blogIndex.includes('$5–$10'), false);

const bestPph = read('landing/blog/best-pph-software-small-bookies.html');
assert.match(bestPph, /"name": "Can I switch from PPH to flat-rate software without losing members\?"/);
assert.match(bestPph, /"name": "How many members do I need before PPH software makes sense\?"/);
assert.match(bestPph, /<h3>Can I switch from PPH to flat-rate software without losing members\?<\/h3>/);
assert.match(bestPph, /<h3>How many members do I need before PPH software makes sense\?<\/h3>/);
assert.match(bestPph, /7 Best PPH Bookie Software Options for Small Books \(2026\)/);

const readNext = read('landing/blog/price-per-head-software-features.html');
assert.match(readNext, /<h3 class="blog-card-title">7 Best PPH Bookie Software Options for Small Books \(2026\)<\/h3>/);
assert.equal(readNext.includes('7 Best PPH Software Options for Small Bookies (2026 Guide)'), false);

const welcome = read('landing/email-welcome.html');
const standard = read('landing/email-standard.html');
const apology = read('landing/email-apology.html');
const welcomeFn = read('supabase/functions/send_welcome_email/index.ts');
const followupFn = read('supabase/functions/send_followup_email/index.ts');
for (const [name, source] of [
  ['email-welcome', welcome],
  ['email-standard', standard],
  ['email-apology', apology],
  ['send_welcome_email', welcomeFn],
  ['send_followup_email', followupFn],
]) {
  assert.match(source, /a couple of clicks/, name);
  assert.equal(/one[- ]tap/i.test(source), false, name);
}

const ledgerFaqs = faqEntries(ledger, 'bookie-ledger-software');
assert.equal(ledgerFaqs.some((item) => item.name === 'Can ledger entries be edited or deleted?'), true);
const sportsbookFaqs = faqEntries(read('landing/how-to-run-your-own-sportsbook.html'), 'how-to-run');
assert.equal(sportsbookFaqs.some((item) => item.text.includes("entries can't be edited or deleted through the app")), true);
const homeFaqs = faqEntries(home, 'index');
assert.equal(homeFaqs.find((item) => item.name === 'What is Booki?').text, whatIs);

console.log('claims-pricing-copy: passed');
