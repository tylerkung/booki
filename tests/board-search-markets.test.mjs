import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const board = require('../landing/dashboard/board_markets.js');

assert.equal(board.BOARD_SEARCH_DEBOUNCE_MS >= 250, true);
assert.equal(board.BOARD_SEARCH_DEBOUNCE_MS <= 300, true);
assert.equal(board.BOARD_MARKET_FETCH_PASSES >= 2, true);

assert.equal(board.showMoreStaysOnBoard('Iowa'), true);
assert.equal(board.showMoreStaysOnBoard('State'), true);
assert.equal(board.showMoreStaysOnBoard(''), false);
assert.equal(board.showMoreStaysOnBoard(null), false);

const five = [1, 2, 3, 4, 5].map((n) => ({ id: 'g' + n, start_time: '2026-12-1' + n + 'T00:00:00Z' }));
assert.deepEqual(
  board.selectVisibleLeagueGames(five, { rowsPerLeague: 3 }).map((g) => g.id),
  ['g1', 'g2', 'g3'],
);
assert.equal(board.hiddenLeagueGameCount(five, { rowsPerLeague: 3 }), 2);
assert.equal(board.selectVisibleLeagueGames(five, { rowsPerLeague: 3, expanded: true }).length, 5);
assert.equal(board.hiddenLeagueGameCount(five, { rowsPerLeague: 3, expanded: true }), 0);
assert.deepEqual(board.selectVisibleLeagueGames(null, { rowsPerLeague: 3 }), []);

// Search hits that sit past a league's unfiltered top three. None of them
// are cached. The board draws the earliest three and asks for those ids.
const searchHits = [
  { id: 'uni', start_time: '2026-12-18T23:00:00Z', away_team: 'Northern Iowa' },
  { id: 'iowa-st', start_time: '2026-12-18T23:30:00Z', away_team: 'Iowa State' },
  { id: 'weber', start_time: '2026-12-19T01:00:00Z', away_team: 'Weber St' },
  { id: 'lakers', start_time: '2026-12-19T02:00:00Z', away_team: 'LA Lakers' },
];
const uncachedOrder = searchHits.slice().sort((a, b) => board.compareBoardGames(a, b, {
  linesKnown: true,
  priced: {},
  resolved: {},
  holdUnresolved: true,
}));
assert.deepEqual(uncachedOrder.map((g) => g.id), ['uni', 'iowa-st', 'weber', 'lakers']);
const uncachedIds = board.renderedBoardEventIds([{
  leagues: [{ key: 'Basketball|NCAAB', games: uncachedOrder, outrights: [{ id: 'fut' }] }],
}], { rowsPerLeague: 3, expanded: {} });
assert.deepEqual(uncachedIds.gameIds, ['uni', 'iowa-st', 'weber']);
assert.deepEqual(uncachedIds.outrightIds, ['fut']);
assert.deepEqual(board.boardMarketIdsToFetch(uncachedIds.gameIds, {
  loaded: {},
  resolved: {},
  inflight: {},
}), ['uni', 'iowa-st', 'weber']);

// A cached hit with a later tip must not fill the cap ahead of earlier
// matches whose lines have not been fetched. That is the blank-odds case:
// the unfiltered top three were already loaded, and the search match was not.
const mixed = [
  { id: 'ohio-st', start_time: '2026-12-19T02:00:00Z' },
  { id: 'iowa', start_time: '2026-12-18T23:00:00Z' },
  { id: 'nc-st', start_time: '2026-12-18T23:30:00Z' },
  { id: 'iowa-st', start_time: '2026-12-19T00:00:00Z' },
];
const held = mixed.slice().sort((a, b) => board.compareBoardGames(a, b, {
  linesKnown: true,
  priced: { 'ohio-st': true },
  resolved: { 'ohio-st': true },
  holdUnresolved: true,
}));
assert.deepEqual(held.map((g) => g.id), ['iowa', 'nc-st', 'iowa-st', 'ohio-st']);
const heldVisible = board.renderedBoardEventIds([{
  leagues: [{ key: 'Basketball|NCAAB', games: held, outrights: [] }],
}], { rowsPerLeague: 3 }).gameIds;
assert.deepEqual(heldVisible, ['iowa', 'nc-st', 'iowa-st']);
const heldPlan = board.planBoardMarketFetch(
  { gameIds: heldVisible, outrightIds: [] },
  { loadedGames: { 'ohio-st': true }, loadedOutrights: {}, resolved: { 'ohio-st': true }, inflight: {} },
);
assert.deepEqual(heldPlan.needGames, ['iowa', 'nc-st', 'iowa-st']);
assert.deepEqual(heldPlan.markResolved, []);

// With the hold off (the unfiltered board), a cached price still leads and
// an unfetched later game stays behind the cap.
const sunk = mixed.slice().sort((a, b) => board.compareBoardGames(a, b, {
  linesKnown: true,
  priced: { 'ohio-st': true },
  resolved: { 'ohio-st': true },
  holdUnresolved: false,
}));
assert.equal(sunk[0].id, 'ohio-st');

// A fetch that returned nothing sinks, and the next unresolved kickoff
// takes the open slot so the following pass can load it.
const afterEmpty = [
  { id: 'empty', start_time: '2026-12-18T20:00:00Z' },
  { id: 'later', start_time: '2026-12-18T22:00:00Z' },
].sort((a, b) => board.compareBoardGames(a, b, {
  linesKnown: true,
  priced: {},
  resolved: { empty: true },
  holdUnresolved: true,
}));
assert.deepEqual(afterEmpty.map((g) => g.id), ['later', 'empty']);

// While the event list itself is loading, kickoff order holds even for a
// row we already know is empty.
const loading = [
  { id: 'empty', start_time: '2026-12-18T20:00:00Z' },
  { id: 'later', start_time: '2026-12-18T22:00:00Z' },
].sort((a, b) => board.compareBoardGames(a, b, {
  linesKnown: false,
  priced: {},
  resolved: { empty: true },
  holdUnresolved: false,
}));
assert.deepEqual(loading.map((g) => g.id), ['empty', 'later']);

// In flight, already stored, and already resolved are not requested again.
assert.deepEqual(board.boardMarketIdsToFetch(
  ['a', 'b', 'a', 'c', 'd', '', null],
  { loaded: { a: true }, resolved: { b: true }, inflight: { c: true } },
), ['d']);

// Show More opens one league and leaves the other capped.
function row(prefix, n) {
  return { id: prefix + n, start_time: '2026-12-18T' + String(n).padStart(2, '0') + ':00:00Z' };
}
const groups = [{
  leagues: [
    { key: 'Basketball|NCAAB', games: [1, 2, 3, 4, 5].map((n) => row('ncaab', n)), outrights: [] },
    { key: 'Basketball|NBA', games: [1, 2, 3, 4].map((n) => row('nba', n)), outrights: [{ id: 'nba-fut' }] },
  ],
}];
const capped = board.renderedBoardEventIds(groups, { rowsPerLeague: 3, expanded: {} });
assert.deepEqual(capped.gameIds, ['ncaab1', 'ncaab2', 'ncaab3', 'nba1', 'nba2', 'nba3']);
const opened = board.renderedBoardEventIds(groups, {
  rowsPerLeague: 3,
  expanded: { 'Basketball|NCAAB': true },
});
assert.deepEqual(
  opened.gameIds.filter((id) => id.startsWith('ncaab')),
  ['ncaab1', 'ncaab2', 'ncaab3', 'ncaab4', 'ncaab5'],
);
assert.deepEqual(opened.gameIds.filter((id) => id.startsWith('nba')), ['nba1', 'nba2', 'nba3']);
assert.deepEqual(opened.outrightIds, ['nba-fut']);

// Duplicate ids across leagues are requested once.
const duped = board.renderedBoardEventIds([{
  leagues: [
    { key: 'a', games: [{ id: 'same' }], outrights: [{ id: 'out' }] },
    { key: 'b', games: [{ id: 'same' }], outrights: [{ id: 'out' }] },
  ],
}], { rowsPerLeague: 3 });
assert.deepEqual(duped.gameIds, ['same']);
assert.deepEqual(duped.outrightIds, ['out']);

// A second response for a row already stored does not duplicate it.
const merged = board.mergeBoardMarketRows(
  [{ id: 'm1', event_id: 'iowa', odds_a: -110 }],
  [{ id: 'm1', event_id: 'iowa', odds_a: -105 }, { id: 'm2', event_id: 'uni', odds_a: -120 }],
);
assert.deepEqual(merged.map((m) => m.id), ['m1', 'm2']);
assert.equal(merged[0].odds_a, -110);

// Cached rows on screen are marked resolved and not fetched.
const cachedPlan = board.planBoardMarketFetch(
  { gameIds: ['iowa', 'uni'], outrightIds: ['fut'] },
  {
    loadedGames: { iowa: true },
    loadedOutrights: { fut: true },
    resolved: {},
    inflight: { uni: true },
  },
);
assert.deepEqual(cachedPlan.needGames, []);
assert.deepEqual(cachedPlan.needOutrights, []);
assert.deepEqual(cachedPlan.markResolved, ['iowa', 'fut']);

// Off-board moneyline is not a posted line. A spread is.
const fresh = '2026-12-18T20:00:00Z';
assert.equal(board.boardEventHasLine({
  h2h: { odds_a: -15000, odds_b: -110, updated_at: fresh, bettable: true },
}, Date.parse('2026-12-18T21:00:00Z')), false);
assert.equal(board.boardEventHasLine({
  spreads: { odds_a: -110, odds_b: -110, updated_at: fresh, bettable: true },
}, Date.parse('2026-12-18T21:00:00Z')), true);
assert.equal(board.boardEventHasLine(null, Date.now()), false);

const dash = fs.readFileSync(new URL('../landing/dashboard/dashboard.js', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../landing/dashboard/index.html', import.meta.url), 'utf8');

assert.match(dash, /\$watch\('playerEventSearch'/);
assert.match(dash, /schedulePlayerSearchMarkets/);
assert.match(dash, /BOARD_SEARCH_DEBOUNCE_MS/);
assert.match(dash, /renderedBoardEventIds\(this\.boardGroupsForMarkets\(\)/);
assert.match(dash, /planBoardMarketFetch/);
assert.match(dash, /showMoreStaysOnBoard\(this\.playerEventSearch\)/);
assert.match(dash, /compareBoardGames\(a, b, orderCtx\)/);
assert.match(dash, /mergeBoardMarketRows/);
assert.match(dash, /_boardMarketEpoch/);
assert.doesNotMatch(dash, /lg\.games\.slice\(0,\s*BOARD_ROWS_PER_LEAGUE\)/);

assert.match(html, /boardLeagueRows\(sportGroup, leagueGroup\)/);
assert.match(html, /showMoreLeague\(sportGroup, leagueGroup\)/);
assert.match(html, /boardLeagueHiddenCount\(sportGroup, leagueGroup\)/);
assert.match(html, /x-model="playerEventSearch"/);
assert.doesNotMatch(html, /leagueGroup\.games\.slice\(0,\s*3\)/);
assert.match(html, /Show More \(' \+ boardLeagueHiddenCount/);

// End to end on the dashboard object: a search for "State" must request the
// matches on screen, including ones past the unfiltered top three, and must
// leave an already-cached price alone. Show More then asks for the row the
// cap was still hiding.
const sandbox = { console, Date, setTimeout, clearTimeout, Math, Number, String, Object, Promise, Array };
vm.runInNewContext(
  fs.readFileSync(new URL('../landing/dashboard/board_markets.js', import.meta.url), 'utf8') +
  '\n' +
  fs.readFileSync(new URL('../landing/dashboard/dashboard.js', import.meta.url), 'utf8'),
  sandbox,
);
const app = sandbox.dashboardApp();
app.isLoadingPlayerEvents = false;
app.playerEvents = [
  ev('duke', 'Duke', 'UNC', '2026-12-18T17:00:00Z'),
  ev('wake', 'Wake Forest', 'Clemson', '2026-12-18T18:00:00Z'),
  ev('uva', 'Virginia', 'Louisville', '2026-12-18T19:00:00Z'),
  ev('nc-st', 'NC State', 'Georgia Tech', '2026-12-18T23:30:00Z'),
  ev('iowa-st', 'Missouri St', 'Iowa State', '2026-12-19T00:00:00Z'),
  ev('ohio-st', 'Ohio State', 'Michigan', '2026-12-19T02:00:00Z'),
  ev('penn-st', 'Penn State', 'Indiana', '2026-12-19T03:00:00Z'),
];
app.playerMarkets = [
  line('m-duke', 'duke'),
  line('m-wake', 'wake'),
  line('m-uva', 'uva'),
  line('m-ohio', 'ohio-st'),
];
const queried = [];
let pending = [];
app.supabase = {
  from() {
    const state = { ids: [] };
    const api = {
      select() { return api; },
      in(col, vals) {
        if (col === 'event_id') state.ids = vals.slice();
        return api;
      },
      eq() { return api; },
      limit() {
        const ids = state.ids.slice();
        queried.push(ids);
        let resolve;
        const gate = new Promise((r) => { resolve = r; });
        pending.push(() => resolve({
          data: ids.map((id) => line('fetched-' + id, id)),
          error: null,
        }));
        return gate;
      },
    };
    return api;
  },
};
function release() {
  const waiting = pending;
  pending = [];
  for (const done of waiting) done();
}

app.playerEventSearch = '';
await app.ensureMarketsForVisibleEvents();
assert.deepEqual(queried.map((ids) => Array.from(ids)), []);

app.playerEventSearch = 'State';
const first = app.ensureMarketsForVisibleEvents();
const second = app.ensureMarketsForVisibleEvents();
// Ids come back from the dashboard realm, so copy them before comparing.
assert.deepEqual(queried.map((ids) => Array.from(ids)), [['nc-st', 'iowa-st']]);
release();
await first;
await second;
assert.equal(app.playerMarkets.some((m) => m.event_id === 'nc-st'), true);
assert.equal(app.playerMarkets.some((m) => m.event_id === 'iowa-st'), true);
assert.equal(app.playerMarkets.some((m) => m.event_id === 'penn-st'), false);
assert.equal(queried.flat().includes('duke'), false);
assert.equal(queried.flat().includes('ohio-st'), false);

const sportGroup = app.groupedPlayerEvents.find((s) => s.sport === 'Basketball');
const leagueGroup = sportGroup.leagues.find((l) => l.league === 'NCAAB');
assert.deepEqual(
  Array.from(app.boardLeagueRows(sportGroup, leagueGroup), (g) => g.id),
  ['nc-st', 'iowa-st', 'ohio-st'],
);
app.showMoreLeague(sportGroup, leagueGroup);
assert.equal(app.boardLeagueRows(sportGroup, leagueGroup).some((g) => g.id === 'penn-st'), true);
release();
await Promise.resolve();
await Promise.resolve();
assert.equal(queried.flat().includes('penn-st'), true);
assert.equal(queried.flat().filter((id) => id === 'ohio-st').length, 0);

// A reply that lands after the list is reloaded does not write its rows.
queried.length = 0;
app.playerEventSearch = 'State';
const stale = app.ensureMarketsForVisibleEvents();
app._boardMarketEpoch += 1;
app.playerMarkets = [];
release();
await stale;
assert.deepEqual(app.playerMarkets, []);

// Keystrokes share one timer.
let runs = 0;
app.ensureMarketsForVisibleEvents = async () => { runs += 1; };
app.playerEventSearch = 'I';
app.schedulePlayerSearchMarkets();
app.playerEventSearch = 'Io';
app.schedulePlayerSearchMarkets();
app.playerEventSearch = 'Iowa';
app.schedulePlayerSearchMarkets();
await new Promise((r) => setTimeout(r, board.BOARD_SEARCH_DEBOUNCE_MS + 50));
assert.equal(runs, 1);
app.boardLeagueExpanded = { 'Basketball|NCAAB': true };
app.playerEventSearch = '';
app.schedulePlayerSearchMarkets();
assert.deepEqual(Object.keys(app.boardLeagueExpanded), []);
clearTimeout(app._boardSearchTimer);

function ev(id, home, away, start) {
  return {
    id,
    home_team: home,
    away_team: away,
    start_time: start,
    sport: 'basketball_ncaab',
    league: 'NCAAB',
    status: 'scheduled',
  };
}
function line(id, eventId) {
  return {
    id,
    event_id: eventId,
    type: 'spread',
    side_a: 'Home -3.5',
    side_b: 'Away +3.5',
    odds_a: -110,
    odds_b: -110,
    updated_at: '2026-12-18T20:00:00Z',
    bettable: true,
  };
}

console.log('board-search-markets: search prefetch, cap, and show-more passed');
