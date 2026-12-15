import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  countDuplicateGroups,
  createRateLimiter,
  handleMonitorRequest,
  ledgerChainIsValid,
  minutesSince,
  monitorTokenAccepted,
  staleScheduledCutoff,
  summarizePicks,
} from '../supabase/functions/monitor_health/logic.ts';

const SECRET = 'monitor-test-secret';
const NOW = new Date('2026-12-14T12:00:00.000Z');

function queries(overrides = {}) {
  const base = {
    async dbPing() {},
    async authPing() {},
    async latestMarketUpdate() { return '2026-12-14T10:30:00.000Z'; },
    async latestEventOddsUpdate() { return '2026-12-14T10:00:00.000Z'; },
    async countUpcomingEvents() { return 4; },
    async countUpcomingWithoutOdds() { return 1; },
    async countPastStartStillScheduled() { return 2; },
    async countFinalMissingScores() { return 3; },
    async countDuplicateExternalIds() { return 0; },
    async checkLedgerChains() { return { chains_checked: 5, chain_failures: 1 }; },
    async countPickHealth() {
      return { referencing_missing_event: 6, ungraded_past_final: 7 };
    },
    async countExpiredBearerInvites() { return 8; },
  };
  return { ...base, ...overrides };
}

function request(method, token = SECRET) {
  const headers = new Headers();
  if (typeof token === 'string') headers.set('x-monitor-token', token);
  return new Request('https://monitor.example/monitor_health', { method, headers });
}

function call(method, token, extra = {}) {
  return handleMonitorRequest(request(method, token), {
    secret: SECRET,
    now: () => NOW,
    rateLimit: createRateLimiter(30, 60_000),
    queries: () => queries(),
    ...extra,
  });
}

test('missing, wrong, and empty secrets are 404 with an empty body', async () => {
  const missing = await call('GET', null);
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), '');

  const wrong = await call('GET', 'not-the-secret');
  assert.equal(wrong.status, 404);
  assert.equal(await wrong.text(), '');

  const emptyHeader = await handleMonitorRequest(request('GET', ''), {
    secret: '',
    now: () => NOW,
    rateLimit: createRateLimiter(),
    queries: () => queries(),
  });
  assert.equal(emptyHeader.status, 404);
  assert.equal(await emptyHeader.text(), '');

  const unset = await handleMonitorRequest(request('GET', SECRET), {
    secret: '',
    now: () => NOW,
    rateLimit: createRateLimiter(),
    queries: () => { throw new Error('queries should not run'); },
  });
  assert.equal(unset.status, 404);
  assert.equal(await unset.text(), '');
});

test('token compare rejects an empty secret even when the header matches it', () => {
  assert.equal(monitorTokenAccepted('', ''), false);
  assert.equal(monitorTokenAccepted(undefined, null), false);
  assert.equal(monitorTokenAccepted(SECRET, SECRET), true);
  assert.equal(monitorTokenAccepted(SECRET, SECRET + ' '), false);
});

test('a non-GET with a valid token is 405 and does not spend the rate limit', async () => {
  const limit = createRateLimiter(1, 60_000);
  const deps = {
    secret: SECRET,
    now: () => NOW,
    rateLimit: limit,
    queries: () => queries(),
  };
  const posted = await handleMonitorRequest(request('POST'), deps);
  assert.equal(posted.status, 405);
  assert.equal(posted.headers.get('allow'), 'GET');
  assert.equal(await posted.text(), '');

  const options = await handleMonitorRequest(request('OPTIONS'), deps);
  assert.equal(options.status, 405);

  const got = await handleMonitorRequest(request('GET'), deps);
  assert.equal(got.status, 200);
});

test('a bad token stays 404 and does not consume the rate limit', async () => {
  const limit = createRateLimiter(1, 60_000);
  const deps = {
    secret: SECRET,
    now: () => NOW,
    rateLimit: limit,
    queries: () => queries(),
  };
  const denied = await handleMonitorRequest(request('GET', 'nope'), deps);
  assert.equal(denied.status, 404);
  const allowed = await handleMonitorRequest(request('GET'), deps);
  assert.equal(allowed.status, 200);
});

test('the 31st accepted request in the window is 429', async () => {
  const limit = createRateLimiter(30, 60_000);
  const deps = {
    secret: SECRET,
    now: () => NOW,
    rateLimit: limit,
    queries: () => queries(),
  };
  for (let i = 0; i < 30; i++) {
    const res = await handleMonitorRequest(request('GET'), deps);
    assert.equal(res.status, 200);
  }
  const blocked = await handleMonitorRequest(request('GET'), deps);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('content-type'), 'application/json');
  assert.equal(blocked.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await blocked.json(), { error: 'rate_limited' });
});

test('a valid token shapes counts and timestamps and leaves the secret out', async () => {
  const res = await call('GET');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/json');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await res.json();
  assert.equal(JSON.stringify(body).includes(SECRET), false);
  assert.deepEqual(Object.keys(body), [
    'ok', 'generated_at', 'version', 'db', 'auth', 'odds', 'games', 'ledger', 'picks', 'invites',
  ]);
  assert.equal(body.ok, true);
  assert.equal(body.generated_at, '2026-12-14T12:00:00.000Z');
  assert.equal(body.version, 1);
  assert.equal(body.db.ok, true);
  assert.equal(Number.isInteger(body.db.latency_ms), true);
  assert.deepEqual(body.auth, { ok: true });
  assert.deepEqual(body.odds, {
    ok: true,
    latest_market_update: '2026-12-14T10:30:00.000Z',
    latest_event_odds_update: '2026-12-14T10:00:00.000Z',
    upcoming_events: 4,
    upcoming_events_without_odds: 1,
    minutes_since_last_odds_update: 120,
  });
  assert.deepEqual(body.games, {
    ok: true,
    past_start_still_scheduled: 2,
    final_missing_scores: 3,
    duplicate_external_ids: 0,
  });
  assert.deepEqual(body.ledger, { ok: true, chains_checked: 5, chain_failures: 1 });
  assert.deepEqual(body.picks, { ok: true, referencing_missing_event: 6, ungraded_past_final: 7 });
  assert.deepEqual(body.invites, { ok: true, expired_bearer_invites: 8 });
});

test('one failed section is ok:false and the rest of the snapshot still returns 200', async () => {
  const res = await handleMonitorRequest(request('GET'), {
    secret: SECRET,
    now: () => NOW,
    rateLimit: createRateLimiter(),
    queries: () => queries({
      countUpcomingEvents() {
        throw new Error(`events unavailable ${SECRET} user@example.com ${'x'.repeat(400)}`);
      },
    }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, false);
  assert.equal(body.odds.ok, false);
  assert.equal(body.odds.latest_market_update, null);
  assert.equal(body.odds.upcoming_events, null);
  assert.equal(body.odds.minutes_since_last_odds_update, null);
  assert.equal(body.odds.error.includes(SECRET), false);
  assert.equal(body.odds.error.includes('user@example.com'), false);
  assert.equal(body.odds.error.includes('[redacted]'), true);
  assert.ok(body.odds.error.length <= 180);
  assert.equal(body.games.ok, true);
  assert.equal(body.games.final_missing_scores, 3);
  assert.equal(body.db.ok, true);
  assert.equal(body.auth.ok, true);
});

test('a client that cannot be constructed fails every section and stays 200', async () => {
  const res = await handleMonitorRequest(request('GET'), {
    secret: SECRET,
    now: () => NOW,
    rateLimit: createRateLimiter(),
    queries: () => { throw new Error('Missing service role'); },
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, false);
  for (const key of ['db', 'auth', 'odds', 'games', 'ledger', 'picks', 'invites']) {
    assert.equal(body[key].ok, false);
    assert.equal(body[key].error, 'Missing service role');
  }
});

test('minutes follow events.last_odds_update, and the stale-game cutoff is six hours', () => {
  assert.equal(minutesSince('2026-12-14T10:00:00+00:00', NOW), 120);
  assert.equal(minutesSince(null, NOW), null);
  assert.equal(minutesSince('2026-12-14T13:00:00.000Z', NOW), 0);
  assert.equal(staleScheduledCutoff(NOW), '2026-12-14T06:00:00.000Z');
  assert.throws(() => minutesSince('not-a-date', NOW));
});

test('duplicate external ids count groups, and picks separate missing events from ungraded finals', () => {
  assert.equal(countDuplicateGroups(['a', 'a', 'b', 'c', 'c', 'c']), 2);
  assert.equal(countDuplicateGroups(['only']), 0);

  const event = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const missing = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const summary = summarizePicks(
    [
      { event_id: event, status: 'accepted' },
      { event_id: event.toUpperCase(), status: 'pending' },
      { event_id: event, status: 'settled' },
      { event_id: missing, status: 'accepted' },
      { event_id: 'not-a-uuid', status: 'accepted' },
      { event_id: null, status: 'accepted' },
    ],
    [{ id: event, status: 'final' }],
  );
  assert.deepEqual(summary, { referencing_missing_event: 2, ungraded_past_final: 2 });
});

test('ledger verdicts are booleans only', () => {
  assert.equal(ledgerChainIsValid({ valid: true }), true);
  assert.equal(ledgerChainIsValid('{"valid":false}'), false);
  assert.throws(() => ledgerChainIsValid({ valid: 'yes' }));
  assert.throws(() => ledgerChainIsValid(null));
  assert.throws(() => ledgerChainIsValid('{'));
});

test('the query module is fixed selects plus validate_ledger_chain', () => {
  const dir = new URL('../supabase/functions/monitor_health/', import.meta.url);
  const files = ['logic.ts', 'db.ts', 'index.ts'].map((name) =>
    fs.readFileSync(new URL(name, dir), 'utf8'));
  const code = files.map((src) => src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')).join('\n');
  assert.equal(code.includes('admin_run_select'), false);
  assert.equal(code.includes('admin_query'), false);
  assert.equal(code.includes('.insert('), false);
  assert.equal(code.includes('.update('), false);
  assert.equal(code.includes('.delete('), false);
  assert.equal(code.includes('.upsert('), false);

  const db = files[1];
  for (const needle of [
    "from('markets')",
    'updated_at',
    'last_odds_update',
    'no_odds_since',
    'home_score.is.null,away_score.is.null',
    'validate_ledger_chain',
    "from('ledger_entries')",
    "from('bets')",
    "from('invites')",
    'claimed_at',
    "'Outright'",
  ]) {
    assert.equal(db.includes(needle), true, needle);
  }
  assert.equal(path.basename(dir.pathname), 'monitor_health');
});
