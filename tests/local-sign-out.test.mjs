import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const landing = fileURLToPath(new URL('../landing/', import.meta.url));

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'squares') continue;
      out.push(...walk(full));
    }
    else if (/\.(js|mjs|cjs|html)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function signOutCalls(source) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const found = [];
  const re = /signOut\s*\(/g;
  let match;
  while ((match = re.exec(code))) {
    let depth = 1;
    let i = match.index + match[0].length;
    while (i < source.length && depth > 0) {
      const ch = source[i++];
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
    }
    found.push({ file: '', text: source.slice(match.index, i) });
  }
  return found;
}

const calls = [];
for (const file of walk(landing)) {
  const source = fs.readFileSync(file, 'utf8');
  for (const call of signOutCalls(source)) {
    calls.push({ file: path.relative(landing, file), text: call.text });
  }
}

assert.equal(calls.length, 1, `expected 1 signOut call, found ${calls.map((c) => c.file + ' ' + c.text).join(', ')}`);
assert.equal(calls[0].file, path.join('dashboard', 'local-sign-out.js'));
assert.match(calls[0].text, /scope:\s*'local'/);

const dash = fs.readFileSync(path.join(landing, 'dashboard', 'dashboard.js'), 'utf8');
assert.equal((dash.match(/await this\.leaveThisBrowser\(\)/g) || []).length, 4);
assert.equal(dash.includes('signOut('), false);
assert.equal(dash.includes('if (!session) window.location.href'), false);
assert.match(dash, /this\.signingOut = true/);
assert.match(dash, /BookiLocalSignOut\.authChangeRedirects\(session, this\.signingOut\)/);
assert.match(dash, /async logout\(\) \{\s*this\.unsubscribeFromRealtime\(\);\s*await this\.leaveThisBrowser\(\);\s*\}/);

const index = fs.readFileSync(path.join(landing, 'dashboard', 'index.html'), 'utf8');
const signOutScript = index.indexOf('src="local-sign-out.js"');
const dashScript = index.indexOf('src="dashboard.js"');
assert.ok(signOutScript > 0 && signOutScript < dashScript);

for (const rel of ['admin/admin.js', 'dashboard/login.html']) {
  const source = fs.readFileSync(path.join(landing, rel), 'utf8');
  assert.equal(signOutCalls(source).length, 0, rel);
  assert.equal(source.includes("if (!session) window.location.href"), false, rel);
}

const sandbox = {
  window: {},
  globalThis: {},
  setTimeout,
  clearTimeout,
  Promise,
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.runInNewContext(
  fs.readFileSync(path.join(landing, 'dashboard', 'local-sign-out.js'), 'utf8'),
  sandbox,
);
const api = sandbox.BookiLocalSignOut;

assert.equal(api.authChangeRedirects(null, true), false);
assert.equal(api.authChangeRedirects(null, false), true);
assert.equal(api.authChangeRedirects({ access_token: 'x' }, false), false);
assert.equal(api.DEFAULT_TIMEOUT_MS, 3000);

function memoryStorage(seed) {
  const data = new Map(Object.entries(seed || {}));
  return {
    get length() { return data.size; },
    key(i) { return Array.from(data.keys())[i]; },
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
    removeItem(key) { data.delete(key); },
  };
}

function locationSink() {
  const events = [];
  return {
    events,
    location: {
      _href: '',
      set href(value) {
        events.push('redirect');
        this._href = value;
      },
      get href() { return this._href; },
    },
  };
}

const ordered = locationSink();
const seen = [];
await api.signOutThenRedirect({
  auth: {
    signOut(args) {
      seen.push(args);
      ordered.events.push('signOut-start');
      return new Promise((resolve) => {
        setTimeout(() => {
          ordered.events.push('signOut-done');
          resolve({ error: null });
        }, 40);
      });
    },
  },
  storage: memoryStorage({ 'sb-ref-auth-token': 'keep-until-client-clears' }),
  location: ordered.location,
  timeoutMs: 500,
});
assert.equal(seen.length, 1);
assert.equal(seen[0].scope, 'local');
assert.deepEqual(ordered.events, ['signOut-start', 'signOut-done', 'redirect']);
assert.equal(ordered.location.href, 'login.html');

const timedOut = locationSink();
const storage = memoryStorage({
  'sb-vstfauqufwpdytmvjyfz-auth-token': 'session',
  'sb-vstfauqufwpdytmvjyfz-auth-token-code-verifier': 'verifier',
  other: 'leave',
});
let redirectedEarly = false;
const hung = api.signOutThenRedirect({
  auth: {
    signOut() {
      return new Promise(() => {});
    },
  },
  storage,
  location: {
    set href(value) {
      redirectedEarly = timedOut.events.includes('signOut-done');
      timedOut.events.push('redirect');
      timedOut.location._href = value;
    },
    get href() { return timedOut.location._href; },
  },
  timeoutMs: 30,
});
await new Promise((resolve) => setTimeout(resolve, 10));
assert.equal(timedOut.events.includes('redirect'), false);
await hung;
assert.equal(redirectedEarly, false);
assert.deepEqual(timedOut.events, ['redirect']);
assert.equal(timedOut.location._href, 'login.html');
assert.equal(storage.getItem('sb-vstfauqufwpdytmvjyfz-auth-token'), null);
assert.equal(storage.getItem('sb-vstfauqufwpdytmvjyfz-auth-token-code-verifier'), null);
assert.equal(storage.getItem('other'), 'leave');

const failed = locationSink();
const failedStorage = memoryStorage({ 'sb-ref-auth-token': 'session' });
await api.signOutThenRedirect({
  auth: {
    signOut() {
      return Promise.reject(new Error('network'));
    },
  },
  storage: failedStorage,
  location: failed.location,
  timeoutMs: 500,
});
assert.equal(failed.location.href, 'login.html');
assert.equal(failedStorage.getItem('sb-ref-auth-token'), null);
