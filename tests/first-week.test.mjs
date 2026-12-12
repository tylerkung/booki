import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function load() {
  const sandbox = { window: {}, Date };
  const pending = fs.readFileSync(new URL('../landing/dashboard/pending-invites.js', import.meta.url), 'utf8');
  const week = fs.readFileSync(new URL('../landing/dashboard/first-week.js', import.meta.url), 'utf8');
  vm.runInNewContext(pending + '\n' + week, sandbox);
  return sandbox.window.BookiFirstWeek;
}

const api = load();
const now = new Date('2026-12-11T00:00:00Z');
const liveInvite = { id: 'a', email: null, invite_code: 'LIVE', expires_at: '2026-12-20T00:00:00Z', claimed_at: null };
const expiredInvite = { id: 'b', email: null, invite_code: 'OLD', expires_at: '2026-12-01T00:00:00Z', claimed_at: null };
const joined = { email: 'a@b.com', auth_user_id: 'u', status: 'active' };

const empty = api.checklistState({ hasGroup: false, hasPick: false, invites: [], players: [], now });
assert.equal(empty.completeCount, 0);
assert.equal(empty.steps.group, 'todo');
assert.equal(empty.steps.invite, 'locked');
assert.equal(empty.steps.pick, 'locked');
assert.equal(empty.primary, 'group');

const named = api.checklistState({ hasGroup: true, hasPick: false, invites: [], players: [], now });
assert.equal(named.completeCount, 1);
assert.equal(named.steps.invite, 'todo');
assert.equal(named.steps.pick, 'todo');
assert.equal(named.primary, 'invite');

const pending = api.checklistState({
  hasGroup: true,
  hasPick: false,
  invites: [liveInvite, expiredInvite],
  players: [],
  now,
});
assert.equal(pending.completeCount, 1);
assert.equal(pending.steps.invite, 'pending');
assert.equal(pending.steps.pick, 'todo');
assert.equal(pending.primary, 'pick');
assert.equal(pending.pendingCount, 1);

const joinedNoPick = api.checklistState({
  hasGroup: true,
  hasPick: false,
  invites: [liveInvite],
  players: [joined],
  now,
});
assert.equal(joinedNoPick.completeCount, 2);
assert.equal(joinedNoPick.steps.invite, 'done');
assert.equal(joinedNoPick.primary, 'pick');

const done = api.checklistState({
  hasGroup: true,
  hasPick: true,
  invites: [],
  players: [joined],
  now,
});
assert.equal(done.allComplete, true);
assert.equal(done.completeCount, 3);
assert.equal(done.primary, null);
assert.equal(done.subtitle, 'Your group is ready for the week.');
assert.equal(done.subtitle.includes('still open'), false);
assert.equal(done.subtitle.includes('in progress'), false);

const doneWithOpenInvites = api.checklistState({
  hasGroup: true,
  hasPick: true,
  invites: [liveInvite],
  players: [joined],
  now,
});
assert.equal(doneWithOpenInvites.allComplete, true);
assert.equal(doneWithOpenInvites.steps.invite, 'done');
assert.equal(doneWithOpenInvites.pendingCount, 1);
assert.equal(doneWithOpenInvites.subtitle, 'Your group is ready for the week.');
assert.equal(doneWithOpenInvites.subtitle.includes('still open'), false);

assert.equal(joinedNoPick.steps.invite, 'done');
assert.equal(joinedNoPick.subtitle, 'Three steps to set up your group this week.');
assert.equal(joinedNoPick.subtitle.includes('still open'), false);
assert.equal(joinedNoPick.subtitle.includes('in progress'), false);

assert.equal(pending.subtitle, 'Your first week is in progress. The Invite friends step is still open.');
assert.equal(empty.subtitle, 'Three steps to set up your group this week.');

const html = fs.readFileSync(new URL('../landing/dashboard/index.html', import.meta.url), 'utf8');
assert.match(html, /id="tpl-get-started"/);
assert.match(html, /data-get-started/);
assert.match(html, /Create group/);
assert.match(html, /Invite friends/);
assert.match(html, /Make a pick/);
assert.match(html, /You're all set\. Your group is ready for the week\./);
assert.match(html, /firstWeek\.subtitle/);
assert.doesNotMatch(html, /pendingCount > 0 \? 'Your first week is in progress/);
assert.doesNotMatch(html, /badge[^>]*>To do/);

console.log('first-week: passed');
