import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const code = fs.readFileSync(new URL('../landing/dashboard/pending-invites.js', import.meta.url), 'utf8');
const sandbox = { window: {}, globalThis: {} };
vm.runInNewContext(code, sandbox);
const api = sandbox.window.BookiPendingInvites;
const now = new Date('2026-12-11T00:00:00Z');

const players = [
  { email: 'Joined@Example.com', auth_user_id: 'user-1', status: 'active' },
  { email: 'waiting@example.com', auth_user_id: null, status: 'active' },
  { email: 'archived@example.com', auth_user_id: 'user-2', status: 'archived' },
];

const invites = [
  { id: 'link-live', email: null, invite_code: 'LIVE01', expires_at: '2026-12-18T00:00:00Z', claimed_at: null },
  { id: 'link-expired', email: null, invite_code: 'OLD01', expires_at: '2026-12-01T00:00:00Z', claimed_at: null },
  { id: 'email-open', email: 'waiting@example.com', invite_code: 'EM1', expires_at: '2026-12-01T00:00:00Z', claimed_at: null },
  { id: 'email-joined', email: 'joined@example.com', invite_code: 'EM2', expires_at: null, claimed_at: null },
  { id: 'email-archived', email: 'archived@example.com', invite_code: 'EM3', expires_at: null, claimed_at: null },
  { id: 'claimed', email: null, invite_code: 'DONE', expires_at: '2026-12-18T00:00:00Z', claimed_at: '2026-12-02T00:00:00Z' },
];

const parts = api.partitionInvites(invites, players, now);
assert.equal(JSON.stringify(parts.active.map((inv) => inv.id)), JSON.stringify(['link-live', 'email-open', 'email-archived']));
assert.equal(JSON.stringify(parts.expired.map((inv) => inv.id)), JSON.stringify(['link-expired']));
assert.equal(parts.active.length, 3);

const members = fs.readFileSync(new URL('../landing/dashboard/index.html', import.meta.url), 'utf8');
assert.match(members, /activeInvites\.length \+ ' pending'/);
assert.match(members, /x-for="inv in activeInvites"/);
assert.match(members, /x-for="inv in expiredInvites"/);
assert.match(members, /@click="showInviteModal = true">Invite friends/);

const login = fs.readFileSync(new URL('../landing/dashboard/login.html', import.meta.url), 'utf8');
assert.match(login, /function recoverToAuth/);
assert.match(login, /inviteLockRelease/);
assert.doesNotMatch(login, /showLoginKeepingBlock/);

console.log('pending-invites: passed');
