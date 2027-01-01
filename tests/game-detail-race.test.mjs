/**
 * Game detail must stay on the id in the URL when an earlier game's
 * requests finish last. A pick tapped while the ids disagree must not
 * enter the slip. Board picks are unchanged.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const GAME_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const GAME_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const events = {
  [GAME_A]: {
    id: GAME_A,
    away_team: 'Baltimore Ravens',
    home_team: 'Cincinnati Bengals',
    start_time: '2027-01-02T18:00:00Z',
    status: 'scheduled',
    league: 'NFL',
    sport: 'football',
    away_score: null,
    home_score: null,
  },
  [GAME_B]: {
    id: GAME_B,
    away_team: 'Washington Commanders',
    home_team: 'Jacksonville Jaguars',
    start_time: '2027-01-02T21:00:00Z',
    status: 'scheduled',
    league: 'NFL',
    sport: 'football',
    away_score: null,
    home_score: null,
  },
};

function marketFor(eventId, label) {
  return {
    id: eventId.slice(0, 8) + '-1111-4111-8111-111111111111',
    event_id: eventId,
    type: 'spread',
    side_a: label + ' -3.5',
    side_b: label + ' +3.5',
    odds_a: -110,
    odds_b: -110,
    updated_at: new Date().toISOString(),
    bettable: true,
  };
}

const markets = {
  [GAME_A]: [marketFor(GAME_A, 'Ravens')],
  [GAME_B]: [marketFor(GAME_B, 'Commanders')],
};

function moneylineFor(event) {
  return {
    id: event.id.slice(0, 8) + '-2222-4222-8222-222222222222',
    event_id: event.id,
    type: 'moneyline',
    side_a: event.away_team,
    side_b: event.home_team,
    odds_a: 120,
    odds_b: -140,
    updated_at: new Date().toISOString(),
    bettable: true,
  };
}

function createHold() {
  let release;
  const promise = new Promise((resolve) => { release = resolve; });
  return { promise, release };
}

function createSupabase(holds) {
  async function waitFor(eventId) {
    const hold = holds.get(String(eventId).toLowerCase());
    if (hold) await hold.promise;
  }

  function builder(table) {
    const filters = {};
    const query = {
      select() { return query; },
      eq(column, value) {
        filters[column] = value;
        return query;
      },
      limit() { return query; },
      async maybeSingle() {
        const id = String(filters.id || '').toLowerCase();
        await waitFor(id);
        return { data: events[id] || null, error: null };
      },
      then(resolve, reject) {
        const id = String(filters.event_id || '').toLowerCase();
        return waitFor(id).then(() => ({
          data: table === 'markets' ? (markets[id] || []) : [],
          error: null,
        })).then(resolve, reject);
      },
    };
    return query;
  }

  return {
    from(table) { return builder(table); },
    async rpc(_name, args) {
      const id = String(args.p_event_id || '').toLowerCase();
      await waitFor(id);
      return { data: [], error: null };
    },
  };
}

function loadApp(holds) {
  const location = { hash: '' };
  const sandbox = {
    console,
    Date,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Math,
    Number,
    String,
    Object,
    Promise,
    Array,
    Map,
    window: { location },
  };
  vm.runInNewContext(
    fs.readFileSync(new URL('../landing/dashboard/board_markets.js', import.meta.url), 'utf8') +
    '\n' +
    fs.readFileSync(new URL('../landing/dashboard/dashboard.js', import.meta.url), 'utf8'),
    sandbox,
  );
  const app = sandbox.dashboardApp();
  app.userRole = 'player';
  app.supabase = createSupabase(holds);
  app.isEventLocked = () => false;
  return { app, location };
}

function go(app, location, eventId) {
  location.hash = '#/player-game/' + eventId;
  app.parseRoute();
}

function snapshot(app) {
  return {
    selected: app.selectedGameId,
    rendered: app.gameDetail && app.gameDetail.id,
    loading: app.isLoadingGameDetail,
    onRoute: app.gameDetailOnRoute,
    markets: (app.gameDetailMarkets || []).map((m) => m.event_id),
  };
}

async function waitUntil(predicate, label, timeoutMs = 1000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('timed out waiting for ' + label);
}

async function sampleWhile(app, ms, onSample) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    onSample(snapshot(app));
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function assertNeverShows(samples, forbiddenId, afterSelected) {
  for (const sample of samples) {
    if (sample.selected !== afterSelected) continue;
    assert.notEqual(
      sample.rendered,
      forbiddenId,
      'rendered ' + forbiddenId + ' while URL was ' + afterSelected,
    );
    for (const eventId of sample.markets) {
      assert.notEqual(eventId, forbiddenId, 'markets for ' + forbiddenId + ' while URL was ' + afterSelected);
    }
  }
}

const html = fs.readFileSync(new URL('../landing/dashboard/index.html', import.meta.url), 'utf8');
assert.match(html, /x-if="isLoadingGameDetail \|\| \(gameDetail && !gameDetailOnRoute\)"/);
assert.match(html, /x-if="!isLoadingGameDetail && gameDetailOnRoute"/);
assert.doesNotMatch(html, /x-if="!isLoadingGameDetail && gameDetail"/);

const dash = fs.readFileSync(new URL('../landing/dashboard/dashboard.js', import.meta.url), 'utf8');
assert.match(dash, /_gameDetailSeq: 0/);
assert.match(dash, /gameDetailRequestIsCurrent\(seq, eventId\)/);
assert.match(dash, /if \(seq === this\._gameDetailSeq\) this\.isLoadingGameDetail = false/);

// A→B: A's requests stay in flight until after B has rendered.
{
  const holds = new Map();
  const holdA = createHold();
  holds.set(GAME_A, holdA);
  const { app, location } = loadApp(holds);

  go(app, location, GAME_A);
  await waitUntil(() => app.isLoadingGameDetail && app.selectedGameId === GAME_A, 'A loading');

  go(app, location, GAME_B);
  await waitUntil(() => app.gameDetail && app.gameDetail.id === GAME_B, 'B rendered');
  assert.equal(app.selectedGameId, GAME_B);
  assert.equal(app.isLoadingGameDetail, false);
  assert.equal(app.gameDetailOnRoute, true);

  const samples = [];
  const sampling = sampleWhile(app, 80, (sample) => samples.push(sample));
  holdA.release();
  await sampling;
  await new Promise((resolve) => setTimeout(resolve, 20));
  samples.push(snapshot(app));

  assertNeverShows(samples, GAME_A, GAME_B);
  assert.equal(app.gameDetail.id, GAME_B);
  assert.equal(app.selectedGameId, GAME_B);
  assert.equal(app.gameDetailMarkets[0].event_id, GAME_B);
  assert.equal(app.isLoadingGameDetail, false);
}

// Stale A must not clear B's loading state.
{
  const holds = new Map();
  const holdA = createHold();
  const holdB = createHold();
  holds.set(GAME_A, holdA);
  holds.set(GAME_B, holdB);
  const { app, location } = loadApp(holds);

  go(app, location, GAME_A);
  go(app, location, GAME_B);
  await waitUntil(() => app.selectedGameId === GAME_B && app.isLoadingGameDetail, 'B loading');

  holdA.release();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(app.gameDetail, null, 'stale A must not write gameDetail');
  assert.equal(app.gameDetailMarkets.length, 0, 'stale A must not write markets');
  assert.equal(app.isLoadingGameDetail, true, 'stale A must not clear B loading');

  holdB.release();
  await waitUntil(() => app.gameDetail && app.gameDetail.id === GAME_B, 'B after release');
  assert.equal(app.isLoadingGameDetail, false);
}

// A loaded → B delayed → Back to A. Late B must not replace A.
{
  const holds = new Map();
  const { app, location } = loadApp(holds);

  go(app, location, GAME_A);
  await waitUntil(() => app.gameDetail && app.gameDetail.id === GAME_A, 'A loaded');

  const holdB = createHold();
  holds.set(GAME_B, holdB);
  go(app, location, GAME_B);
  await waitUntil(() => app.selectedGameId === GAME_B && app.isLoadingGameDetail, 'B loading before back');

  holds.delete(GAME_B);
  go(app, location, GAME_A);
  await waitUntil(() => app.gameDetail && app.gameDetail.id === GAME_A, 'Back to A');

  const samples = [];
  const sampling = sampleWhile(app, 80, (sample) => samples.push(sample));
  holdB.release();
  await sampling;
  await new Promise((resolve) => setTimeout(resolve, 20));
  samples.push(snapshot(app));

  assertNeverShows(samples, GAME_B, GAME_A);
  assert.equal(app.gameDetail.id, GAME_A);
  assert.equal(app.selectedGameId, GAME_A);
}

// Back / Forward after both games have loaded, and again while B is delayed.
{
  const holds = new Map();
  const { app, location } = loadApp(holds);

  go(app, location, GAME_A);
  await waitUntil(() => app.gameDetail && app.gameDetail.id === GAME_A, 'A before history');
  go(app, location, GAME_B);
  await waitUntil(() => app.gameDetail && app.gameDetail.id === GAME_B, 'B before history');

  go(app, location, GAME_A);
  await waitUntil(() => app.gameDetail && app.gameDetail.id === GAME_A, 'Back');
  go(app, location, GAME_B);
  await waitUntil(() => app.gameDetail && app.gameDetail.id === GAME_B, 'Forward');
  assert.equal(app.selectedGameId, GAME_B);
  assert.equal(app.gameDetailOnRoute, true);

  const holdB = createHold();
  holds.set(GAME_B, holdB);
  go(app, location, GAME_A);
  await waitUntil(() => app.gameDetail && app.gameDetail.id === GAME_A, 'Back during later race');
  go(app, location, GAME_B);
  await waitUntil(() => app.selectedGameId === GAME_B && app.isLoadingGameDetail, 'Forward while B held');

  const samples = [];
  const sampling = sampleWhile(app, 60, (sample) => samples.push(sample));
  holdB.release();
  await sampling;
  await waitUntil(() => app.gameDetail && app.gameDetail.id === GAME_B, 'Forward settled on B');
  samples.push(snapshot(app));
  assertNeverShows(samples, GAME_A, GAME_B);
  assert.equal(app.gameDetail.id, GAME_B);
}

// Detail picks are ignored while the rendered game is not the URL game.
// Board picks still land on the slip.
{
  const holds = new Map();
  const { app } = loadApp(holds);
  const eventA = events[GAME_A];
  const eventB = events[GAME_B];
  const spreadA = markets[GAME_A][0];
  const mlA = moneylineFor(eventA);

  app.route = 'player-game';
  app.selectedGameId = GAME_B;
  app.gameDetail = eventA;
  app.gameDetailMarkets = [spreadA, mlA];
  app.betSlipSelections = [];

  app.toggleSelection(eventA, spreadA, 'a', spreadA.side_a, spreadA.odds_a);
  app.toggleDetailMoneyline(eventA, mlA, 'away');
  assert.equal(app.betSlipSelections.length, 0, 'mismatched detail pick must be ignored');

  app.gameDetail = eventB;
  app.selectedGameId = GAME_B.toUpperCase();
  assert.equal(app.gameDetailOnRoute, true, 'UUID case must not hide the matching game');
  app.toggleSelection(eventB, markets[GAME_B][0], 'a', markets[GAME_B][0].side_a, -110);
  assert.equal(app.betSlipSelections.length, 1);
  assert.equal(app.betSlipSelections[0].event_id, GAME_B);

  app.route = 'player-games';
  app.selectedGameId = GAME_B;
  app.gameDetail = eventA;
  app.betSlipSelections = [];
  app.toggleSelection(eventA, spreadA, 'a', spreadA.side_a, spreadA.odds_a);
  assert.equal(app.betSlipSelections.length, 1, 'board pick must still work');
  assert.equal(app.betSlipSelections[0].event_id, GAME_A);
}

console.log('game-detail-race: stale detail responses cannot replace the URL game');
