import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = new URL('..', import.meta.url);
const read = (rel) => fs.readFileSync(new URL(rel, root), 'utf8');

const masters = {
  'r2-03-16x9.webp': 114992,
  'r2-03-9x16.webp': 117662,
  'r2-03-og.webp': 116536,
  'r2-04-16x9.webp': 116692,
  'r2-04-9x16.webp': 115858,
  'r2-04-og.webp': 118210,
  'r2-05-16x9.webp': 118856,
  'r2-05-9x16.webp': 115608,
  'r2-05-og.webp': 108736,
  'r2-06-16x9.webp': 113848,
  'r2-06-9x16.webp': 118944,
  'r2-06-og.webp': 111984,
};

const limit = 120 * 1024;
const assetDir = new URL('./landing/assets/brand-2027/', root);
assert.equal(Object.keys(masters).length, 12);
for (const [name, bytes] of Object.entries(masters)) {
  const file = new URL(name, assetDir);
  assert.equal(fs.existsSync(file), true, name);
  const size = fs.statSync(file).size;
  assert.equal(size, bytes, `${name} was re-encoded`);
  assert.equal(size <= limit, true, `${name} is ${size} bytes`);
}

const page = read('./landing/brand-2027.html');
const css = read('./landing/brand-2027.css');
assert.match(page, /<meta\s+name="robots"\s+content="noindex,nofollow">/);
assert.match(page, /href="brand-2027\.css"/);
assert.match(page, /assets\/logo-booki-blk\.svg/);

const textureImgs = [...page.matchAll(/<img\b[^>]*brand-2027\/r2-[^>]*>/g)].map((match) => match[0]);
assert.equal(textureImgs.length, 12);
const eager = textureImgs.filter((tag) => !tag.includes('loading="lazy"'));
assert.equal(eager.length, 1, 'one texture is eager');
assert.match(eager[0], /r2-06-16x9\.webp/);
for (const tag of textureImgs) {
  assert.match(tag, /width="\d+"/, tag);
  assert.match(tag, /height="\d+"/, tag);
}

const toml = read('./landing/netlify.toml');
const hidden = toml.slice(toml.indexOf('from = "/_brand-2027"'));
assert.equal(hidden.startsWith('from = "/_brand-2027"'), true);
assert.match(hidden.slice(0, 220), /to = "\/brand-2027\.html"/);
assert.match(hidden.slice(0, 220), /status = 200/);
const headerAt = toml.indexOf('for = "/_brand-2027"');
assert.equal(headerAt > 0, true);
assert.match(toml.slice(headerAt, headerAt + 180), /X-Robots-Tag = "noindex, nofollow"/);
assert.equal(toml.includes('for = "/_brand-2027/*"'), false);

for (const rel of ['./landing/sitemap.xml', './landing/llms.txt']) {
  const text = read(rel).toLowerCase();
  assert.equal(text.includes('brand-2027'), false, rel);
  assert.equal(text.includes('/_brand-2027'), false, rel);
}

function walk(dir, acc = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) walk(full, acc);
    else if (/\.(html|css|js|xml|txt)$/.test(name)) acc.push(full);
  }
  return acc;
}

const landing = walk(new URL('./landing/', root).pathname);
const skip = new Set([
  path.normalize(new URL('./landing/brand-2027.html', root).pathname),
  path.normalize(new URL('./landing/brand-2027.css', root).pathname),
]);
for (const file of landing) {
  if (skip.has(path.normalize(file))) continue;
  const text = fs.readFileSync(file, 'utf8');
  assert.equal(text.includes('brand-2027.css'), false, file);
  assert.equal(text.includes('brand-2027.html'), false, file);
  assert.equal(text.includes('/_brand-2027'), false, file);
  assert.equal(text.includes('assets/brand-2027/'), false, file);
}

assert.equal(read('./landing/styles.css').includes('--b27-'), false);
assert.equal(css.includes('body.v2'), false);
assert.doesNotMatch(css, /(^|\n)\s*body\s*\{/);
assert.doesNotMatch(css, /(^|\n)\s*button\s*\{/);

assert.match(css, /\.b27-bg-glow\s*\{[^}]*r2-06-16x9\.webp/);
assert.match(css, /\.b27-bg-flutes\s*\{[^}]*r2-05-16x9\.webp/);
assert.match(css, /\.b27-bg-folds\s*\{[^}]*r2-04-16x9\.webp/);
assert.match(css, /\.b27-bg-iridescent\s*\{[^}]*r2-03-16x9\.webp/);
assert.match(css, /r2-06-9x16\.webp/);
assert.match(css, /r2-05-9x16\.webp/);
assert.match(css, /r2-04-9x16\.webp/);
assert.match(css, /r2-03-9x16\.webp/);
assert.match(css, /background-size:\s*cover/);
assert.match(css, /--b27-base:\s*#0A0A12/i);
assert.match(css, /--b27-card:\s*#11131D/i);
assert.match(css, /--b27-card-raised:\s*#1A1C29/i);

const banned = [
  ['stand', 'ings'].join(''),
  ['Mon', 'day'].join(''),
  ['no credit card', ' required'].join(''),
  ['backdrop-', 'filter'].join(''),
];
for (const file of [page, css]) {
  const lower = file.toLowerCase();
  for (const phrase of banned) {
    assert.equal(lower.includes(phrase.toLowerCase()), false, phrase);
  }
}

console.log('brand-2027: passed');
