import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const sandbox = { window: {} };
vm.runInNewContext(
  fs.readFileSync(new URL('../landing/dashboard/join-nudge.js', import.meta.url), 'utf8'),
  sandbox
);
const api = sandbox.window.BookiJoinNudge;
const sentence = 'You are invited to join our group on Booki. Use your invite to get started.';

assert.equal(api.message([]), sentence);
assert.equal(api.message([{ email: 'a@b.com', invite_code: 'SECRET' }]), sentence);
assert.equal(
  api.message([{ email: null, invite_code: 'LIVE01' }]),
  sentence + '\n\nhttps://bookisports.com/invite/LIVE01'
);
assert.equal(
  api.message([
    { email: null, invite_code: 'LIVE01' },
    { email: null, invite_code: 'LIVE01' },
    { email: 'a@b.com', invite_code: 'SECRET' },
  ]),
  sentence + '\n\nhttps://bookisports.com/invite/LIVE01'
);

const dash = fs.readFileSync(new URL('../landing/dashboard/dashboard.js', import.meta.url), 'utf8');
const start = dash.indexOf('async shareJoinNudge()');
const end = dash.indexOf('nudgeLabel(', start);
const body = dash.slice(start, end === -1 ? start + 800 : end);
assert.equal(start > 0, true);
assert.equal(body.includes('clipboard'), true);
assert.equal(body.includes('navigator.share'), true);
assert.equal(body.includes('callEdgeFunction'), false);
assert.equal(body.includes('create_invite'), false);
assert.equal(body.includes('send_welcome'), false);

const html = fs.readFileSync(new URL('../landing/dashboard/index.html', import.meta.url), 'utf8');
assert.match(html, /Nudge friends to join/);
assert.match(html, /Nudge these friends\?/);
assert.match(html, /Send nudge/);
assert.match(html, /Booki does not email or text them/);

console.log('join-nudge: passed');
